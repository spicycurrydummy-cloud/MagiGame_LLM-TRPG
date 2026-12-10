// シナリオの自動生成。骨組み → 章ごとの場面 → 人物 の順に、3 回以上に分けて LLM に書かせる。
// プレイヤーに見せるのは card（題とざっくりしたあらすじ）だけ。
import crypto from 'node:crypto';
import { LENGTHS, MONSTERS, MONSTER_LIST, type Danger, type Length } from '@trpg-kagaribi/shared';
import { z } from 'zod';
import { config } from '../config.ts';
import type { Npc, Scenario, Scene } from '../game/state.ts';
import type { ChatJsonText, LlmMessage } from '../llm/ollama.ts';
import { PRIORITY, type LlmQueue } from '../llm/queue.ts';

const CHAPTER_SCENES: Record<Length, number[]> = { short: [4], medium: [4, 3], long: [4, 3, 3, 3] };

const outlineSchema = z.object({
  title: z.string().min(1),
  stage: z.string().min(1),
  blurb: z.string().min(1),
  truth: z.string().min(1),
  success: z.string().min(1),
  failure: z.string().min(1),
  danger: z.number().optional().default(2),
  chapters: z.array(z.object({ title: z.string(), summary: z.string() })).min(1),
});

const sceneSchema = z.object({
  title: z.string().min(1),
  place: z.string().min(1),
  goal: z.string().min(1),
  exits: z.string().min(1),
  opening: z.string().min(1),
  enemies: z.array(z.string()).optional().default([]),
  boss: z.boolean().optional().default(false),
  clues: z.array(z.string()).optional().default([]),
  safe: z.boolean().optional().default(false),
});

const npcSchema = z.object({ name: z.string().min(1), alias: z.string().optional().default(''), role: z.string(), want: z.string(), knows: z.string() });

const WORLD = `舞台は中世ファンタジーの世界。剣と魔法、竜と遺跡、港町と森と山、にぎやかな酒場と旨い料理。色の濃い絵物語のような雰囲気。冒険者は宿「踊る大鍋亭」を根城にしている。
- 既存の作品の固有名詞（人物・地名・組織）は使わず、すべて新しく作る。
- むごい描写や際どい題材は避ける。
- どこかに、食べ物や料理が印象に残る場面を入れる。`;

const clip = (s: string, n: number) => [...s.trim()].slice(0, n).join('');

export interface GenerateDeps {
  chat: ChatJsonText;
  queue: LlmQueue;
}

