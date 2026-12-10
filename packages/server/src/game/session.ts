// 冒険の進行。1 つのセーブを開いているあいだ、その状態を持ち、宣言 → 判定 → 語りを回す。
import crypto from 'node:crypto';
import {
  ABILITIES, CLASSES, COMBAT_TURN_MS, COMPANION_KINDS, CONDITIONS, DECLARE_WAIT_MS, INTENTS, ITEMS, LENGTHS, MEALS, MONSTERS, ROLL_WAIT_MS, SKILLS, SKILL_IDS,
  SPELLS, STORY_ITEM, TEXT_MAX, addItem, bagRoom, combineEdge, countItem, dangerOf, derive, findRecipe, gainXp, hasSpecial, itemName, removeItem, rollDice,
  tidyItems, tierOf, newSheet,
  type Ability, type ClientMessage, type CombatView, type CombatantView, type CompanionKind, type ConditionId, type Danger, type GroupView,
  type HpState, type LogEntry, type LogKind, type PcView, type PlayView, type RewardView, type Rng, type RollInfo, type Sheet, type SkillId,
  type TurnPhase,
} from '@trpg-kagaribi/shared';
import type { Db } from '../db.ts';
import type { CheckOutcome, Declaration, Gm, GmContext, NarrateOut, RawOp } from '../gm/gm.ts';
import {
  addCond, beginFree, lastingCond, castSpell, currentId, defaultZone, enemyMoraleBreak, homeZone, finishCombat, healPc, pcAction, pcCheck, pcId, removeCond, resolveFree,
  rollInfo, skillMod, startCombat, step, timeoutAction, trapDamage, useItem, type Env, type FreeRuling,
} from './combat.ts';
import { applyEquip, applyLevelUp } from './sheetops.ts';
import { activeOf, membersOf, newTurn, sceneIndex, sceneOf, type Group, type PcState, type RollState, type Ruling, type SaveState, type Scenario } from './state.ts';

export interface SessionDeps {
  db: Db;
  gm: Gm;
  rng?: Rng;
  /** 状態が変わった（画面へ送りなおす） */
  onChange: () => void;
  /** テストでは待ち時間を 0 にする */
  delays?: { declareMs: number; rollMs: number; turnMs: number; enemyMs: number };
}

