// GM（ローカル LLM）とのやりとり。
// GM は「決まった語彙」で答えるだけ。サイコロと数字は、受け取った側（game/）が決める。
import {
  ABILITIES, ABILITY_INFO, CONDITIONS, CONDITION_IDS, INTENTS, ITEM_LIST, MONSTERS, MONSTER_LIST, SKILLS, SKILL_IDS, TIERS, dangerOf,
  type Danger,
} from '@trpg-kagaribi/shared';
import { z } from 'zod';
import { config } from '../config.ts';
import type { Npc, Scene } from '../game/state.ts';
import { chatJsonText, llmAvailable, type ChatJsonText, type LlmMessage } from '../llm/ollama.ts';
import { LlmQueue, PRIORITY } from '../llm/queue.ts';

export interface GmPc {
  /** この呼び出しの中での番号（GM は名前ではなく番号で指す） */
  i: number;
  name: string;
  cls: string;
  level: number;
  hp: number;
  maxHp: number;
  /** 状態や留守番などの注記 */
  note: string;
  skills: string[];
  spells: string[];
  items: string[];
}

export interface GmContext {
  scenario: { title: string; truth: string; npcs: Npc[]; success: string; failure: string };
  danger: Danger;
  scene: Scene;
  sceneNo: number;
  sceneTotal: number;
  next: { title: string; place: string } | null;
  /** 場面の一覧（いまの場面より先だけ、GM が移動先としてえらべる） */
  scenes: Array<{ id: string; title: string; place: string }>;
  summary: string;
  pcs: GmPc[];
  clues: string[];
  npcNotes: Array<{ name: string; note: string }>;
  /** 一行がまだ名を知らない人物。語りや手がかりでは、名前ではなく呼び名で書く */
  unnamed?: Array<{ name: string; alias: string }>;
  /** この組の直近のログ（古い順） */
  recent: string[];
  /** ほかの組が別の場所で動いている */
  othersElsewhere: boolean;
  canCamp: boolean;
}

export interface Declaration {
  pc: number;
  text: string;
  /** プレイヤーがえらんだ行動の指針（INTENTS の id。なければ指針なし） */
  intent?: string;
}

/** 宣言を GM に見せる 1 行。指針があれば、ねらいと使われやすい判定を添える */
function declLine(ctx: GmContext, d: Declaration): string {
  const it = d.intent ? INTENTS[d.intent] : undefined;
  return `${d.pc}: ${ctx.pcs.find((p) => p.i === d.pc)?.name ?? '?'}「${clip(d.text, 200)}」${it ? `〔指針: ${it.name}（${it.checks}）〕` : ''}`;
}

const CHECK_KEYS = [...SKILL_IDS, ...ABILITIES] as const;

const judgeSchema = z.object({
  rulings: z.array(
    z.object({
      pc: z.number().int(),
      kind: z.enum(['none', 'check', 'help', 'impossible']),
      skill: z.string().optional().default(''),
      tier: z.number().optional().default(2),
      edge: z.enum(['none', 'adv', 'dis']).optional().default('none'),
      help_pc: z.number().int().optional().default(-1),
      reason: z.string().optional().default(''),
    }),
  ),
});
export type JudgeOut = z.infer<typeof judgeSchema>;

export const OP_KINDS = [
  'damage', 'condition', 'uncondition', 'give_item', 'take_item', 'gold', 'pay', 'clue', 'npc',
  'combat', 'camp', 'advantage', 'disadvantage', 'ending_success', 'ending_failure',
] as const;

const opSchema = z.object({
  op: z.enum(OP_KINDS),
  pc: z.number().int().optional().default(-1),
  size: z.enum(['small', 'medium', 'large']).optional().default('small'),
  item: z.string().optional().default(''),
  condition: z.string().optional().default(''),
  monsters: z.array(z.string()).optional().default([]),
  text: z.string().optional().default(''),
  amount: z.number().optional().default(0),
});
export type RawOp = z.infer<typeof opSchema>;

