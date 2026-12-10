// セーブデータの形。まるごと JSON にして SQLite に入れる（ログだけは別の表）。
import type {
  Buff, CombatFx, CompanionKind, CondInst, Danger, Edge, PendingRoll, RewardView, ScenarioCard, Sheet, SkillId, Ability, Zone,
} from '@trpg-kagaribi/shared';

export interface Scene {
  id: string;
  chapter: number;
  title: string;
  place: string;
  /** この場面で果たすこと。道すじは決めない */
  goal: string;
  /** 次の場面へ進むきっかけ */
  exits: string;
  /** 場面の始まりに GM が語る材料 */
  opening: string;
  /** 出てくるかもしれない敵（図鑑の id） */
  enemies: string[];
  boss: boolean;
  clues: string[];
  /** 大休憩ができる */
  safe: boolean;
}

export interface Npc {
  name: string;
  /** 名を知らない者から見た呼び名（見た目や肩書き。正体は書かない）。一行が名を知るまでは、画面にはこちらを出す */
  alias?: string;
  role: string;
  want: string;
  knows: string;
}

/** シナリオ。card だけがプレイヤーに見える */
export interface Scenario {
  card: ScenarioCard;
  truth: string;
  scenes: Scene[];
  npcs: Npc[];
  success: string;
  failure: string;
}

export interface PcState {
  /** セーブの中での作業用のシート。章が終わるたびに、踊る大鍋亭の台帳へ写す */
  sheet: Sheet;
  hp: number;
  mp: number;
  conds: CondInst[];
  death: { s: number; f: number };
  groupId: string;
  /** 読めるログの組（これまでにいた組すべて） */
  channels: string[];
  absent: boolean;
  companion: CompanionKind | null;
  zone: Zone;
  /** 次の判定につく有利・不利 */
  edge: Edge | null;
  buff: Buff | null;
  /** 大休憩まで 1 度きりのものを使ったか（'diehard'、'reroll'） */
  used: string[];
  serious: boolean;
  dead: boolean;
}

export interface Ruling {
  charId: string;
  kind: 'none' | 'check' | 'help' | 'impossible';
  skill: SkillId | null;
  ability: Ability;
  tier: number;
  edge: Edge;
  helpCharId: string | null;
  reason: string;
}

export interface RollState extends PendingRoll {
  /** 手伝いによる有利などを足す前の、判定の中身 */
  result: { total: number; die: number; success: boolean; crit: boolean; fumble: boolean } | null;
}

export interface Enemy {
  id: string;
  monsterId: string;
  name: string;
  hp: number;
  maxHp: number;
  conds: CondInst[];
  zone: Zone;
  /** 戦いから抜けた（逃げた、または降参した） */
  fled: boolean;
  /** 降参して、一行の手の内にある */
  yielded?: boolean;
}

export interface Combat {
  round: number;
  /** 行動順。PC は 'pc:<charId>'、敵は Enemy.id */
  order: string[];
  turnIdx: number;
  enemies: Enemy[];
  boss: boolean;
  /** いまの番に残っている行動 */
  left: { main: boolean; move: boolean; minor: boolean; freePending: boolean; attacks: number };
  /** かばっている者: かばわれる側の id → かばう側の id */
  guards: Record<string, string>;
  /** ラウンドごとに 1 度きりのものを使った者（'uncanny:<id>'、'aimed:<id>'） */
  roundUsed: string[];
  /** このラウンドで起きたこと（GM の語りの材料） */
  events: string[];
  fled: string[];
  /** 敵の総 HP（士気の判断に使う） */
  totalEnemyHp: number;
  /** いちばん新しいひと区切り（画面の演出に使う） */
  fx?: CombatFx;
  /** 決着がついた。画面に見せる間をおいてから、戦闘を片づける */
  result?: 'victory' | 'defeat' | 'fled';
}

export interface TurnState {
  phase: 'free' | 'judging' | 'rolling' | 'narrating';
  declarations: Record<string, { text: string | null; passed: boolean; intent?: string }>;
  /** 最初の宣言の時刻 */
  firstAt: number | null;
  rulings: Ruling[];
  rolls: RollState[];
  gmError: string | null;
  /** GM がしくじったとき、やりなおす段 */
  retry: 'judge' | 'narrate' | 'opening' | 'aftermath' | null;
  /** 戦闘のあとなど、宣言なしで GM に語らせる出来事 */
  event: string | null;
}

export interface Group {
  id: string;
  name: string;
  sceneId: string;
  summary: string;
  /** あらすじに畳みこんだログの id（ここより新しいぶんが、次のまとめの材料） */
  summarizedTo: number;
  shortRestUsed: boolean;
  canCook: boolean;
  /** GM が「ここで野営できる」とした */
  camp: boolean;
  /** この場面で GM が渡せる金貨の残り */
  goldLeft: number;
  /** この場面で GM がもう渡した、効果のある品（薬・道具・食材）の数。場面ごとに上限がある */
  gifts?: number;
  combat: Combat | null;
  turn: TurnState;
  mergeRequests: Array<{ groupId: string; byName: string }>;
  /** GM が裁いている・語っているあいだに出した「次の手」。手番が空いたら宣言になる（場面が変わったら流れる） */
  queued?: Record<string, { text: string; intent?: string; sceneId: string }>;
  /** おともが最後に口をはさんでからの、GM の語りの回数（しゃべりすぎないための間） */
  quiet?: number;
}

export interface SaveState {
  id: string;
  title: string;
  scenario: Scenario;
  danger: Danger;
  status: 'active' | 'done' | 'failed' | 'frozen';
  /** いま進んでいる章（1 から） */
  chapter: number;
  pcs: Record<string, PcState>;
  groups: Group[];
  groupSeq: number;
  clues: Array<{ text: string; known: string[] }>;
  npcs: Array<{ name: string; note: string; known: string[] }>;
  recipes: string[];
  bestiary: string[];
  /** 章の報酬を配った時点のシート（「冒険をおりる」と、ここへ戻る） */
  committed: Record<string, Sheet>;
  /** 重傷を負った章（金貨が半分になる）: charId の一覧 */
  hurtThisChapter: string[];
  /** text: この卓の顛末（GM が綴る。writing のあいだは空）。truth: 明かされる真相 */
  ended: { result: 'success' | 'failure'; text: string; truth: string; writing: boolean; rewards: RewardView[] } | null;
  createdAt: string;
  updatedAt: string;
}

export const newTurn = (): TurnState => ({ phase: 'free', declarations: {}, firstAt: null, rulings: [], rolls: [], gmError: null, retry: null, event: null });

export const sceneOf = (save: SaveState, g: Group): Scene => save.scenario.scenes.find((s) => s.id === g.sceneId) ?? save.scenario.scenes[0]!;
export const sceneIndex = (save: SaveState, g: Group): number => Math.max(0, save.scenario.scenes.findIndex((s) => s.id === g.sceneId));
export const membersOf = (save: SaveState, g: Group): PcState[] => Object.values(save.pcs).filter((p) => p.groupId === g.id && !p.dead);
/** 行動できる仲間（留守番・重傷・気絶をのぞく） */
export const activeOf = (save: SaveState, g: Group): PcState[] => membersOf(save, g).filter((p) => !p.absent && !p.companion && !p.serious);