const clean = (raw: unknown, max = TEXT_MAX): string =>
  typeof raw === 'string' ? [...raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('') : '';
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const newId = () => crypto.randomBytes(6).toString('base64url');

const GROUP_NAMES = ['本隊', '別働隊・甲', '別働隊・乙', '別働隊・丙', '別働隊・丁', '別働隊・戊', '別働隊・己', '別働隊・庚', '別働隊・辛'];

function newPc(sheet: Sheet, groupId: string, companion: CompanionKind | null = null): PcState {
  const meal = sheet.meal ? MEALS.find((m) => m.id === sheet.meal) : undefined;
  const buff = meal ? { name: meal.name, desc: meal.effect, mods: meal.mods } : null;
  const d = derive(sheet, buff);
  return {
    sheet, hp: d.maxHp, mp: d.maxMp, conds: [], death: { s: 0, f: 0 }, groupId, channels: [groupId], absent: false, companion,
    zone: defaultZone(sheet.cls), edge: null, buff, used: [], serious: false, dead: false,
  };
}

/** 1 つの場面で GM が渡せる、効果のある品の数 */
const SCENE_GIFTS = 5;
/** 品の名前のほかに、語りでその品を指しているとみなす言葉 */
const ITEM_WORDS: Record<string, string[]> = {
  potion: ['霊薬', 'ポーション', '薬瓶'], great_potion: ['霊薬', 'ポーション'], mana_potion: ['水薬'], antidote: ['解毒', '毒消し'], smelling_salts: ['気つけ', '気付け'],
  fire_flask: ['火炎瓶', '油瓶'], flash_powder: ['閃光'], holy_water: ['聖水'], thieves_tools: ['七つ道具', '鍵開け', '解錠'], rope: ['縄', 'ロープ', '綱'], torch: ['松明', 'たいまつ'],
  crowbar: ['鉄梃', 'バール', 'かなてこ'], climbing_kit: ['登攀', '鉤縄'], healers_kit: ['薬師の鞄', '包帯', '手当ての道具'], cook_set: ['鍋'],
  ration: ['干し肉', '堅パン', '保存食', '糧食'], cheese: ['チーズ'], honey_cake: ['焼き菓子', '蜂蜜'], meat: ['肉'], mushroom: ['茸', 'きのこ', 'キノコ'], fish: ['魚'],
  herb: ['香草', '薬草', 'ハーブ'], root: ['根菜', '蕪', '人参', '芋'], egg: ['卵'], pepper: ['唐辛子'],
};
const itemWords = (id: string, name: string): string[] => [name, ...(ITEM_WORDS[id] ?? [])];

function newGroup(id: string, name: string, sceneId: string, goldLeft: number): Group {
  return { id, name, sceneId, summary: '', summarizedTo: 0, shortRestUsed: false, canCook: false, camp: false, goldLeft, combat: null, turn: newTurn(), mergeRequests: [] };
}

const COMPANION_ABILITIES: Record<CompanionKind, Record<Ability, number>> = {
  shield: { str: 3, dex: 0, con: 2, int: 0, wis: 1, cha: 0 },
  healer: { str: 1, dex: 0, con: 1, int: 0, wis: 3, cha: 1 },
  archer: { str: 0, dex: 3, con: 1, int: 0, wis: 2, cha: 0 },
  lantern: { str: -1, dex: 2, con: 1, int: 3, wis: 1, cha: 1 },
};

function companionSheet(kind: CompanionKind, level: number): Sheet {
  const def = COMPANION_KINDS[kind];
  const cls = CLASSES[def.cls];
  const free = SKILL_IDS.filter((s) => !cls.skills.includes(s)).slice(0, 3);
  const sheet = newSheet(`cpu-${kind}`, 'cpu', 'CPU', { name: def.name, origin: 'human', cls: def.cls, abilities: COMPANION_ABILITIES[kind], skills: free, portrait: 0 });
  sheet.level = Math.max(1, level);
  sheet.status = 'away';
  return sheet;
}

/** 新しいセーブを作る。PC はここで「留守」になる */
export function createSave(scenario: Scenario, danger: Danger, sheets: Sheet[], companions: CompanionKind[]): SaveState {
  const id = newId();
  const first = scenario.scenes[0]!;
  const now = new Date().toISOString();
  const avg = Math.max(1, Math.round(sheets.reduce((n, s) => n + s.level, 0) / Math.max(1, sheets.length)));
  const pcs: Record<string, PcState> = {};
  const committed: Record<string, Sheet> = {};
  for (const s of sheets) {
    const sheet: Sheet = { ...copy(s), status: 'away', saveId: id };
    pcs[sheet.id] = newPc(sheet, 'g1');
    sheet.meal = null;
    committed[sheet.id] = copy(sheet);
  }
  for (const kind of [...new Set(companions)]) {
    const sheet = companionSheet(kind, avg);
    sheet.saveId = id;
    pcs[sheet.id] = newPc(sheet, 'g1', kind);
    pcs[sheet.id]!.zone = homeZone(pcs[sheet.id]!);
  }
  return {
    id, title: scenario.card.title, scenario: copy(scenario), danger, status: 'active', chapter: first.chapter,
    pcs, groups: [newGroup('g1', GROUP_NAMES[0]!, first.id, sceneGold(Object.values(pcs)))], groupSeq: 1,
    clues: [], npcs: [], recipes: [], bestiary: [], committed, hurtThisChapter: [], ended: null, createdAt: now, updatedAt: now,
  };
}

function sceneGold(members: PcState[]): number {
  const real = members.filter((p) => !p.companion);
  const avg = real.reduce((n, p) => n + p.sheet.level, 0) / Math.max(1, real.length);
  return Math.round(10 * avg * Math.max(1, real.length));
}

const MAGIC_BY_CLASS: Record<string, string> = { fighter: 'sword_plus1', rogue: 'dagger_plus1', ranger: 'bow_plus1', mage: 'staff_plus1', cleric: 'ring_protection', bard: 'charm_tongue' };
const MAGIC_POOL = ['ring_protection', 'boots_swift', 'cloak_shadow', 'circlet_wisdom', 'amulet_vitality', 'belt_giant', 'charm_tongue', 'spoon_plenty'];

interface Timers {
  declare?: ReturnType<typeof setTimeout>;
  declareAt?: number;
  roll?: ReturnType<typeof setTimeout>;
  turn?: ReturnType<typeof setTimeout>;
  turnAt?: number;
  step?: ReturnType<typeof setTimeout>;
  /** 直前のひと区切りを、まだ画面に見せきっていない */
  beat?: boolean;
}

export class Session {
  readonly logs: LogEntry[];
  private readonly rng: Rng;
  private readonly env: Env;
  private readonly timers = new Map<string, Timers>();
  private readonly delays: NonNullable<SessionDeps['delays']>;
  private stopped = false;
  /** GM に頼んでいる仕事の数（止まって困る状態かどうかの判断に使う） */
  private busy = 0;
  /** 戦闘のひと区切りのあいだに出た記録（演出に使う） */
  private fxLines: { groupId: string; lines: string[] } | null = null;

  constructor(
    readonly save: SaveState,
    logs: LogEntry[],
    private readonly deps: SessionDeps,
  ) {
    this.logs = logs;
    this.rng = deps.rng ?? Math.random;
    this.delays = deps.delays ?? { declareMs: DECLARE_WAIT_MS, rollMs: ROLL_WAIT_MS, turnMs: COMBAT_TURN_MS, enemyMs: 1700 };
    this.env = { save, rng: this.rng, log: (groupId, kind, text, extra) => this.log(groupId, kind, text, extra) };
  }

  // ===== 始める・止める =====

  /** 新しい冒険の始まり: 最初の場面を GM が語る */
  begin(): void {
    const g = this.save.groups[0]!;
    const s = sceneOf(this.save, g);
    this.log('all', 'scene', `「${this.save.title}」 ── ${dangerOf(this.save.danger).name}`);
    this.log(g.id, 'scene', `第 1 場 ── ${s.title}（${s.place}）`);
    for (const p of Object.values(this.save.pcs)) if (p.buff && !p.companion) this.log(g.id, 'food', `${p.sheet.name}は出発前に「${p.buff.name}」を平らげてきた（${p.buff.desc}）。`, { charId: p.sheet.id });
    this.persist();
    this.runGm(g, 'opening');
  }

  /** 続きから: 中断で宙に浮いた状態を片づけ、あらすじを出す */
  resume(): void {
    for (const g of this.save.groups) {
      if (g.turn.phase !== 'free') {
        g.turn.phase = 'free';
        g.turn.rolls = [];
        g.turn.gmError = null;
      }
      if (g.combat) g.combat.left.freePending = false;
      this.log(g.id, 'system', `── 冒険を再開する ──${g.summary ? `\n前回までのあらすじ: ${g.summary}` : ''}`);
    }
    this.persist();
    for (const g of this.save.groups) if (g.combat) this.runCombat(g);
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers.values()) {
      clearTimeout(t.declare);
      clearTimeout(t.roll);
      clearTimeout(t.turn);
      clearTimeout(t.step);
    }
    this.timers.clear();
    this.persist();
  }

  get ended(): boolean {
    return !!this.save.ended;
  }

  /** GM の返事を待っている・戦闘の最中など、止まって困る状態か */
  get inProgress(): boolean {
    return this.busy > 0 || this.save.groups.some((g) => !!g.combat || g.turn.phase !== 'free');
  }

  private timer(g: Group): Timers {
    let t = this.timers.get(g.id);
    if (!t) this.timers.set(g.id, (t = {}));
    return t;
  }

  private persist(): void {
    this.save.updatedAt = new Date().toISOString();
    this.deps.db.putSave(this.save);
  }

  // ===== 名前の出しかた =====
  // シナリオの人物の名前は、一行が物語の中で知るまで画面に出さない（呼び名に置きかえる）。
  // 中の記録は名前のまま持つので、名を知ったあとは、前の手がかりも名前で読める。

  /** 人物の名前 → その名前が語りや会話に出た組（'all' をふくむ） */
  private readonly revealed = new Map<string, Set<string>>();
  private revealScanned = 0;

  private scanReveals(): void {
    const npcs = this.save.scenario.npcs;
    for (; this.revealScanned < this.logs.length; this.revealScanned++) {
      const e = this.logs[this.revealScanned]!;
      if (e.kind !== 'gm' && e.kind !== 'say' && e.kind !== 'declare') continue;
      for (const n of npcs) {
        if (!e.text.includes(n.name)) continue;
        let set = this.revealed.get(n.name);
        if (!set) this.revealed.set(n.name, (set = new Set()));
        set.add(e.groupId);
      }
    }
  }

  /** この見る人たち（読めるログの組・冒険者）が、まだ名を知らない人物 */
  private unnamed(channels: Set<string>, charIds: Set<string>): Array<{ name: string; alias: string }> {
    // 冒険が終われば真相も明かされるので、隠さない
    if (this.save.ended) return [];
    this.scanReveals();
    const card = this.save.scenario.card;
    const open = `${card.title}\n${card.blurb}\n${card.stage}`;
    const noted = this.save.npcs.filter((n) => n.known.some((k) => charIds.has(k))).map((n) => n.name);
    return this.save.scenario.npcs
      .filter((n) => {
        if (n.name.length < 2 || open.includes(n.name) || noted.some((x) => x.includes(n.name))) return false;
        const seen = this.revealed.get(n.name);
        return !seen || ![...seen].some((gid) => gid === 'all' || channels.has(gid));
      })
      .map((n) => ({ name: n.name, alias: n.alias?.trim() || '名も知らぬ者' }));
  }

  /** まだ知らない名前を、呼び名に置きかえる関数 */
  private masker(unnamed: Array<{ name: string; alias: string }>): (text: string) => string {
    if (unnamed.length === 0) return (text) => text;
    // 長い名前から先に置きかえる（短い名前が、長い名前の一部のことがある）
    const list = [...unnamed].sort((a, b) => b.name.length - a.name.length);
    return (text) => list.reduce((t, n) => (t.includes(n.name) ? t.split(n.name).join(n.alias) : t), text);
  }

  /** 預かっていた「次の手」を、手番が空いた組の宣言にする */
  private drainQueued(): void {
    for (const g of this.save.groups) {
      const q = g.queued;
      if (!q || Object.keys(q).length === 0) continue;
      // 戦いが始まった・冒険が終わったら、前の状況で書いた手は流す
      if (this.save.ended || g.combat) {
        g.queued = {};
        continue;
      }
      if (g.turn.phase !== 'free') continue;
      g.queued = {};
      const can = new Set(this.declarers(g).map((p) => p.sheet.id));
      let moved = false;
      for (const [id, d] of Object.entries(q)) {
        // 場面が変わっていたら流す（前の場所での手なので）
        if (d.sceneId !== g.sceneId || !can.has(id) || g.turn.declarations[id]) continue;
        g.turn.declarations[id] = { text: d.text, passed: false, intent: d.intent };
        moved = true;
      }
      if (moved) {
        g.turn.gmError = null;
        this.afterDeclare(g);
      }
    }
  }

  private changed(): void {
    if (this.stopped) return;
    // ばらけた束をまとめる（使う・渡すで、同じ品が 2 欄に分かれることがある）
    for (const p of Object.values(this.save.pcs)) tidyItems(p.sheet.items);
    this.drainQueued();
    this.persist();
    this.deps.onChange();
  }

  private log(groupId: string, kind: LogKind, text: string, extra: { name?: string; charId?: string; roll?: RollInfo } = {}): void {
    const entry: LogEntry = { id: (this.logs[this.logs.length - 1]?.id ?? 0) + 1, groupId, kind, text, ...extra };
    this.logs.push(entry);
    if (this.fxLines && this.fxLines.groupId === groupId && (kind === 'combat' || kind === 'roll')) {
      this.fxLines.lines.push(kind === 'roll' && extra.roll?.success !== undefined ? `${text} ── ${extra.roll.success ? '成功' : '失敗'}` : text);
    }
    this.deps.db.addLog(this.save.id, entry);
  }

  private group(id: string): Group | undefined {
    return this.save.groups.find((g) => g.id === id);
  }
  private groupOf(pc: PcState): Group {
    return this.group(pc.groupId) ?? this.save.groups[0]!;
  }

  /** この人の PC（1 つのセーブに 1 人 1 体） */
  pcOfOwner(ownerId: string): PcState | undefined {
    const mine = Object.values(this.save.pcs).filter((p) => p.sheet.ownerId === ownerId && !p.companion);
    return mine.find((p) => !p.dead) ?? mine[0];
  }

  // ===== 出入り =====

  /** 持ち主がいるかどうか。いない PC は留守番になる */
  setPresent(ownerId: string, present: boolean): void {
    let any = false;
    for (const p of Object.values(this.save.pcs)) {
      if (p.sheet.ownerId !== ownerId || p.companion || p.dead || p.absent === !present) continue;
      p.absent = !present;
      any = true;
      const g = this.groupOf(p);
      this.log(g.id, 'system', present ? `${p.sheet.name}が一行に戻った。` : `${p.sheet.name}は留守番になった（持ち主が席を外している）。`, { charId: p.sheet.id });
      if (!present) {
        delete g.turn.declarations[p.sheet.id];
        this.afterDeclare(g);
        if (g.combat && currentId(g.combat) === pcId(p.sheet.id)) this.runCombat(g);
      }
    }
    if (any) this.changed();
  }

  /** とちゅうから PC が加わる（場面の切れ目で。戦闘中でない、いちばん人数の多い組へ） */
  addPc(sheet: Sheet): string | null {
    if (this.save.ended) return 'この冒険は終わっています';
    if (this.save.pcs[sheet.id]) return null;
    const g = [...this.save.groups].sort((a, b) => membersOf(this.save, b).length - membersOf(this.save, a).length)[0]!;
    if (g.combat) return '戦闘が終わるまで待ってください';
    const working: Sheet = { ...copy(sheet), status: 'away', saveId: this.save.id };
    this.save.pcs[sheet.id] = newPc(working, g.id);
    working.meal = null;
    this.save.committed[sheet.id] = copy(working);
    this.deps.db.saveCharacter(copy(working));
    this.log(g.id, 'system', `${sheet.name}（${CLASSES[sheet.cls].name}）が一行に加わった。`, { charId: sheet.id });
    this.changed();
    return null;
  }

  /** 冒険をおりる: 章の報酬を配った時点のシートに戻して、踊る大鍋亭へ帰す */
  removePc(charId: string): Sheet | null {
    const p = this.save.pcs[charId];
    if (!p || p.companion) return null;
    const g = this.groupOf(p);
    const back: Sheet = { ...(this.save.committed[charId] ?? p.sheet), status: p.dead ? 'dead' : 'home', saveId: null };
    delete this.save.pcs[charId];
    delete this.save.committed[charId];
    delete g.turn.declarations[charId];
    if (g.combat) {
      g.combat.order = g.combat.order.filter((id) => id !== pcId(charId));
      g.combat.turnIdx = Math.min(g.combat.turnIdx, g.combat.order.length - 1);
    }
    this.log(g.id, 'system', `${p.sheet.name}は冒険をおり、踊る大鍋亭へ帰った。`);
    // だれもいなくなった組は片づける
    if (membersOf(this.save, g).filter((x) => !x.companion).length === 0 && this.save.groups.length > 1) {
      const dest = this.save.groups.find((x) => x.id !== g.id)!;
      for (const c of membersOf(this.save, g)) c.groupId = dest.id;
      this.save.groups = this.save.groups.filter((x) => x.id !== g.id);
    }
    if (Object.values(this.save.pcs).every((x) => x.companion) && this.save.status === 'active') this.save.status = 'frozen';
    this.afterDeclare(g);
    this.changed();
    return back;
  }

  // ===== 受信 =====

  /** 画面からの操作。できなければ理由の文を返す */
  handle(ownerId: string, msg: ClientMessage): string | null {
    const pc = this.pcOfOwner(ownerId);
    if (!pc) return 'この冒険に、あなたの冒険者はいません';
    if (this.save.ended) return 'この冒険は終わりました';
    const g = this.groupOf(pc);
    const charId = pc.sheet.id;
    const canAct = () => (pc.dead ? 'あなたの冒険者は息絶えています' : pc.serious ? '重傷で動けません（次の大休憩まで）' : pc.hp <= 0 ? '気絶していて動けません' : null);
    let err: string | null = null;
    switch (msg.t) {
      case 'say': {
        const text = clean(msg.text);
        if (!text) return null;
        if (pc.dead) return '死者は語れません';
        this.log(g.id, 'say', text, { name: pc.sheet.name, charId });
        break;
      }
      case 'declare': {
        err = canAct() ?? (g.combat ? '戦闘中は、行動のボタンか自由行動を使ってください' : null);
        if (err) return err;
        const intent = msg.intent && msg.intent !== 'free' && INTENTS[msg.intent] ? msg.intent : undefined;
        // 指針だけえらんで文を書かなかったら、その指針の決まり文句で宣言する
        const text = clean(msg.text) || (intent ? INTENTS[intent]!.fallback : '');
        if (!text) return '宣言を書いてください';
        if (g.turn.phase !== 'free') {
          // GM が裁いている・語っているあいだは「次の手」として預かる。手番が空いたら宣言になる
          (g.queued ??= {})[charId] = { text, intent, sceneId: g.sceneId };
          break;
        }
        g.turn.declarations[charId] = { text, passed: false, intent };
        g.turn.gmError = null;
        this.afterDeclare(g);
        break;
      }
      case 'pass':
        err = canAct() ?? (g.combat || g.turn.phase !== 'free' ? 'いまはできません' : null);
        if (err) return err;
        g.turn.declarations[charId] = { text: null, passed: true };
        this.afterDeclare(g);
        break;
      case 'undeclare':
        // 宣言・見送りを取り消す。GM が裁きはじめたあとは戻せない
        if (g.queued?.[charId]) {
          delete g.queued[charId];
          break;
        }
        if (g.combat || g.turn.phase !== 'free') return 'もう取り消せません';
        if (!g.turn.declarations[charId]) return null;
        delete g.turn.declarations[charId];
        if (!Object.values(g.turn.declarations).some((d) => d.text)) this.clearDeclareTimer(g);
        break;
      case 'go':
        if (g.combat || g.turn.phase !== 'free') return 'いまはできません';
        if (!Object.values(g.turn.declarations).some((d) => d.text)) return 'まだだれも宣言していません';
        this.resolveTurn(g);
        break;
      case 'roll': {
        const r = g.turn.rolls.find((x) => x.id === msg.rollId);
        if (!r || r.charId !== charId || r.done) return null;
        this.doRoll(g, r);
        break;
      }
      case 'retry_gm':
        if (!g.turn.retry || g.turn.phase !== 'free') return null;
        this.retryGm(g);
        break;
      case 'split':
        err = canAct() ?? this.split(pc, g);
        break;
      case 'merge_request':
        err = canAct() ?? this.mergeRequest(pc, g, String(msg.groupId));
        break;
      case 'merge_accept':
        err = canAct() ?? this.mergeAccept(pc, g, String(msg.groupId));
        break;
      case 'combat':
        err = canAct() ?? this.combatAction(pc, g, msg.action);
        break;
      case 'use_item':
        if (g.combat) return '戦闘中は、行動から品物を使ってください';
        err = canAct() ?? useItem(this.env, g, pc, Number(msg.index), msg.target);
        break;
      case 'cast': {
        if (g.combat) return '戦闘中は、行動から呪文を使ってください';
        const spell = SPELLS[String(msg.spellId)];
        err = canAct() ?? (spell ? castSpell(this.env, g, pc, spell, msg.target) : 'その呪文は覚えていません');
        break;
      }
      case 'give':
        err = canAct() ?? this.give(pc, g, Number(msg.index), String(msg.to));
        break;
      case 'equip':
        if (g.combat) return '戦闘中は装備を替えられません';
        err = applyEquip(pc.sheet, msg.op);
        if (!err) pc.hp = Math.min(pc.hp, derive(pc.sheet, pc.buff).maxHp);
        break;
      case 'levelup': {
        const before = derive(pc.sheet, pc.buff);
        err = applyLevelUp(pc.sheet, msg.choice);
        if (!err) {
          const after = derive(pc.sheet, pc.buff);
          pc.hp += Math.max(0, after.maxHp - before.maxHp);
          pc.mp += Math.max(0, after.maxMp - before.maxMp);
        }
        break;
      }
      case 'rest':
        err = canAct() ?? (msg.kind === 'long' ? this.longRest(g) : this.shortRest(g));
        break;
      case 'cook':
        err = canAct() ?? this.cook(pc, g, String(msg.a), String(msg.b));
        break;
      default:
        return null;
    }
    if (err) return err;
    this.changed();
    return null;
  }

  // ===== 宣言 → 判定 → 語り =====

  private declarers(g: Group): PcState[] {
    return activeOf(this.save, g).filter((p) => p.hp > 0);
  }

  private afterDeclare(g: Group): void {
    if (g.combat || g.turn.phase !== 'free') return;
    const t = this.timer(g);
    const decl = g.turn.declarations;
    const any = Object.values(decl).some((d) => d.text);
    const who = this.declarers(g);
    if (who.length > 0 && who.every((p) => decl[p.sheet.id])) {
      this.resolveTurn(g);
      return;
    }
    if (any && !t.declare) {
      g.turn.firstAt = Date.now();
      t.declareAt = Date.now() + this.delays.declareMs;
      t.declare = setTimeout(() => {
        t.declare = undefined;
        if (!this.stopped && g.turn.phase === 'free' && !g.combat) {
          this.resolveTurn(g);
          this.changed();
        }
      }, this.delays.declareMs);
    }
  }

  private clearDeclareTimer(g: Group): void {
    const t = this.timer(g);
    clearTimeout(t.declare);
    t.declare = undefined;
    t.declareAt = undefined;
    g.turn.firstAt = null;
  }

  /** GM に渡す、この組から見た状況 */
  private buildCtx(g: Group): { ctx: GmContext; index: string[] } {
    const save = this.save;
    const s = sceneOf(save, g);
    const idx = sceneIndex(save, g);
    const next = save.scenario.scenes[idx + 1];
    const members = membersOf(save, g);
    const index = members.map((p) => p.sheet.id);
    const ids = new Set(index);
    // この組の全員が読めるログだけを渡す（別行動中にほかの組で起きたことは入れない）
    const shared = members.filter((p) => !p.companion).map((p) => new Set(p.channels));
    const visible = (e: LogEntry) => e.groupId === g.id || (shared.length > 0 && shared.every((c) => c.has(e.groupId)));
    const recent: string[] = [];
    let budget = 1800;
    for (let i = this.logs.length - 1; i >= 0 && recent.length < 16 && budget > 0; i--) {
      const e = this.logs[i]!;
      if (!visible(e) || e.kind === 'scene') continue;
      let line: string;
      if (e.kind === 'gm') line = `GM: ${e.text}`;
      else if (e.kind === 'say') line = `${e.name}「${e.text}」`;
      else if (e.kind === 'declare') line = `${e.name}（宣言）: ${e.text}`;
      else if (e.kind === 'roll') line = `${e.text}（${e.roll?.label ?? ''} → ${e.roll?.crit ? '大成功' : e.roll?.fumble ? '大失敗' : e.roll?.success ? '成功' : '失敗'}）`;
      else line = e.text;
      line = line.length > 260 ? `${line.slice(0, 260)}…` : line;
      budget -= line.length;
      recent.unshift(line);
    }
    const ctx: GmContext = {
      scenario: { title: save.scenario.card.title, truth: save.scenario.truth, npcs: save.scenario.npcs, success: save.scenario.success, failure: save.scenario.failure },
      danger: save.danger,
      scene: s,
      sceneNo: idx + 1,
      sceneTotal: save.scenario.scenes.length,
      next: next ? { title: next.title, place: next.place } : null,
      scenes: save.scenario.scenes.slice(idx, idx + 4).map((x) => ({ id: x.id, title: x.title, place: x.place })),
      summary: g.summary,
      pcs: members.map((p, i) => {
        const d = derive(p.sheet, p.buff);
        const notes = [
          ...(p.absent ? ['留守番（行動せず、狙われない）'] : []),
          ...(p.companion ? [`おとも（CPU。${COMPANION_KINDS[p.companion].voice}。物語を動かさず、謎も解かない）`] : []),
          ...(p.serious ? ['重傷'] : []),
          ...p.conds.map((c) => CONDITIONS[c.id].name),
        ];
        return {
          i: i + 1, name: p.sheet.name, cls: CLASSES[p.sheet.cls].name, level: p.sheet.level, hp: p.hp, maxHp: d.maxHp, note: notes.join('・'),
          skills: p.sheet.skills.map((k) => SKILLS[k].name),
          spells: p.sheet.spells.map((k) => SPELLS[k]?.name ?? k),
          items: p.sheet.items.map((it) => itemName(it)),
        };
      }),
      clues: save.clues.filter((c) => c.known.some((k) => ids.has(k))).map((c) => c.text),
      npcNotes: save.npcs.filter((n) => n.known.some((k) => ids.has(k))).map((n) => ({ name: n.name, note: n.note })),
      recent,
      unnamed: this.unnamed(new Set(members.flatMap((p) => p.channels)), ids),
      othersElsewhere: save.groups.length > 1,
      canCamp: g.camp,
    };
    return { ctx, index };
  }

  private resolveTurn(g: Group): void {
    this.clearDeclareTimer(g);
    const entries = Object.entries(g.turn.declarations).filter(([id, d]) => d.text && this.save.pcs[id]);
    if (entries.length === 0) {
      g.turn = newTurn();
      return;
    }
    for (const [id, d] of entries) this.log(g.id, 'declare', `${d.intent ? `〔${INTENTS[d.intent]!.name}〕` : ''}${d.text!}`, { name: this.save.pcs[id]!.sheet.name, charId: id });
    // 宣言しなかった人のぶんは消し、裁く宣言だけ残す
    g.turn.declarations = Object.fromEntries(entries);
    g.turn.gmError = null;
    this.judge(g);
  }

  private judge(g: Group): void {
    g.turn.phase = 'judging';
    g.turn.retry = null;
    const { ctx, index } = this.buildCtx(g);
    const decls: Declaration[] = Object.entries(g.turn.declarations).map(([id, d]) => ({ pc: index.indexOf(id) + 1, text: d.text ?? '', intent: d.intent }));
    this.askGm(
      g,
      () => this.deps.gm.judge(ctx, decls),
      (out) => {
        const rulings: Ruling[] = [];
        for (const d of decls) {
          const charId = index[d.pc - 1]!;
          const raw = out.rulings.find((r) => r.pc === d.pc);
          const key = raw && ((SKILL_IDS as readonly string[]).includes(raw.skill) || (ABILITIES as readonly string[]).includes(raw.skill)) ? raw.skill : '';
          let kind: Ruling['kind'] = raw?.kind ?? 'none';
          if (kind === 'check' && !key) kind = 'none';
          const helpCharId = kind === 'help' ? index[(raw?.help_pc ?? 0) - 1] ?? null : null;
          if (kind === 'help' && (!helpCharId || helpCharId === charId)) kind = 'none';
          rulings.push({
            charId, kind,
            skill: (SKILL_IDS as readonly string[]).includes(key) ? (key as SkillId) : null,
            ability: (SKILL_IDS as readonly string[]).includes(key) ? SKILLS[key as SkillId].ability : ((key || 'str') as Ability),
            tier: tierOf(raw?.tier ?? 2).tier,
            edge: raw?.edge ?? 'none',
            helpCharId,
            reason: clean(raw?.reason ?? '', 60),
          });
        }
        g.turn.rulings = rulings;
        g.turn.rolls = [];
        for (const r of rulings) {
          const pc = this.save.pcs[r.charId];
          if (!pc) continue;
          if (r.kind === 'impossible') this.log(g.id, 'system', `GM: ${pc.sheet.name}の宣言は通らない ── ${r.reason || '筋が通らない'}`, { charId: r.charId });
          if (r.kind !== 'check') continue;
          const s = skillMod(pc, r.skill ?? r.ability);
          const tier = tierOf(r.tier);
          // 手伝う人がその技能に習熟していれば、有利になる
          const helped = rulings.some((h) => h.kind === 'help' && h.helpCharId === r.charId && (!r.skill || this.save.pcs[h.charId]?.sheet.skills.includes(r.skill)));
          const edge = combineEdge(s.edge, r.edge, helped && 'adv');
          g.turn.rolls.push({
            id: newId(), charId: r.charId, name: pc.sheet.name, label: `${s.name} ${tier.name}（難易度 ${tier.dc}）`,
            skill: r.skill, ability: r.ability, dc: tier.dc, tierName: tier.name, edge, mod: s.mod, reason: r.reason, done: false, result: null,
          });
        }
        if (g.turn.rolls.length === 0) return this.narrate(g);
        g.turn.phase = 'rolling';
        const t = this.timer(g);
        clearTimeout(t.roll);
        t.roll = setTimeout(() => {
          if (this.stopped || g.turn.phase !== 'rolling') return;
          for (const r of g.turn.rolls) if (!r.done) this.doRoll(g, r, true);
          this.changed();
        }, this.delays.rollMs);
        // 留守番になった人のぶんは、待たずにふる
        for (const r of g.turn.rolls) if (this.save.pcs[r.charId]?.absent) this.doRoll(g, r, true);
      },
      () => {
        // 裁けなかったら、宣言を残したまま待つ（やりなおせる）
        g.turn.phase = 'free';
        g.turn.retry = 'judge';
        g.turn.gmError = 'GM が宣言を裁けませんでした。「もう一度」で裁きなおします。';
      },
    );
  }

  private doRoll(g: Group, r: RollState, auto = false): void {
    const pc = this.save.pcs[r.charId];
    if (!pc || r.done) return;
    const roll = pcCheck(this.env, pc, r.mod, r.edge);
    const success = roll.crit || (!roll.fumble && roll.total >= r.dc);
    r.done = true;
    r.result = { total: roll.total, die: roll.die, success, crit: roll.crit, fumble: roll.fumble };
    this.log(g.id, 'roll', `${pc.sheet.name}の判定${r.reason ? ` ── ${r.reason}` : ''}${auto ? '（自動）' : ''}`, { name: pc.sheet.name, charId: pc.sheet.id, roll: rollInfo(r.label, roll, r.dc, success) });
    if (g.turn.phase === 'rolling' && g.turn.rolls.every((x) => x.done)) {
      clearTimeout(this.timer(g).roll);
      this.narrate(g);
    }
  }

  private narrate(g: Group): void {
    g.turn.phase = 'narrating';
    g.turn.retry = null;
    const { ctx, index } = this.buildCtx(g);
    const decls: Declaration[] = Object.entries(g.turn.declarations).map(([id, d]) => ({ pc: index.indexOf(id) + 1, text: d.text ?? '', intent: d.intent }));
    const outcomes: CheckOutcome[] = g.turn.rolls
      .filter((r) => r.result)
      .map((r) => ({ pc: index.indexOf(r.charId) + 1, label: r.label, success: r.result!.success, crit: r.result!.crit, fumble: r.result!.fumble }));
    const notes = g.turn.rulings
      .filter((r) => r.kind === 'impossible' || r.kind === 'help')
      .map((r) => `${this.save.pcs[r.charId]?.sheet.name ?? '?'}の宣言は${r.kind === 'impossible' ? `通らなかった（${r.reason}）` : `${this.save.pcs[r.helpCharId ?? '']?.sheet.name ?? '仲間'}の手伝い`}`);
    this.askGm(
      g,
      () => this.deps.gm.narrate(ctx, { mode: 'turn', decls, outcomes, notes }),
      (out) => {
        g.turn = newTurn();
        this.applyNarration(g, out, index);
      },
      () => {
        // 語れなかったら、判定の結果だけを定型の文で出して先へ進める
        const lines = g.turn.rolls.filter((r) => r.result).map((r) => `${r.name}は${r.label.replace(/（.*$/, '')}に${r.result!.crit ? '大成功' : r.result!.fumble ? '大失敗' : r.result!.success ? '成功' : '失敗'}した。`);
        this.log(g.id, 'system', `（GM は言葉に詰まっている）${lines.join(' ') || '宣言は聞き届けられた。'} 成り行きは卓で決めて、続けてほしい。`);
        const keep = { rulings: g.turn.rulings, rolls: g.turn.rolls, declarations: g.turn.declarations };
        g.turn = { ...newTurn(), ...keep, retry: 'narrate', gmError: 'GM が語れませんでした。「もう一度」で語りなおせます。そのまま次の宣言をしても構いません。' };
      },
    );
  }

  /** 宣言なしで GM に語らせる（場面の始まり・戦闘の結果） */
  private runGm(g: Group, mode: 'opening' | 'event', event?: string): void {
    g.turn.phase = 'narrating';
    g.turn.event = event ?? null;
    g.turn.retry = null;
    const { ctx, index } = this.buildCtx(g);
    this.askGm(
      g,
      () => this.deps.gm.narrate(ctx, { mode, decls: [], outcomes: [], notes: [], event }),
      (out) => {
        g.turn = newTurn();
        this.applyNarration(g, out, index, mode === 'opening');
      },
      () => {
        const s = sceneOf(this.save, g);
        if (mode === 'opening') this.log(g.id, 'gm', s.opening);
        g.turn = { ...newTurn(), event: event ?? null, retry: mode === 'opening' ? null : 'aftermath', gmError: mode === 'opening' ? null : 'GM が語れませんでした。「もう一度」で語りなおせます。そのまま次の宣言をしても構いません。' };
      },
    );
  }

  private retryGm(g: Group): void {
    const how = g.turn.retry;
    g.turn.gmError = null;
    if (how === 'judge') this.judge(g);
    else if (how === 'narrate') this.narrate(g);
    else if (how === 'aftermath') this.runGm(g, 'event', g.turn.event ?? undefined);
  }

  /** GM に頼む。返事が来たら反映し、だめなら fallback。どちらでも画面を更新する */
  private askGm<T>(g: Group, call: () => Promise<T>, onOk: (out: T) => void, onFail: () => void): void {
    this.busy++;
    this.deps.onChange();
    call().then(
      (out) => {
        this.busy--;
        if (this.stopped || !this.group(g.id)) return;
        try {
          onOk(out);
        } catch {
          onFail();
        }
        this.changed();
      },
      () => {
        this.busy--;
        if (this.stopped || !this.group(g.id)) return;
        onFail();
        this.changed();
      },
    );
  }

  // ===== GM の申し出を反映する =====

  private applyNarration(g: Group, out: NarrateOut, index: string[], opening = false): void {
    this.log(g.id, 'gm', out.narration);
    const pcAt = (i: number): PcState | undefined => this.save.pcs[index[i - 1] ?? ''];
    // おとものひとこと。短いものだけ、語り 3 回に 1 度まで（でしゃばらせない）
    g.quiet = (g.quiet ?? 1) + 1;
    const who = out.aside ? pcAt(out.aside.pc) : undefined;
    if (out.aside && who?.companion && who.groupId === g.id && !who.dead && g.quiet >= 3 && out.aside.line.length >= 2 && out.aside.line.length <= 40) {
      this.log(g.id, 'say', out.aside.line, { name: who.sheet.name, charId: who.sheet.id });
      g.quiet = 0;
    }
    const ops = out.ops.slice(0, 8);
    const last = sceneIndex(this.save, g) >= this.save.scenario.scenes.length - 1;
    let combat: RawOp | null = null;
    // GM が「一行はいまここにいる」とした場面が先の場面なら、そこへ移る（戻ることはない）
    const here = sceneIndex(this.save, g);
    const to = this.save.scenario.scenes.findIndex((x) => x.id === out.sceneNow);
    let move = to > here ? to : null;
    let ending: 'success' | 'failure' | null = null;
    const talksOfGold = /金貨|銀貨|報酬|財布|宝|謝礼|礼金|手間賃|褒美/.test(out.narration);
    // 語りが「払う・渡す」だけで「受けとる・見つける」がなければ、金貨を得る申し出は取りちがえなので通さない
    const paysOnly = /払|渡し|渡す|差し出|握らせ|賄賂|袖の下|投げ/.test(out.narration) && !/受け取|受けと|もら|貰|見つけ|拾|手に入|報酬|謝礼|礼金|褒美|手間賃|返/.test(out.narration);
    for (const op of ops) {
      if (op.op === 'combat') combat ??= op;
      else if (op.op === 'gold' && (!talksOfGold || (paysOnly && op.amount >= 0))) continue;
      // 金貨を「得る」申し出に負の数が来たら、払ったものとして扱う
      else if (op.op === 'gold' && op.amount < 0) this.applyOp(g, { ...op, op: 'pay', amount: -op.amount }, pcAt(op.pc));
      else if (op.op === 'ending_success') {
        if (last) ending = 'success';
        else move ??= here + 1;
      } else if (op.op === 'ending_failure') {
        if (last) ending = 'failure';
      } else this.applyOp(g, op, pcAt(op.pc), out.narration);
    }
    // 場面の始まりの語りでは、場面を飛ばしたり戦いを始めたりさせない
    if (opening) return;
    if (combat) {
      const s = sceneOf(this.save, g);
      const kinds = combat.monsters.filter((m) => MONSTERS[m]);
      // 呼び名は短い名前だけ受けつける（文が入っていたら図鑑の名前を使う）
      const alias = clean(combat.text, 40);
      if (startCombat(this.env, g, kinds.length ? kinds : s.enemies, alias.length <= 10 && !/[、。！？!?\s]/.test(alias) ? alias : '', s.boss)) this.runCombat(g);
      return;
    }
    if (ending) return this.endGame(ending, g);
    if (move !== null) this.moveScene(g, move);
  }

  private applyOp(g: Group, op: RawOp, pc: PcState | undefined, narration = ''): void {
    const members = membersOf(this.save, g);
    const real = members.filter((p) => !p.companion && !p.absent);
    const target = pc && pc.groupId === g.id && !pc.absent ? pc : undefined;
    switch (op.op) {
      case 'damage':
        if (target && target.hp > 1) {
          const dealt = trapDamage(this.env, g, target, op.size);
          if (dealt > 0) this.log(g.id, 'system', `${target.sheet.name}は ${dealt} のダメージを受けた。`, { charId: target.sheet.id });
        }
        break;
      case 'condition':
      case 'uncondition': {
        const id = op.condition as ConditionId;
        if (!target || !CONDITIONS[id] || ['unconscious', 'defending', 'hidden', 'warded', 'asleep', 'charmed'].includes(id)) break;
        if (op.op === 'condition') {
          // 戦いの外では番が回らず、転倒や拘束が解けないまま残る。残してよいのは毒だけ
          if (!g.combat && !lastingCond(id)) break;
          addCond(target.conds, id);
          this.log(g.id, 'system', `${target.sheet.name}は${CONDITIONS[id].name}になった。`, { charId: target.sheet.id });
        } else if (removeCond(target.conds, id)) {
          this.log(g.id, 'system', `${target.sheet.name}の${CONDITIONS[id].name}が解けた。`, { charId: target.sheet.id });
        }
        break;
      }
      case 'give_item': {
        const to = target ?? real[0];
        if (!to) break;
        let def = ITEMS[op.item];
        // 語りに出てこない品は渡さない。GM が、カタログにない物（剣・鎧・麦など）を手近な id で代用することがあるので
        if (def && narration && !itemWords(def.id, def.name).some((w) => narration.includes(w))) {
          if (!clean(op.text, 20)) break;
          def = undefined;
        }
        // 数字の効果がある品は、消耗品・道具・食べ物だけ GM から渡せる（武器や魔法の品は報酬で）
        if (def && ['consumable', 'tool', 'food', 'ingredient'].includes(def.kind)) {
          // 同じ場面で渡せる数にはかぎりがある（探しつづけて品を増やしつづけられないように）
          if ((g.gifts ?? 0) >= SCENE_GIFTS) break;
          g.gifts = (g.gifts ?? 0) + 1;
          const taker = [to, ...real].find((p) => addItem(p.sheet.items, def.id, 1));
          if (taker) this.log(g.id, 'reward', `${taker.sheet.name}は${def.name}を手に入れた。`, { charId: taker.sheet.id });
        } else {
          const name = clean(op.text || def?.name || '', 20);
          if (!name || to.sheet.items.some((s) => s.name === name)) break;
          const taker = [to, ...real].find((p) => addItem(p.sheet.items, STORY_ITEM, 1, name));
          if (taker) this.log(g.id, 'reward', `${taker.sheet.name}は「${name}」を手に入れた。`, { charId: taker.sheet.id });
        }
        break;
      }
      case 'take_item': {
        const name = clean(op.text, 20);
        if (!name) break;
        for (const p of target ? [target] : real) {
          const i = p.sheet.items.findIndex((s) => itemName(s) === name || (s.name ?? '').includes(name));
          if (i < 0) continue;
          const s = p.sheet.items[i]!;
          s.qty--;
          if (s.qty <= 0) p.sheet.items.splice(i, 1);
          this.log(g.id, 'system', `${p.sheet.name}は${itemName(s)}を手放した。`, { charId: p.sheet.id });
          break;
        }
        break;
      }
      case 'gold': {
        const amount = Math.min(g.goldLeft, Math.max(0, Math.round(op.amount)));
        if (amount <= 0 || real.length === 0) break;
        const each = Math.max(1, Math.floor(amount / real.length));
        g.goldLeft -= each * real.length;
        for (const p of real) p.sheet.gold += each;
        this.log(g.id, 'reward', `一行は金貨を手に入れた（1 人 ${each} 枚）。`);
        break;
      }
      case 'pay': {
        // 払うのは、指された 1 人だけ。手持ちより多くは払えない
        if (!target || target.companion) break;
        const amount = Math.min(target.sheet.gold, Math.max(0, Math.round(op.amount)));
        if (amount <= 0) break;
        target.sheet.gold -= amount;
        this.log(g.id, 'system', `${target.sheet.name}は金貨 ${amount} 枚を払った。`, { charId: target.sheet.id });
        break;
      }
      case 'clue': {
        const text = clean(op.text, 120);
        if (!text || this.save.clues.some((c) => c.text === text)) break;
        this.save.clues.push({ text, known: members.map((p) => p.sheet.id) });
        this.log(g.id, 'system', `手がかり: ${text}`);
        break;
      }
      case 'npc': {
        const m = /^(.{1,20}?)\s*[:：]\s*(.+)$/.exec(clean(op.text, 120));
        if (!m) break;
        const known = members.map((p) => p.sheet.id);
        const cur = this.save.npcs.find((n) => n.name === m[1] && n.known.some((k) => known.includes(k)));
        if (cur) cur.note = m[2]!;
        else this.save.npcs.push({ name: m[1]!, note: m[2]!, known });
        break;
      }
      case 'camp':
        if (!g.camp) {
          g.camp = true;
          this.log(g.id, 'system', 'ここなら野営ができそうだ（大休憩ができる）。');
        }
        break;
      case 'advantage':
      case 'disadvantage':
        if (target) target.edge = op.op === 'advantage' ? 'adv' : 'dis';
        break;
      default:
        break;
    }
  }

  // ===== 場面と章 =====

  private moveScene(g: Group, to?: number): void {
    const save = this.save;
    const idx = to ?? sceneIndex(save, g) + 1;
    const next = save.scenario.scenes[idx];
    if (!next) return this.endGame('success', g);
    // 章をまたいだぶんだけ、報酬を配る（いちばん先へ進んだ組に合わせる）
    while (next.chapter > save.chapter) {
      this.payChapter();
      save.chapter++;
    }
    g.sceneId = next.id;
    g.shortRestUsed = false;
    g.canCook = false;
    g.camp = false;
    g.goldLeft = sceneGold(membersOf(save, g));
    g.gifts = 0;
    this.summarize(g);
    this.log(g.id, 'scene', `第 ${idx + 1} 場 ── ${next.title}（${next.place}）`);
    this.runGm(g, 'opening');
  }

  /** これまでのあらすじを更新する（急がない仕事。失敗しても物語は止めない） */
  summarize(g: Group): Promise<void> {
    const lines = this.logs
      .filter((e) => e.groupId === g.id && e.id > g.summarizedTo && (e.kind === 'gm' || e.kind === 'declare' || e.kind === 'say' || e.kind === 'reward'))
      .map((e) => (e.kind === 'gm' ? `GM: ${e.text}` : e.name ? `${e.name}: ${e.text}` : e.text))
      .map((l) => (l.length > 240 ? `${l.slice(0, 240)}…` : l))
      .slice(-24);
    if (lines.length < 2) return Promise.resolve();
    const upTo = this.logs[this.logs.length - 1]?.id ?? 0;
    this.busy++;
    return this.deps.gm.summarize(this.save.title, g.summary, lines).then(
      (summary) => {
        this.busy--;
        if (!summary || !this.group(g.id)) return;
        g.summary = summary.slice(0, 600);
        g.summarizedTo = upTo;
        if (!this.stopped) this.changed();
        else this.persist();
      },
      () => {
        this.busy--;
      },
    );
  }

  /** 章の報酬を配り、ここまでのシートを台帳に写す */
  private payChapter(): RewardView[] {
    const save = this.save;
    const L = LENGTHS[save.scenario.card.length];
    const chapters = Math.max(1, ...save.scenario.scenes.map((s) => s.chapter));
    const xp = Math.max(1, Math.round((L.xp * dangerOf(save.danger).xp) / chapters));
    const rewards: RewardView[] = [];
    for (const p of Object.values(save.pcs)) {
      if (p.companion || p.dead) continue;
      let gold = Math.round((L.gold / chapters) * (1 + 0.5 * (p.sheet.level - 1)));
      if (save.hurtThisChapter.includes(p.sheet.id)) gold = Math.floor(gold / 2);
      const before = derive(p.sheet, p.buff);
      const levelUps = gainXp(p.sheet, xp);
      p.sheet.gold += gold;
      if (levelUps > 0) {
        const after = derive(p.sheet, p.buff);
        p.hp += after.maxHp - before.maxHp;
        p.mp += after.maxMp - before.maxMp;
      }
      rewards.push({ charId: p.sheet.id, name: p.sheet.name, xp, gold, items: [], levelUps });
      save.committed[p.sheet.id] = copy(p.sheet);
      this.deps.db.saveCharacter(copy(p.sheet));
    }
    save.hurtThisChapter = [];
    this.log('all', 'reward', `第 ${save.chapter} 章を終えた ── 冒険点 ${xp}、金貨は各自の取り分${rewards.some((r) => r.levelUps > 0) ? `。${rewards.filter((r) => r.levelUps > 0).map((r) => `${r.name}はレベルが上がった`).join('、')}` : ''}`);
    return rewards;
  }

  private endGame(result: 'success' | 'failure', by: Group): void {
    const save = this.save;
    if (save.ended) return;
    for (const g of save.groups) {
      const t = this.timer(g);
      clearTimeout(t.declare);
      clearTimeout(t.roll);
      clearTimeout(t.turn);
      clearTimeout(t.step);
      g.combat = null;
      g.turn = newTurn();
    }
    const rewards = result === 'success' ? this.payChapter() : [];
    const length = save.scenario.card.length;
    for (const p of Object.values(save.pcs)) {
      if (p.companion) continue;
      const r = rewards.find((x) => x.charId === p.sheet.id);
      if (result === 'success' && !p.dead && r) {
        const give = (id: string) => {
          if (addItem(p.sheet.items, id, 1)) r.items.push(ITEMS[id]!.name);
          else {
            p.sheet.gold += 100;
            r.gold += 100;
          }
        };
        if (length === 'short') give('great_potion');
        else {
          const owned = new Set([...p.sheet.items.map((s) => s.itemId), ...p.sheet.equip.acc, p.sheet.equip.weapon]);
          const first = MAGIC_BY_CLASS[p.sheet.cls]!;
          const pool = [first, ...MAGIC_POOL.filter((m) => m !== first).sort(() => this.rng() - 0.5)].filter((m) => !owned.has(m));
          for (const m of pool.slice(0, length === 'long' ? 2 : 1)) give(m);
        }
        if (!p.sheet.titles.includes(save.title)) p.sheet.titles.push(save.title);
      }
      // 物語の品は、終わると手もとを離れる
      p.sheet.items = p.sheet.items.filter((s) => s.itemId !== STORY_ITEM);
      p.sheet.status = p.dead ? 'dead' : 'home';
      p.sheet.saveId = null;
      if (p.dead) p.sheet.epitaph ??= `「${save.title}」にて斃れる`;
      this.deps.db.saveCharacter(copy(p.sheet));
    }
    save.status = result === 'success' ? 'done' : 'failed';
    save.ended = { result, text: '', truth: save.scenario.truth, writing: true, rewards };
    this.log('all', 'scene', result === 'success' ? '── 冒険は成し遂げられた ──' : '── 冒険は潰えた ──');
    this.writeEpilogue(result, by);
  }

  /** この卓で起きたことを受けた顛末を GM に綴らせる。だめなら筋書きの結びの文を使う */
  private writeEpilogue(result: 'success' | 'failure', by: Group): void {
    const save = this.save;
    const planned = result === 'success' ? save.scenario.success : save.scenario.failure;
    const lines = this.logs
      .filter((e) => (e.groupId === by.id || e.groupId === 'all') && (e.kind === 'gm' || e.kind === 'declare' || e.kind === 'say'))
      .map((e) => (e.kind === 'gm' ? `GM: ${e.text}` : e.name ? `${e.name}: ${e.text}` : e.text))
      .map((l) => (l.length > 260 ? `${l.slice(0, 260)}…` : l))
      .slice(-18);
    const done = (text: string) => {
      this.busy--;
      if (!save.ended) return;
      save.ended.text = text.slice(0, 1200);
      save.ended.writing = false;
      this.log('all', 'gm', save.ended.text);
      if (this.stopped) this.persist();
      else this.changed();
    };
    this.busy++;
    this.deps.gm
      .epilogue({
        title: save.title,
        result,
        truth: save.scenario.truth,
        planned,
        summary: by.summary,
        pcs: Object.values(save.pcs).filter((p) => !p.companion).map((p) => `${p.sheet.name}（${CLASSES[p.sheet.cls].name}${p.dead ? '・死亡' : ''}）`),
        npcs: save.npcs.map((n) => `${n.name}: ${n.note}`).slice(0, 12),
        clues: save.clues.map((c) => c.text).slice(-12),
        lines,
      })
      .then((text) => done(text || planned), () => done(planned));
  }

  // ===== 戦闘 =====

  /**
   * 戦闘のひと区切り（だれかの 1 行動）を実行し、何が起きたかを控える。
   * 画面はこれを 1 つずつ見せる。次の区切りは、間をおいてから進める。
   */
  private beat<T>(g: Group, fn: () => T): T {
    const c = g.combat;
    if (!c) return fn();
    const hpOf = (id: string) => (id.startsWith('pc:') ? this.save.pcs[id.slice(3)]?.hp : c.enemies.find((e) => e.id === id)?.hp) ?? 0;
    const before = new Map(c.order.map((id) => [id, hpOf(id)]));
    const actor = currentId(c);
    const cap = { groupId: g.id, lines: [] as string[] };
    const outer = this.fxLines;
    this.fxLines = cap;
    try {
      return fn();
    } finally {
      this.fxLines = outer;
      const hits = c.order.map((id) => ({ id, delta: hpOf(id) - (before.get(id) ?? 0) })).filter((h) => h.delta !== 0);
      if (cap.lines.length || hits.length) {
        c.fx = { seq: (c.fx?.seq ?? 0) + 1, actor, hits, lines: cap.lines.slice(-4) };
        this.timer(g).beat = true;
      }
    }
  }

  /** いまの番の PC が、まだ自分で動けるか（動けるなら、間をおかずに入力を待つ） */
  private awaitsPlayer(g: Group): boolean {
    const c = g.combat;
    const id = c && currentId(c);
    if (!c || !id || !id.startsWith('pc:')) return false;
    const p = this.save.pcs[id.slice(3)];
    return !!p && p.hp > 0 && !p.companion && (c.left.main || c.left.freePending);
  }

  private runCombat(g: Group): void {
    const t = this.timer(g);
    clearTimeout(t.turn);
    clearTimeout(t.step);
    t.turnAt = undefined;
    const later = (fn: () => void, ms: number) => {
      t.step = setTimeout(() => {
        if (this.stopped) return;
        fn();
        this.changed();
      }, ms);
    };
    for (let guard = 0; guard < 200; guard++) {
      if (!g.combat) return;
      // 直前の行動を画面で見せきってから、次へ進む
      if (t.beat && this.delays.enemyMs > 0 && !g.combat.result && !this.awaitsPlayer(g)) {
        t.beat = false;
        return later(() => this.runCombat(g), this.delays.enemyMs);
      }
      t.beat = false;
      const r = this.beat(g, () => step(this.env, g));
      if (r.roundEvents && r.roundEvents.events.length) this.narrateRound(g, r.roundEvents.round, r.roundEvents.events);
      if (r.kind === 'ended') {
        const result = r.outcome ?? 'victory';
        if (this.delays.enemyMs <= 0) return this.afterCombat(g, result);
        // 決着を画面に見せてから、戦闘を片づける
        g.combat.result = result;
        return later(() => g.combat && this.afterCombat(g, result), Math.round(this.delays.enemyMs * 1.6));
      }
      if (r.kind === 'wait') {
        const id = currentId(g.combat)!;
        if (!g.combat.left.freePending) {
          t.turnAt = Date.now() + this.delays.turnMs;
          t.turn = setTimeout(() => {
            if (this.stopped || !g.combat || currentId(g.combat) !== id) return;
            this.beat(g, () => timeoutAction(this.env, g, id.slice(3)));
            this.runCombat(g);
            this.changed();
          }, this.delays.turnMs);
        }
        return;
      }
    }
  }

  private combatAction(pc: PcState, g: Group, action: Extract<ClientMessage, { t: 'combat' }>['action']): string | null {
    if (!g.combat) return '戦闘中ではありません';
    if (g.combat.result) return '決着がついています';
    if (!action || typeof action !== 'object') return null;
    if (action.a === 'free') {
      const text = clean(action.text);
      if (!text) return '何をするかを書いてください';
      const err = beginFree(this.env, g, pc.sheet.id);
      if (err) return err;
      clearTimeout(this.timer(g).turn);
      this.timer(g).turnAt = undefined;
      const { ctx, index } = this.buildCtx(g);
      const enemies = g.combat.enemies.filter((e) => e.hp > 0 && !e.fled).map((e) => this.masker(ctx.unnamed ?? [])(e.name));
      const fallback: FreeRuling = { kind: 'check', key: pc.sheet.abilities.str >= pc.sheet.abilities.dex ? 'str' : 'dex', dc: 12, tierName: '標準', edge: 'none', effect: 'damage_small', cond: null, reason: '' };
      const finish = (ruling: FreeRuling) => {
        this.beat(g, () => resolveFree(this.env, g, pc.sheet.id, text, ruling, action.target));
        this.runCombat(g);
      };
      this.askGm(
        g,
        () => this.deps.gm.judgeFree(ctx, index.indexOf(pc.sheet.id) + 1, text, enemies),
        (out) => {
          const isKey = (SKILL_IDS as readonly string[]).includes(out.skill) || (ABILITIES as readonly string[]).includes(out.skill);
          const tier = tierOf(out.effect === 'yield' ? Math.max(3, out.tier) : out.tier);
          const cond = ['prone', 'restrained', 'burning', 'blinded', 'frightened'].includes(out.condition) ? (out.condition as ConditionId) : null;
          finish({
            kind: out.kind, key: (isKey ? out.skill : fallback.key) as SkillId | Ability, dc: tier.dc, tierName: tier.name, edge: out.edge,
            effect: out.effect === 'condition' && !cond ? 'damage_small' : out.effect, cond, reason: clean(out.reason, 60),
          });
        },
        () => finish(fallback),
      );
      return null;
    }
    const err = this.beat(g, () => pcAction(this.env, g, pc.sheet.id, action));
    if (err) return err;
    this.runCombat(g);
    return null;
  }

  private narrateRound(g: Group, round: number, events: string[]): void {
    const c = g.combat;
    if (!c) return;
    const { ctx } = this.buildCtx(g);
    // 名をまだ知らない相手は、GM にも呼び名で渡す（ラウンドの語りで名前がこぼれないように）
    const mask = this.masker(ctx.unnamed ?? []);
    events = events.map(mask);
    const enemies = c.enemies.map((e) => `${mask(e.name)}（${e.yielded ? '降参' : e.fled ? '逃亡' : e.hp <= 0 ? '倒れた' : e.hp <= e.maxHp / 2 ? '深手' : '健在'}）`);
    this.busy++;
    this.deps.gm.narrateRound(ctx, round, events, enemies).then(
      (out) => {
        this.busy--;
        // 返事が来るまでに決着がついていたら、その後の語りと重なるので出さない
        if (this.stopped || !this.group(g.id) || this.save.ended || g.combat !== c) return;
        if (out.narration.trim()) this.log(g.id, 'gm', out.narration.trim());
        if (out.morale !== 'fight' && g.combat && enemyMoraleBreak(this.env, g, out.morale)) this.runCombat(g);
        this.changed();
      },
      () => {
        this.busy--;
      },
    );
  }

  private afterCombat(g: Group, result: 'victory' | 'defeat' | 'fled'): void {
    const spoils = finishCombat(this.env, g, result);
    this.buryTheDead();
    const alive = Object.values(this.save.pcs).filter((p) => !p.companion && !p.dead);
    if (alive.length === 0) return this.endGame('failure', g);
    const s = sceneOf(this.save, g);
    this.runGm(g, 'event', `${spoils.event}${result === 'victory' && s.boss ? 'これはこの場面の山場の戦いだった。' : ''}`);
  }

  /** 死んだ PC を台帳に書く（墓地に入る） */
  private buryTheDead(): void {
    for (const p of Object.values(this.save.pcs)) {
      if (!p.dead || p.companion || p.sheet.status === 'dead') continue;
      p.sheet.status = 'dead';
      p.sheet.epitaph = `「${this.save.title}」にて斃れる`;
      p.sheet.items = p.sheet.items.filter((s) => s.itemId !== STORY_ITEM);
      this.deps.db.saveCharacter({ ...copy(p.sheet), saveId: null });
      this.save.committed[p.sheet.id] = copy(p.sheet);
    }
  }

  // ===== 組 =====

  private split(pc: PcState, g: Group): string | null {
    if (g.combat) return '戦闘中は別行動を取れません';
    if (g.turn.phase !== 'free') return 'GM が裁いているところです。少し待ってください';
    if (membersOf(this.save, g).filter((p) => !p.companion).length < 2) return 'すでに 1 人で行動しています';
    if (this.save.groups.length >= GROUP_NAMES.length) return 'これ以上は組を分けられません';
    const id = `g${++this.save.groupSeq}`;
    const used = new Set(this.save.groups.map((x) => x.name));
    const name = GROUP_NAMES.find((n) => !used.has(n)) ?? `別働隊 ${this.save.groupSeq}`;
    const ng = newGroup(id, name, g.sceneId, 0);
    ng.summary = g.summary;
    ng.camp = g.camp;
    ng.shortRestUsed = g.shortRestUsed;
    this.save.groups.push(ng);
    delete g.turn.declarations[pc.sheet.id];
    if (g.queued) delete g.queued[pc.sheet.id];
    this.log(g.id, 'system', `${pc.sheet.name}は一行と別れ、別行動を取った。`, { charId: pc.sheet.id });
    // 残る側の組も、ここから新しい番号で記録する。
    // 別れた者は前の番号の記録（別れるまでの出来事）を読めるので、同じ番号のまま続けると、別れたあとの出来事まで見えてしまう
    const oldId = g.id;
    const keepId = `g${++this.save.groupSeq}`;
    const timers = this.timers.get(oldId);
    if (timers) {
      this.timers.delete(oldId);
      this.timers.set(keepId, timers);
    }
    g.id = keepId;
    for (const p of Object.values(this.save.pcs)) {
      if (p.groupId !== oldId || p === pc) continue;
      p.groupId = keepId;
      p.channels.push(keepId);
    }
    for (const x of this.save.groups) for (const r of x.mergeRequests) if (r.groupId === oldId) r.groupId = keepId;
    pc.groupId = id;
    pc.channels.push(id);
    this.log(id, 'system', `${pc.sheet.name}は別行動を始めた（${name}）。ここから先の出来事は、この組の者だけが知る。`, { charId: pc.sheet.id });
    this.afterDeclare(g);
    return null;
  }

  private mergeRequest(pc: PcState, g: Group, targetId: string): string | null {
    const target = this.group(targetId);
    if (!target || target.id === g.id) return 'その組はありません';
    if (target.mergeRequests.some((r) => r.groupId === g.id)) return 'すでに申しこんでいます';
    target.mergeRequests.push({ groupId: g.id, byName: pc.sheet.name });
    this.log(g.id, 'system', `${pc.sheet.name}は${target.name}に合流を申しこんだ。`);
    return null;
  }

  private mergeAccept(pc: PcState, g: Group, fromId: string): string | null {
    const from = this.group(fromId);
    if (!from || !g.mergeRequests.some((r) => r.groupId === fromId)) return 'その申しこみはありません';
    if (g.combat || from.combat) return '戦闘が終わるまで合流できません';
    if (g.turn.phase !== 'free' || from.turn.phase !== 'free') return 'GM が裁いているところです。少し待ってください';
    // 合流した組は新しい組になる。分かれていたあいだのログは、それぞれの者だけが読める
    const id = `g${++this.save.groupSeq}`;
    const name = [g, from].some((x) => x.name === GROUP_NAMES[0]) ? GROUP_NAMES[0]! : g.name;
    const merged = newGroup(id, name, g.sceneId, g.goldLeft + from.goldLeft);
    merged.summary = g.summary;
    merged.camp = g.camp;
    merged.shortRestUsed = g.shortRestUsed || from.shortRestUsed;
    for (const t of [this.timer(g), this.timer(from)]) clearTimeout(t.declare);
    const movers = [...membersOf(this.save, g), ...membersOf(this.save, from)];
    this.save.groups = this.save.groups.filter((x) => x.id !== g.id && x.id !== from.id);
    this.save.groups.push(merged);
    for (const p of Object.values(this.save.pcs)) {
      if (p.groupId !== g.id && p.groupId !== from.id) continue;
      p.groupId = id;
      p.channels.push(id);
    }
    for (const x of this.save.groups) x.mergeRequests = x.mergeRequests.filter((r) => r.groupId !== g.id && r.groupId !== from.id);
    this.log(id, 'system', `${movers.filter((p) => !p.companion).map((p) => p.sheet.name).join('、')}が合流した。別行動のあいだに何があったかは、言葉で伝えあうこと。`);
    return null;
  }

  private give(pc: PcState, g: Group, index: number, toId: string): string | null {
    const to = this.save.pcs[toId];
    const stack = pc.sheet.items[index];
    if (!stack) return 'その品はありません';
    if (!to || to.groupId !== g.id || to === pc || to.dead || to.companion) return '渡す相手を選んでください';
    if (!stack.name && bagRoom(to.sheet.items, stack.itemId) < 1) return `${to.sheet.name}は、${itemName(stack)}をこれ以上持てません`;
    if (!addItem(to.sheet.items, stack.itemId, 1, stack.name, stack.note)) return `${to.sheet.name}の持ち物がいっぱいです`;
    stack.qty--;
    if (stack.qty <= 0) pc.sheet.items.splice(index, 1);
    this.log(g.id, 'system', `${pc.sheet.name}は${itemName(stack)}を${to.sheet.name}に渡した。`, { charId: pc.sheet.id });
    return null;
  }

  // ===== 休憩と料理 =====

  private restable(g: Group): string | null {
    if (g.combat) return '戦闘中は休めません';
    if (g.turn.phase !== 'free') return 'GM が裁いているところです。少し待ってください';
    return null;
  }

  private shortRest(g: Group): string | null {
    const err = this.restable(g);
    if (err) return err;
    if (g.shortRestUsed) return 'この場面では、もう小休憩を取りました';
    g.shortRestUsed = true;
    const members = membersOf(this.save, g);
    const song = members.some((p) => hasSpecial(p.sheet, 'song_of_rest') && !p.absent);
    const parts: string[] = [];
    for (const p of members) {
      if (p.serious) continue;
      const d = derive(p.sheet, p.buff);
      const before = p.hp;
      if (p.hp < Math.ceil(d.maxHp / 2)) healPc(p, Math.ceil(d.maxHp / 2) - p.hp);
      for (const expr of [...d.shortRest, ...(song ? ['1d6'] : [])]) healPc(p, rollDice(expr, this.rng).total);
      // 傷が残っていれば、携帯食を 1 つ食べる
      let ate = '';
      if (p.hp < d.maxHp && !p.companion) {
        const i = p.sheet.items.findIndex((s) => ITEMS[s.itemId]?.use?.restHeal);
        const stack = p.sheet.items[i];
        const use = stack ? ITEMS[stack.itemId]!.use! : undefined;
        if (stack && use?.restHeal) {
          healPc(p, rollDice(use.restHeal, this.rng).total);
          if (use.mp) p.mp = Math.min(d.maxMp, p.mp + rollDice(use.mp, this.rng).total);
          ate = `、${itemName(stack)}を食べた`;
          stack.qty--;
          if (stack.qty <= 0) p.sheet.items.splice(i, 1);
        }
      }
      if (hasSpecial(p.sheet, 'recovery')) p.mp = Math.max(p.mp, Math.ceil(d.maxMp / 2));
      if (p.hp !== before || ate) parts.push(`${p.sheet.name} +${p.hp - before}${ate}`);
    }
    this.log(g.id, 'food', `小休憩 ── 一行は腰を下ろし、息をついた。${parts.length ? `（${parts.join('／')}）` : ''}`);
    return null;
  }

  private longRest(g: Group): string | null {
    const err = this.restable(g);
    if (err) return err;
    if (!sceneOf(this.save, g).safe && !g.camp) return 'ここでは安心して眠れません（安全な場所か、野営できる場所を見つけてください）';
    for (const p of membersOf(this.save, g)) {
      p.buff = null;
      const d = derive(p.sheet, p.buff);
      p.hp = d.maxHp;
      p.mp = d.maxMp;
      p.conds = [];
      p.death = { s: 0, f: 0 };
      p.serious = false;
      p.used = [];
      p.edge = null;
    }
    g.canCook = true;
    g.shortRestUsed = false;
    this.log(g.id, 'food', '大休憩 ── 一行は火を囲み、ひと晩を過ごした。HP と MP が全回復した。食材があれば、野営の料理を 1 品作れる。');
    return null;
  }

  private cook(pc: PcState, g: Group, a: string, b: string): string | null {
    const err = this.restable(g);
    if (err) return err;
    if (!g.canCook) return '野営の料理は、大休憩のときに 1 品だけ作れます';
    const recipe = findRecipe(a, b);
    const bag = pc.sheet.items;
    const have = a === b ? countItem(bag, a) >= 2 : countItem(bag, a) >= 1 && countItem(bag, b) >= 1;
    if (!ITEMS[a] || !ITEMS[b] || ITEMS[a]!.kind !== 'ingredient' || ITEMS[b]!.kind !== 'ingredient' || !have) return 'その食材を持っていません';
    if (!recipe) return `${ITEMS[a]!.name}と${ITEMS[b]!.name}では、料理にならないようだ`;
    removeItem(bag, a, 1);
    removeItem(bag, b, 1);
    g.canCook = false;
    const members = membersOf(this.save, g);
    const d = derive(pc.sheet, pc.buff);
    const key: SkillId = d.skills.survival.bonus >= d.skills.medicine.bonus ? 'survival' : 'medicine';
    const s = d.skills[key];
    const hasSet = members.some((p) => countItem(p.sheet.items, 'cook_set') > 0);
    const spoon = members.some((p) => p.sheet.equip.acc.includes('spoon_plenty'));
    const roll = pcCheck(this.env, pc, s.bonus + (hasSet ? 2 : 0), combineEdge(s.adv && 'adv'));
    const ok = spoon || roll.crit || (!roll.fumble && roll.total >= 12);
    this.log(g.id, 'roll', `${pc.sheet.name}は「${recipe.name}」に取りかかった`, { name: pc.sheet.name, charId: pc.sheet.id, roll: rollInfo(`〈${SKILLS[key].name}〉 標準（難易度 12）`, roll, 12, ok) });
    if (!ok) {
      this.log(g.id, 'food', `${recipe.name} ── 焦げたか、塩が過ぎたか。腹はふくれたが、力は湧いてこない。`);
      return null;
    }
    const great = roll.crit;
    const buff = { name: recipe.name, desc: great ? recipe.greatEffect : recipe.effect, mods: great ? recipe.greatMods : recipe.mods };
    for (const p of members) {
      const before = derive(p.sheet, p.buff);
      p.buff = copy(buff);
      const after = derive(p.sheet, p.buff);
      p.hp = Math.min(after.maxHp, p.hp + Math.max(0, after.maxHp - before.maxHp));
      p.mp = Math.min(after.maxMp, p.mp + Math.max(0, after.maxMp - before.maxMp));
    }
    if (!this.save.recipes.includes(recipe.id)) this.save.recipes.push(recipe.id);
    this.log(g.id, 'food', `${recipe.name} ── ${recipe.flavor}${great ? '会心の出来だ。' : ''}（${buff.desc}。次の大休憩まで）`);
    return null;
  }

  // ===== 画面に送るもの =====

  view(ownerId: string): PlayView {
    const save = this.save;
    const me = this.pcOfOwner(ownerId) ?? null;
    const g = me ? this.groupOf(me) : save.groups[0]!;
    const s = sceneOf(save, g);
    const channels = new Set(me ? me.channels : []);
    // まだ名を知らない人物は、呼び名で見せる（語り・セリフ・宣言は、名が出る場そのものなので、そのまま）
    const mask = this.masker(me ? this.unnamed(channels, new Set(Object.values(save.pcs).filter((p) => p.groupId === me.groupId).map((p) => p.sheet.id))) : this.unnamed(new Set(), new Set()));
    const log = this.logs.filter((e) => e.groupId === 'all' || channels.has(e.groupId)).slice(-250)
      .map((e) => (e.kind === 'gm' || e.kind === 'say' || e.kind === 'declare' ? e : { ...e, text: mask(e.text), ...(e.name && !e.charId ? { name: mask(e.name) } : {}) }));
    const t = this.timer(g);
    const phase: TurnPhase = save.ended ? 'ended' : g.combat ? 'combat' : g.turn.phase;
    const hpState = (hp: number, max: number): HpState => (hp <= 0 ? 'down' : hp <= max / 4 ? 'bloodied' : hp <= (max * 3) / 4 ? 'hurt' : 'healthy');

    const party: PcView[] = Object.values(save.pcs).map((p) => {
      const d = derive(p.sheet, p.buff);
      const same = !!me && p.groupId === me.groupId;
      return {
        charId: p.sheet.id, name: p.sheet.name, ownerName: p.sheet.ownerName, cls: p.sheet.cls, origin: p.sheet.origin, level: p.sheet.level,
        portrait: p.sheet.portrait, groupId: p.groupId, absent: p.absent, companion: !!p.companion,
        hpState: p.dead ? 'gone' : same ? hpState(p.hp, d.maxHp) : 'healthy',
        ...(same ? { hp: p.hp, maxHp: d.maxHp, mp: p.mp, maxMp: d.maxMp, conds: p.conds } : {}),
        serious: p.serious, dead: p.dead,
      };
    });

    const groups: GroupView[] = save.groups.map((x) => ({
      id: x.id, name: x.name, memberIds: membersOf(save, x).map((p) => p.sheet.id),
      status: x.combat ? 'combat' : x.turn.phase === 'judging' || x.turn.phase === 'narrating' ? 'gm' : x.turn.phase === 'rolling' ? 'rolling' : Object.keys(x.turn.declarations).length ? 'declaring' : 'idle',
      mine: x.id === g.id && !!me,
    }));

    let combat: CombatView | null = null;
    if (g.combat && me) {
      const c = g.combat;
      const order: CombatantView[] = [];
      for (const id of c.order) {
        if (id.startsWith('pc:')) {
          const p = save.pcs[id.slice(3)];
          if (!p || p.absent) continue;
          const d = derive(p.sheet, p.buff);
          const guard = c.guards[id];
          order.push({
            id, side: 'party', name: p.sheet.name, charId: p.sheet.id, zone: p.zone,
            hpState: c.fled.includes(id) || p.dead || p.serious ? 'gone' : hpState(p.hp, d.maxHp), hp: p.hp, maxHp: d.maxHp, conds: p.conds,
            ...(guard ? { guardedBy: save.pcs[guard.slice(3)]?.sheet.name } : {}),
          });
        } else {
          const e = c.enemies.find((x) => x.id === id);
          if (!e) continue;
          order.push({ id, side: 'enemy', name: mask(e.name), monsterId: e.monsterId, zone: e.zone, hpState: e.fled ? 'gone' : hpState(e.hp, e.maxHp), conds: e.conds });
        }
      }
      const turnId = currentId(c);
      combat = {
        round: c.round, order, turnId,
        mine: turnId === pcId(me.sheet.id) && !c.result ? { main: c.left.main, move: c.left.move, minor: c.left.minor, freePending: c.left.freePending } : null,
        deadlineMs: t.turnAt ? Math.max(0, t.turnAt - Date.now()) : null,
        fx: c.fx ? { ...c.fx, lines: c.fx.lines.map(mask) } : null,
        result: c.result ?? null,
      };
    }

    const known = (xs: string[]) => !!me && xs.includes(me.sheet.id);
    return {
      saveId: save.id, title: save.title, scenario: save.scenario.card, danger: save.danger, chapter: save.chapter,
      chapters: Math.max(1, ...save.scenario.scenes.map((x) => x.chapter)),
      scene: { title: mask(s.title), place: mask(s.place), safe: s.safe || g.camp, index: sceneIndex(save, g) + 1, total: save.scenario.scenes.length, shortRestUsed: g.shortRestUsed, canCook: g.canCook },
      groups, party,
      me: me ? { charId: me.sheet.id, sheet: me.sheet, hp: me.hp, mp: me.mp, conds: me.conds, death: me.death, buff: me.buff, groupId: me.groupId } : null,
      log,
      turn: {
        phase,
        declarations: me ? this.declarers(g).map((p) => ({ charId: p.sheet.id, name: p.sheet.name, text: g.turn.declarations[p.sheet.id]?.text ?? null, intent: g.turn.declarations[p.sheet.id]?.intent ?? 'free', passed: !!g.turn.declarations[p.sheet.id]?.passed })) : [],
        deadlineMs: t.declareAt && g.turn.phase === 'free' ? Math.max(0, t.declareAt - Date.now()) : null,
        rolls: me ? g.turn.rolls.map(({ result: _r, ...r }) => r) : [],
        gmError: me ? g.turn.gmError : null,
        queue: this.deps.gm.pending(),
        queued: me ? Object.entries(g.queued ?? {}).filter(([id]) => save.pcs[id]).map(([id, d]) => ({ charId: id, name: save.pcs[id]!.sheet.name, text: d.text, intent: d.intent ?? 'free' })) : [],
      },
      combat,
      mergeRequests: me ? g.mergeRequests.map((r) => ({ groupId: r.groupId, groupName: this.group(r.groupId)?.name ?? '', byName: r.byName })) : [],
      clues: save.clues.filter((c) => known(c.known)).map((c) => mask(c.text)),
      npcs: save.npcs.filter((n) => known(n.known)).map((n) => ({ name: n.name, note: n.note })),
      recipes: save.recipes, bestiary: save.bestiary,
      ended: save.ended,
    };
  }
}