const narrateSchema = z.object({
  narration: z.string(),
  scene_now: z.string().optional().default(''),
  // 決まりに合わない申し出は、語りごと捨てずに、その申し出だけ落とす
  ops: z.array(z.unknown()).optional().default([]),
  aside: z.object({ pc: z.number().int(), line: z.string() }).partial().optional(),
});
export interface NarrateOut {
  narration: string;
  /** 語りの終わりに一行がいる場面の id（いまの場面のままなら変わらない） */
  sceneNow?: string;
  ops: RawOp[];
  /** おとものひとこと（なければ line が空） */
  aside?: { pc: number; line: string };
}

const freeSchema = z.object({
  kind: z.enum(['check', 'impossible']),
  skill: z.string().optional().default('athletics'),
  tier: z.number().optional().default(2),
  edge: z.enum(['none', 'adv', 'dis']).optional().default('none'),
  effect: z.enum(['damage_small', 'damage_medium', 'damage_large', 'condition', 'advantage', 'yield', 'none']).optional().default('damage_small'),
  condition: z.string().optional().default(''),
  reason: z.string().optional().default(''),
});
export type FreeOut = z.infer<typeof freeSchema>;

const roundSchema = z.object({
  narration: z.string(),
  morale: z.enum(['fight', 'flee', 'surrender']).optional().default('fight'),
});
export type RoundOut = z.infer<typeof roundSchema>;

export interface CheckOutcome {
  pc: number;
  label: string;
  success: boolean;
  crit: boolean;
  fumble: boolean;
}

export interface NarrateInput {
  /** turn: 宣言を裁いたあと／opening: 場面の始まり／event: 戦闘の結果など、宣言なしの出来事 */
  mode: 'turn' | 'opening' | 'event';
  decls: Declaration[];
  outcomes: CheckOutcome[];
  /** 判定なしで通った宣言・断られた宣言の注記 */
  notes: string[];
  event?: string;
}

export interface EpilogueInput {
  title: string;
  result: 'success' | 'failure';
  truth: string;
  /** 筋書きに用意してある結びの文（方向の手本） */
  planned: string;
  summary: string;
  pcs: string[];
  npcs: string[];
  clues: string[];
  /** 最後のあたりのログ（古い順） */
  lines: string[];
}

export interface Gm {
  judge(ctx: GmContext, decls: Declaration[]): Promise<JudgeOut>;
  narrate(ctx: GmContext, input: NarrateInput): Promise<NarrateOut>;
  judgeFree(ctx: GmContext, pc: number, text: string, enemies: string[]): Promise<FreeOut>;
  narrateRound(ctx: GmContext, round: number, events: string[], enemies: string[]): Promise<RoundOut>;
  summarize(title: string, prev: string, lines: string[]): Promise<string>;
  /** 冒険が終わったあとの、この卓の顛末を綴る */
  epilogue(input: EpilogueInput): Promise<string>;
  available(): Promise<boolean>;
  pending(): number;
}

// ===== GM に渡す文 =====

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export const GM_PERSONA = `あなたは中世ファンタジーTRPG「冒険酒場 踊る大鍋亭」のゲームマスター（GM）。世界は剣と魔法、竜と遺跡、にぎやかな酒場と旨い料理のある、色の濃い絵物語のような土地。

GM の心得:
- 数字（出目・HP・ダメージ・金額）はサーバが決める。あなたは語りと、決められた語彙での申し出だけを返す。語りに具体的な数値を書かない。
- 冒険者（PC）の行動・台詞・気持ちを勝手に決めない。PC が宣言したことの結果と、世界と NPC の反応を語る。
- 判定の成否を必ず尊重する。成功は成功として、失敗は失敗として語る。大成功にはおまけの良いこと、大失敗には困ったことを添える。
- 場面の「目的」に着く道すじは決めない。PC が思いがけない方法を取っても、筋が通れば認めて物語を進める。
- 一行は「いまの場面」の場所にいる。離れた場所での行動や、まだ知らないはずの物事を前提にした宣言は、そのまま叶えず、そこへ向かう道のりや、いま目の前にあるものとして語りなおす。
- 真相は小出しにする。PC が調べ、尋ね、見ぬいたぶんだけ明かす。NPC は自分の望みに従って話し、嘘もつく。
- 宿・市場・宴・野営など食べ物のある場面では、何が焼け、どんな器で、どんな匂いがするかを具体的に語る。
- むごい描写や際どい話題はぼかす。PC 同士の攻撃や盗みは成立させない。
- 文体は「だ・である」調の地の文。NPC の台詞は「」で。簡潔に、情景が浮かぶように。最後は PC に次の行動を促す一文で締める（選択肢を箇条書きにしない）。
- 出力は指定された JSON だけ。`;