export async function generateScenario(
  deps: GenerateDeps,
  opts: { length: Length; hint: string; avgLevel: number; onStep?: (step: string) => void },
): Promise<Scenario> {
  const { length } = opts;
  const perChapter = CHAPTER_SCENES[length];
  const L = LENGTHS[length];

  async function ask<T>(messages: LlmMessage[], schema: object, parse: (t: string) => T, numPredict: number): Promise<T> {
    let last: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const text = await deps.queue.enqueue(PRIORITY.later, () => deps.chat(messages, schema, { numPredict, temperature: 0.9, timeoutMs: config.llmLongTimeoutMs }));
        return parse(text);
      } catch (err) {
        last = err;
      }
    }
    throw last instanceof Error ? last : new Error('シナリオを書けませんでした');
  }

  // 1. 骨組み
  opts.onStep?.('物語の骨組みを練っている');
  const str = { type: 'string' };
  const outline = await ask(
    [
      {
        role: 'system',
        content: `あなたは TRPG のシナリオ作家。${WORLD}\n\n${L.name}（全 ${perChapter.length} 章、${perChapter.reduce((a, b) => a + b, 0)} 場面、${L.sessions}）のシナリオの骨組みを書く。
- title: 題（12 字以内）。
- stage: 舞台をひとことで（20 字以内）。
- blurb: プレイヤーに見せるあらすじ（120〜180 字）。発端と依頼だけを書き、真相・黒幕・結末は書かない。
- truth: GM だけが知る真相（250〜400 字）。だれが、なぜ、何をしたか。解決の道が 2 つ以上あるように。
- success / failure: 成功・失敗の結末（それぞれ 80〜140 字）。
- danger: おすすめの危険度。1=死なない気楽な冒険、2=ふつう、3=命がけ。
- chapters: 各章の題と流れ（それぞれ 60〜120 字）。ちょうど ${perChapter.length} 章。`,
      },
      { role: 'user', content: opts.hint ? `卓からの注文: 「${clip(opts.hint, 200)}」。これを踏まえて書く。` : 'お任せで、意外性のある一本を。' },
    ],
    {
      type: 'object',
      required: ['title', 'stage', 'blurb', 'truth', 'success', 'failure', 'danger', 'chapters'],
      properties: {
        title: str, stage: str, blurb: str, truth: str, success: str, failure: str,
        danger: { type: 'integer', minimum: 1, maximum: 3 },
        chapters: { type: 'array', minItems: perChapter.length, maxItems: perChapter.length, items: { type: 'object', required: ['title', 'summary'], properties: { title: str, summary: str } } },
      },
    },
    (t) => outlineSchema.parse(JSON.parse(t)),
    1100,
  );

  // 2. 章ごとの場面
  const budgetPower = Math.max(1, opts.avgLevel) * 2.5;
  const monsterGuide = MONSTER_LIST.filter((m) => m.power <= budgetPower + 1).map((m) => `${m.id}=${m.name}`).join('、');
  const scenes: Scene[] = [];
  for (let ch = 0; ch < perChapter.length; ch++) {
    const count = perChapter[ch]!;
    opts.onStep?.(perChapter.length > 1 ? `第 ${ch + 1} 章の場面を書いている` : '場面を書いている');
    const isFirst = ch === 0;
    const isLast = ch === perChapter.length - 1;
    const prev = scenes.slice(-2).map((s) => `「${s.title}」（${s.place}）`).join(' → ');
    const out = await ask(
      [
        {
          role: 'system',
          content: `あなたは TRPG のシナリオ作家。${WORLD}\n\nシナリオの第 ${ch + 1} 章の場面を、ちょうど ${count} つ書く。
- title: 場面の題（12 字以内）。place: 場所（20 字以内）。
- goal: この場面で冒険者が果たすこと（1 文）。道すじは決めない。
- exits: 次の場面へ進むきっかけ（1 文）。
- opening: 場面の始まりの情景（80〜140 字）。五感に訴える。
- enemies: 出てくるかもしれない敵を図鑑の id で 0〜3 種。戦いのない場面は空。使える id: ${monsterGuide}
- boss: 章の山場の戦いなら true。
- clues: この場面で見つかる手がかり（0〜3 個、それぞれ 1 文）。真相に少しずつ近づくように。
- safe: 宿や村など、安心して眠れる場所なら true。
${isFirst ? '- 最初の場面は、依頼を受けて支度をする安全な場面（safe: true、敵なし）にする。\n' : ''}${isLast ? '- 最後の場面は物語の山場（boss: true）。倒す以外の解決も成り立つようにする。\n' : '- 章の最後の場面は、次の章へ進む区切りにする。\n'}`,
        },
        {
          role: 'user',
          content: `# シナリオ「${outline.title}」（${outline.stage}）\n真相: ${clip(outline.truth, 500)}\n\n章立て:\n${outline.chapters.map((c, i) => `第 ${i + 1} 章「${c.title}」: ${clip(c.summary, 160)}`).join('\n')}\n\n${prev ? `ここまでの場面: ${prev}\n\n` : ''}第 ${ch + 1} 章「${outline.chapters[ch]?.title ?? ''}」の場面 ${count} つを書く。`,
        },
      ],
      {
        type: 'object',
        required: ['scenes'],
        properties: {
          scenes: {
            type: 'array', minItems: count, maxItems: count,
            items: {
              type: 'object',
              required: ['title', 'place', 'goal', 'exits', 'opening', 'enemies', 'boss', 'clues', 'safe'],
              properties: {
                title: str, place: str, goal: str, exits: str, opening: str,
                enemies: { type: 'array', maxItems: 3, items: { type: 'string', enum: MONSTER_LIST.map((m) => m.id) } },
                boss: { type: 'boolean' },
                clues: { type: 'array', maxItems: 3, items: str },
                safe: { type: 'boolean' },
              },
            },
          },
        },
      },
      (t) => z.object({ scenes: z.array(sceneSchema).min(1) }).parse(JSON.parse(t)).scenes,
      400 + count * 420,
    );
    for (const s of out.slice(0, count)) {
      scenes.push({
        id: `s${scenes.length + 1}`, chapter: ch + 1,
        title: clip(s.title, 20), place: clip(s.place, 30), goal: clip(s.goal, 120), exits: clip(s.exits, 120), opening: clip(s.opening, 220),
        enemies: [...new Set(s.enemies.filter((e) => MONSTERS[e]))].slice(0, 3),
        boss: s.boss, clues: s.clues.map((c) => clip(c, 100)).filter(Boolean).slice(0, 3), safe: s.safe,
      });
    }
  }
  if (scenes.length < 2) throw new Error('場面が足りません');
  scenes[0]!.safe = true;
  scenes[0]!.enemies = [];
  scenes[0]!.boss = false;
  const lastScene = scenes[scenes.length - 1]!;
  lastScene.boss = lastScene.enemies.length > 0;

  // 3. 人物
  opts.onStep?.('登場人物に息を吹きこんでいる');
  let npcs: Npc[] = [];
  try {
    npcs = await ask(
      [
        {
          role: 'system',
          content: `あなたは TRPG のシナリオ作家。${WORLD}\n\nシナリオの主な登場人物を 3〜5 人書く。依頼人、敵役、鍵を握る脇役を入れる。\n- name: 名前（新しく作る。肩書きは付けず名前だけ）。alias: その人の名をまだ知らない者から見た呼び名（見た目か肩書きで 12 字以内。正体や悪事は書かない。例: 頬に傷のある大男）。role: 立場（30 字以内）。want: 望み（40 字以内）。knows: 知っていること・隠していること（60 字以内）。`,
        },
        { role: 'user', content: `# シナリオ「${outline.title}」（${outline.stage}）\n真相: ${clip(outline.truth, 500)}\n\n場面: ${scenes.map((s) => `「${s.title}」`).join(' → ')}` },
      ],
      {
        type: 'object',
        required: ['npcs'],
        properties: { npcs: { type: 'array', minItems: 3, maxItems: 5, items: { type: 'object', required: ['name', 'alias', 'role', 'want', 'knows'], properties: { name: str, alias: str, role: str, want: str, knows: str } } } },
      },
      (t) => z.object({ npcs: z.array(npcSchema) }).parse(JSON.parse(t)).npcs.slice(0, 5).map((n) => ({ name: clip(n.name, 16), ...(n.alias.trim() ? { alias: clip(n.alias, 24) } : {}), role: clip(n.role, 50), want: clip(n.want, 80), knows: clip(n.knows, 120) })),
      700,
    );
  } catch {
    // 人物が書けなくても、真相と場面があれば遊べる
  }

  const danger = Math.min(3, Math.max(1, Math.round(outline.danger))) as Danger;
  return {
    card: { id: `gen-${crypto.randomBytes(5).toString('hex')}`, title: clip(outline.title, 24), blurb: clip(outline.blurb, 260), length, danger, premade: false, stage: clip(outline.stage, 30) },
    truth: clip(outline.truth, 700),
    scenes, npcs,
    success: clip(outline.success, 240),
    failure: clip(outline.failure, 240),
  };
}