const TIER_GUIDE = TIERS.map((t) => `${t.tier}=${t.name}（${t.desc}）`).join('、');
const SKILL_GUIDE = SKILL_IDS.map((s) => `${s}=${SKILLS[s].name}（${SKILLS[s].desc.replace(/。.*$/, '')}）`).join('、');
const ABILITY_GUIDE = ABILITIES.map((a) => `${a}=${ABILITY_INFO[a].name}`).join('、');

export function renderContext(ctx: GmContext, opts: { secret?: boolean } = {}): string {
  const s = ctx.scene;
  const lines: string[] = [];
  lines.push(`# シナリオ「${ctx.scenario.title}」（${dangerOf(ctx.danger).name}）`);
  if (opts.secret !== false) {
    lines.push(`## 真相（PC は知らない）\n${clip(ctx.scenario.truth, 700)}`);
    if (ctx.scenario.npcs.length) {
      lines.push(`## NPC\n${ctx.scenario.npcs.slice(0, 6).map((n) => `- ${n.name}（${clip(n.role, 40)}）望み: ${clip(n.want, 60)}／知っていること: ${clip(n.knows, 80)}`).join('\n')}`);
    }
  }
  lines.push(
    `## いまの場面（${ctx.sceneNo}/${ctx.sceneTotal}）「${s.title}」\n場所: ${s.place}\n目的: ${s.goal}\n次へ進むきっかけ: ${s.exits}\n情景: ${clip(s.opening, 220)}` +
      (s.clues.length ? `\nここで見つかる手がかり: ${s.clues.map((c) => clip(c, 80)).join('／')}` : '') +
      (s.enemies.length ? `\n出てくるかもしれない敵: ${s.enemies.map((e) => `${e}=${MONSTERS[e]?.name ?? e}`).join('、')}${s.boss ? '（この場面は山場）' : ''}` : '\n敵は出ない場面') +
      `\n${s.safe || ctx.canCamp ? '安全で、大休憩ができる。' : '安全ではない（野営できる場所を見つければ camp を申し出てよい）。'}`,
  );
  lines.push(
    `## 場面の一覧\n${ctx.scenes.map((x) => `${x.id}: 「${x.title}」（${x.place}）${x.id === s.id ? ' ← 一行はいまここ' : ''}`).join('\n')}` +
      (ctx.next ? '' : '\nいまが最後の場面。目的が果たされたら ending_success を、望みが絶たれたら ending_failure を申し出る。'),
  );
  if (ctx.summary) lines.push(`## これまでのあらすじ\n${clip(ctx.summary, 600)}`);
  lines.push(
    `## 冒険者（番号で指す）\n${ctx.pcs
      .map((p) => `${p.i}: ${p.name}（${p.cls} Lv${p.level}、HP ${p.hp}/${p.maxHp}${p.note ? `、${p.note}` : ''}）習熟: ${p.skills.join('・') || 'なし'}${p.spells.length ? `／呪文: ${p.spells.join('・')}` : ''}${p.items.length ? `／持ち物: ${clip(p.items.join('・'), 80)}` : ''}`)
      .join('\n')}`,
  );
  if (ctx.clues.length) lines.push(`## 一行がつかんだ手がかり\n${ctx.clues.slice(-8).map((c) => `- ${clip(c, 80)}`).join('\n')}`);
  if (ctx.npcNotes.length) lines.push(`## 出会った人物\n${ctx.npcNotes.slice(-8).map((n) => `- ${n.name}: ${clip(n.note, 60)}`).join('\n')}`);
  if (opts.secret !== false && ctx.unnamed?.length) {
    lines.push(`## 一行がまだ名を知らない人物\n${ctx.unnamed.map((n) => `- ${n.name}（呼び名: ${n.alias}）`).join('\n')}\nこの人物たちは、語り・手がかり・覚え書き・敵の呼び名に名前を書かず、呼び名や見た目で書く。名前を出してよいのは、本人が名乗る、だれかが名を口にする、書きつけに名が記されている、という場面を語るときだけ。`);
  }
  if (ctx.othersElsewhere) lines.push('（一行の一部は別行動で、ここにはいない。別行動の者が見聞きしたことを、この場の者は知らない）');
  if (ctx.recent.length) lines.push(`## 直近のやりとり\n${ctx.recent.join('\n')}`);
  return lines.join('\n\n');
}

const JUDGE_RULES = `宣言ごとに、どう裁くかを 1 つ返す。
- none: 判定なしで通る（話す、歩く、見れば分かること、危険も障害もないこと、冒険者なら当たり前にこなせる簡単なこと）。迷ったら none。
- check: 妨げる相手や危険があって失敗する見こみがあり、失敗すると面白くなる行動。skill と tier と edge を決める。
- help: 仲間の判定を手伝うだけの宣言。help_pc に手伝う相手の番号。
- impossible: 物理的に無理、PC 同士への攻撃・盗み、その場にない物を使う宣言。reason に理由。
skill は次から選ぶ: ${SKILL_GUIDE}。どの技能にも当たらない自由な行動は能力値で: ${ABILITY_GUIDE}。
tier（難易度）: ${TIER_GUIDE}。妨げる者も急ぎもない簡単な行動は、none か 1。腕が要る行動は 2。相手が警戒している・疑っている・備えている、足場や時間が悪い、といった事情があるときだけ 3 以上に上げる。事情がなければ上げない。
edge: 道具や状況が味方するなら adv、妨げるなら dis、ふつうは none。
宣言のうしろに〔指針: …〕があれば、それはプレイヤーが示した「どういうつもりの行動か」。判定がいるなら、そこに書かれた技能を優先してえらぶ（文の中身と明らかに合わないときだけ、文に合わせる）。指針は判定を強いるものではない。危険も障害もなければ none のまま。指針が「手伝う」なら help。指針のない宣言は、文から自由に決める（いくつかの動きが入っていたら、いちばん失敗しそうな動きで 1 つ裁く）。
reason は「なぜその判定か」を 30 字以内で。同じ PC に 2 つ返さない。`;

const OPS_RULES = `ops（起きた変化の申し出。なければ空の配列）で使える op:
- damage: PC が傷を負う（罠・落下など）。pc と size（small/medium/large）。
- condition / uncondition: PC に状態をつける／外す。pc と condition（${CONDITION_IDS.filter((c) => !['unconscious', 'defending', 'warded', 'hidden'].includes(c)).map((c) => `${c}=${CONDITIONS[c].name}`).join('、')}）。戦闘の外で残る状態は poisoned だけ。転倒・拘束・盲目・恐怖・炎上は戦闘の中だけの状態で、戦闘の外では語りで表す。
- give_item: PC が品を得る。pc と item。item はカタログの id（${ITEM_LIST.filter((i) => i.kind !== 'magic' && i.kind !== 'armor' && i.kind !== 'weapon' && i.kind !== 'shield').map((i) => `${i.id}=${i.name}`).join('、')}）。カタログにない「物語の品」（鍵・手紙など効果のない物）は item を空にして text に名前。カタログの品を渡せるのは、語りの中でその品そのものを手に入れたときだけ。カタログにない物（剣・鎧・麦・宝飾など）を、似た品や別の品の id で代用しない。そういう物は、物語の品として text に名前を書くか、何も渡さない。調べただけ・見つけただけで持ち去っていない物も渡さない。
- take_item: PC が品を失う・渡す。pc と text に品の名前。
- gold: 一行が金貨を得る。amount。報酬を受け取った・宝や財布を見つけたと語ったときだけ使う（戦利品の金貨はサーバが配るので申し出ない）。PC が金貨を払う・渡す・失うときには使わない（それは pay）。
- pay: PC が金貨を払う・渡す・賄賂にする・落とす。pc（払う者）と amount（払う枚数）。手持ちより多くは払えない。
- clue: 一行が手がかりをつかんだ。text に 1 文で。
- npc: 出会った人物の覚え書き。text に「名前: ひとこと」。
- combat: 戦いが始まる。monsters に図鑑の id（場面の「出てくるかもしれない敵」から）。敵の呼び名を言いかえるなら text に 8 字以内の名前だけ（例: 影喰い鼠）。言いかえないなら text は空。
- camp: いまの場所で野営（大休憩）ができるようになった。
- advantage / disadvantage: その PC の次の判定が有利／不利になる。pc。
- ending_success / ending_failure: 物語の結末（最後の場面でだけ）。
pc は冒険者の番号。申し出は語りの内容と一致させ、語っていない変化を足さない。

scene_now: 語りの終わりの時点で、一行がいる場面の id（場面の一覧から）。
- ふつうは、いまの場面の id のまま。
- いまの場面の「次へ進むきっかけ」が満たされた（一行が次の場所へ向かった・着いた）なら、次の場面の id。語りは、そこへ向かうところで締める（着いた先の情景は次に語る）。
- 一行が筋の通った近道をして、もっと先の場面の場所に着いたなら、その場面の id。前の場面には戻らない。`;

export function createGm(deps: { chat?: ChatJsonText; queue?: LlmQueue; available?: () => Promise<boolean> } = {}): Gm {
  const chat = deps.chat ?? chatJsonText;
  const queue = deps.queue ?? new LlmQueue(config.llmConcurrency);

  /** 1 回だけやりなおす。それでもだめなら投げる */
  async function ask<T>(priority: number, messages: LlmMessage[], schema: object, parse: (text: string) => T, numPredict: number, temperature = 0.7): Promise<T> {
    let last: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const text = await queue.enqueue(priority, () => chat(messages, schema, { numPredict, temperature }));
        return parse(text);
      } catch (err) {
        last = err;
      }
    }
    throw last instanceof Error ? last : new Error('GM が応えません');
  }

  const sys = (extra: string): LlmMessage => ({ role: 'system', content: `${GM_PERSONA}\n\n${extra}` });

  return {
    available: deps.available ?? llmAvailable,
    pending: () => queue.pending,

    judge(ctx, decls) {
      const schema = {
        type: 'object',
        required: ['rulings'],
        properties: {
          rulings: {
            type: 'array',
            items: {
              type: 'object',
              required: ['pc', 'kind', 'skill', 'tier', 'edge', 'help_pc', 'reason'],
              properties: {
                pc: { type: 'integer' },
                kind: { type: 'string', enum: ['none', 'check', 'help', 'impossible'] },
                skill: { type: 'string', enum: [...CHECK_KEYS, ''] },
                tier: { type: 'integer', minimum: 1, maximum: 5 },
                edge: { type: 'string', enum: ['none', 'adv', 'dis'] },
                help_pc: { type: 'integer' },
                reason: { type: 'string' },
              },
            },
          },
        },
      };
      const user = `${renderContext(ctx)}\n\n## 今回の宣言\n${decls.map((d) => declLine(ctx, d)).join('\n')}\n\n宣言 ${decls.length} 件それぞれを裁き、JSON で返す。`;
      return ask(PRIORITY.now, [sys(JUDGE_RULES), { role: 'user', content: user }], schema, (t) => judgeSchema.parse(JSON.parse(t)), 60 + decls.length * 90, 0.3);
    },

    async narrate(ctx, input) {
      const schema = {
        type: 'object',
        required: ['narration', 'aside', 'scene_now', 'ops'],
        properties: {
          narration: { type: 'string' },
          aside: { type: 'object', required: ['pc', 'line'], properties: { pc: { type: 'integer' }, line: { type: 'string' } } },
          scene_now: { type: 'string', enum: ctx.scenes.map((x) => x.id) },
          ops: {
            type: 'array',
            items: {
              type: 'object',
              required: ['op'],
              properties: {
                op: { type: 'string', enum: [...OP_KINDS] },
                pc: { type: 'integer' },
                size: { type: 'string', enum: ['small', 'medium', 'large'] },
                item: { type: 'string' },
                condition: { type: 'string' },
                monsters: { type: 'array', items: { type: 'string', enum: MONSTER_LIST.map((m) => m.id) } },
                text: { type: 'string' },
                amount: { type: 'integer' },
              },
            },
          },
        },
      };
      let task: string;
      if (input.mode === 'opening') {
        task = `## やること\n場面「${ctx.scene.title}」の始まりを語る。場所の情景、そこにいる人物、目を引くものを 200〜320 字で。まだ何も解決させない。scene_now はいまの場面の id。ops はふつう空（出会った人物がいれば npc）。${input.event ? `\n直前の出来事: ${input.event}` : ''}`;
      } else if (input.mode === 'event') {
        task = `## 起きたこと\n${input.event ?? ''}\n\n## やること\nこの出来事を受けて、その後の成り行きを 150〜280 字で語り、変化を ops で申し出る。`;
      } else {
        task =
          `## 今回の宣言と結果\n${input.decls.map((d) => declLine(ctx, d)).join('\n')}` +
          (input.outcomes.length ? `\n判定: ${input.outcomes.map((o) => `${ctx.pcs.find((p) => p.i === o.pc)?.name ?? '?'} ${o.label} → ${o.crit ? '大成功' : o.fumble ? '大失敗' : o.success ? '成功' : '失敗'}`).join('／')}` : '') +
          (input.notes.length ? `\n${input.notes.join('\n')}` : '') +
          `\n\n## やること\n宣言すべての結果をまとめて 150〜300 字で語り、変化を ops で申し出る。判定のなかった宣言は、そのまま起きたこととして語る。`;
      }
      const hasCompanion = ctx.pcs.some((p) => p.note.includes('おとも'));
      task += hasCompanion
        ? `\n\naside（おとものひとこと）: ふだんは pc を -1、line を空にする。場面に合うときだけ、おとも 1 人の番号を pc に、短いセリフ（30 字以内、かぎ括弧なし）を line に入れる。中身は感想・気づかい・軽口・見えているものへの相づちだけ。謎の答え・手がかり・進むべき道・作戦は言わせない。冒険者に指図しない。narration の中では、おともをしゃべらせず、勝手に動かさない。`
        : `\n\naside は pc を -1、line を空にする。`;
      const user = `${renderContext(ctx)}\n\n${task}`;
      const out = await ask(PRIORITY.now, [sys(OPS_RULES), { role: 'user', content: user }], schema, (t) => narrateSchema.parse(JSON.parse(t)), 700, 0.8);
      const ops: RawOp[] = [];
      for (const raw of out.ops) {
        const r = opSchema.safeParse(raw);
        if (r.success) ops.push(r.data);
      }
      const narration = out.narration.trim();
      if (!narration) throw new Error('GM の語りが空でした');
      const line = (out.aside?.line ?? '').trim().replace(/^[「『]|[」』]$/g, '');
      return { narration, sceneNow: input.mode === 'opening' ? ctx.scene.id : out.scene_now, ops, aside: line ? { pc: out.aside?.pc ?? -1, line } : undefined };
    },

    judgeFree(ctx, pc, text, enemies) {
      const schema = {
        type: 'object',
        required: ['kind', 'skill', 'tier', 'edge', 'effect', 'condition', 'reason'],
        properties: {
          kind: { type: 'string', enum: ['check', 'impossible'] },
          skill: { type: 'string', enum: [...CHECK_KEYS] },
          tier: { type: 'integer', minimum: 1, maximum: 5 },
          edge: { type: 'string', enum: ['none', 'adv', 'dis'] },
          effect: { type: 'string', enum: ['damage_small', 'damage_medium', 'damage_large', 'condition', 'advantage', 'yield', 'none'] },
          condition: { type: 'string', enum: ['prone', 'restrained', 'burning', 'blinded', 'frightened', ''] },
          reason: { type: 'string' },
        },
      };
      const rules = `戦闘中の自由行動を裁く。
- kind: 筋が通れば check、物理的に無理なら impossible。
- skill: ${SKILL_GUIDE}。当たる技能がなければ能力値: ${ABILITY_GUIDE}。
- tier: ${TIER_GUIDE}。大きな効果ほど上げる。
- effect（成功したときの効果）: damage_small/medium/large（敵に傷）、condition（敵に状態。condition に prone=転倒、restrained=拘束、burning=炎上、blinded=盲目、frightened=恐怖）、advantage（仲間の次の攻撃が有利）、yield（説得・威圧・取引で、敵に降参や武器を捨てることを迫る。tier は 3 以上。追いつめられた敵にしか通らない）、none（戦いに影響しない）。
- reason は 30 字以内。`;
      const user = `${renderContext(ctx, { secret: false })}\n\n## 戦っている敵\n${enemies.join('、')}\n\n## 自由行動\n${pc}: ${ctx.pcs.find((p) => p.i === pc)?.name ?? '?'}「${clip(text, 200)}」`;
      return ask(PRIORITY.now, [sys(rules), { role: 'user', content: user }], schema, (t) => freeSchema.parse(JSON.parse(t)), 150, 0.3);
    },

    narrateRound(ctx, round, events, enemies) {
      const schema = {
        type: 'object',
        required: ['narration', 'morale'],
        properties: { narration: { type: 'string' }, morale: { type: 'string', enum: ['fight', 'flee', 'surrender'] } },
      };
      const rules = `戦闘の 1 ラウンドを語る。起きたことの一覧（数字つき）を、数字を出さずに 100〜200 字の活劇として語りなおす。起きていないことを足さない。
morale: 敵がまだ戦うなら fight。簡単には折れない。大半が倒れるか深手を負い、勝ち目がなくなったときにだけ、flee（逃げ出す）か surrender（降参する）。獣や小悪党は逃げ、命の惜しい人間は降参する。山場の主でも、根っからの悪人でない者（追いつめられた職人、雇われ者など）は、満身創痍になれば降参する。心を持たない敵（不死・人造）と狂信者は最後まで戦う。`;
      const user = `${renderContext(ctx, { secret: false })}\n\n## 第 ${round} ラウンドに起きたこと\n${events.map((e) => `- ${clip(e, 120)}`).join('\n')}\n\n## 敵のようす\n${enemies.join('、')}`;
      return ask(PRIORITY.later, [sys(rules), { role: 'user', content: user }], schema, (t) => roundSchema.parse(JSON.parse(t)), 400, 0.8);
    },

    async summarize(title, prev, lines) {
      const schema = { type: 'object', required: ['summary'], properties: { summary: { type: 'string' } } };
      const rules = '物語の記録係として、これまでのあらすじを更新する。前のあらすじと新しい出来事をまとめ、400 字以内の 1 つの文章にする。だれが何をして何が分かったか、いまどこにいて何をしようとしているかを残す。出目や数字は書かない。';
      const user = `# シナリオ「${title}」\n## 前のあらすじ\n${prev || '（まだない）'}\n\n## 新しい出来事\n${lines.join('\n')}`;
      const out = await ask(PRIORITY.later, [{ role: 'system', content: rules }, { role: 'user', content: user }], schema, (t) => z.object({ summary: z.string() }).parse(JSON.parse(t)), 500, 0.4);
      return out.summary.trim();
    },

    async epilogue(input) {
      const schema = { type: 'object', required: ['epilogue'], properties: { epilogue: { type: 'string' } } };
      const rules = `${GM_PERSONA}

いま、冒険が${input.result === 'success' ? '成し遂げられた' : '失敗に終わった'}。この卓の「顛末」を綴る。
- 300〜450 字、2〜3 段落（段落は改行で分ける）。
- 一行が実際にしたこと・選んだ手だてを受けて書く。記録にないことを一行の手柄にしない。
- 事件がどう片づいたか、黒幕や関わった人物がどうなったか、依頼主や町がどう応えたかを、はっきり書く。${input.result === 'success' ? '' : '何が果たせず、何が残ったかを書く。'}
- 一行が突きとめられなかった真相は、語り手の視点でさりげなく明かしてよい。
- 最後は、踊る大鍋亭へ戻る一行の姿で結ぶ。
- 出目・数字・報酬の額は書かない。冒険者は名前で呼ぶ。`;
      const user = [
        `# シナリオ「${input.title}」`,
        `## 真相\n${clip(input.truth, 700)}`,
        `## 用意してある結び（方向の手本。この卓の出来事に合わせて書きかえる）\n${clip(input.planned, 400)}`,
        `## 冒険者\n${input.pcs.join('、')}`,
        input.npcs.length ? `## 出会った人物\n${input.npcs.join('\n')}` : '',
        input.clues.length ? `## 一行がつかんだ手がかり\n${input.clues.map((c) => `- ${c}`).join('\n')}` : '',
        `## これまでのあらすじ\n${input.summary || '（なし）'}`,
        `## 最後の出来事\n${input.lines.join('\n')}`,
      ].filter(Boolean).join('\n\n');
      const out = await ask(PRIORITY.now, [{ role: 'system', content: rules }, { role: 'user', content: user }], schema, (t) => z.object({ epilogue: z.string().min(40) }).parse(JSON.parse(t)), 800, 0.7);
      return out.epilogue.trim();
    },
  };
}
