// サーバと画面のやりとり（REST と WebSocket）の型。
import type { Sheet } from './character.ts';
import type { ClassId, OriginId } from './rules/classes.ts';
import type { Ability, CondInst, Danger, Edge, Length, SkillId } from './rules/core.ts';
import type { Buff, MealDef } from './rules/items.ts';

// ===== REST =====

/** GET /api/me。id が null のときは、名前を決めてもらう（招待制なら、招待の文を入れてもらう） */
export interface Me {
  id: string | null;
  name: string;
  kind: 'user' | 'guest' | 'local' | 'none';
  /** 入りかた。invite なら、宿主の招待がいる */
  access: 'open' | 'invite';
  /** GM（ローカル LLM）に届くか */
  llm: boolean;
  model: string;
}

/** ブラウザに覚えた合い言葉と名前は、このヘッダで送る（WebSocket は、つないだあとの hello で送る） */
export const LOCAL_TOKEN_HEADER = 'x-kg-token';
export const LOCAL_NAME_HEADER = 'x-kg-name';

export interface ScenarioCard {
  id: string;
  title: string;
  /** ざっくりしたあらすじ（真相は書かない） */
  blurb: string;
  length: Length;
  /** おすすめの危険度 */
  danger: Danger;
  premade: boolean;
  /** 表紙の絵の URL（シナリオのフォルダに cover.jpg があるとき） */
  cover?: string;
  /** 舞台をひとことで（「港町の地下水路」など） */
  stage: string;
}

export interface SaveSummary {
  id: string;
  title: string;
  length: Length;
  danger: Danger;
  status: 'active' | 'done' | 'failed' | 'frozen';
  updatedAt: string;
  /** これまでのあらすじ（自分の組の） */
  summary: string;
  chapter: number;
  chapters: number;
  members: Array<{ charId: string; name: string; ownerId: string; ownerName: string; cls: ClassId; level: number; mine: boolean }>;
}

/** GET /api/inn */
export interface InnInfo {
  meals: MealDef[];
}

export type LevelUpChoice = { feat: string } | { ability: Ability } | { spell: string };
export type EquipOp = { op: 'equip'; index: number } | { op: 'unequip'; slot: 'weapon' | 'armor' | 'shield' | 'acc'; itemId?: string };
/** 預かり棚: put は荷袋から棚へ、take は棚から荷袋へ。index は出す側の並びの番号。qty は動かす数（書かなければ束ごと） */
export type StashOp = { op: 'put' | 'take'; index: number; qty?: number };
export type ShopOp = { op: 'buy'; itemId: string; qty: number } | { op: 'sell'; index: number; qty: number };

// ===== ログ =====

export type LogKind = 'gm' | 'say' | 'declare' | 'roll' | 'system' | 'combat' | 'scene' | 'reward' | 'food';

export interface RollInfo {
  /** 何の判定か（「〈隠密〉 標準」など） */
  label: string;
  die: number;
  dice: number[];
  edge: Edge;
  mod: number;
  bonus: number;
  total: number;
  /** 難易度（攻撃のときは相手の防御値） */
  dc?: number;
  success?: boolean;
  crit: boolean;
  fumble: boolean;
}

export interface LogEntry {
  id: number;
  /** どの組のログか。'all' は全員に見える連絡 */
  groupId: string;
  kind: LogKind;
  /** 発言者・行動した者の名 */
  name?: string;
  charId?: string;
  text: string;
  roll?: RollInfo;
}

// ===== 卓（WebSocket） =====

export interface MemberView {
  playerId: string;
  name: string;
  connected: boolean;
  /** えらんでいる PC */
  char: { id: string; name: string; cls: ClassId; origin: OriginId; level: number; portrait: number } | null;
  /** 決死行への同意 */
  consent: boolean;
}

export const COMPANION_KINDS = {
  // voice: GM に渡す口ぶり。battle: 戦いの始まりのひとこと。heal: 癒すときのひとこと（薬師だけ）
  shield: { name: 'おともの盾持ち', cls: 'fighter', desc: '前衛に立って攻撃を受け止める。', voice: '口数の少ない古参の傭兵。ぶっきらぼうだが面倒見がよい。飯の話には乗る', battle: ['下がってな。前は引き受ける。', '盾の後ろへ。', '……来るぞ。'], heal: [] as string[] },
  healer: { name: 'おともの薬師', cls: 'cleric', desc: '後衛から傷を癒す。', voice: '穏やかで心配性の薬師。丁寧な口調で、仲間の怪我や顔色を気づかう', battle: ['無茶はなさらないでくださいね。', '傷は診ます。どうかご無事で。'], heal: ['じっとして。すぐ塞ぎます。', 'まだ立てますね？ ……よし。'] },
  archer: { name: 'おともの弓持ち', cls: 'ranger', desc: '後衛から矢を射かける。', voice: '軽口の多い若い猟師。目と耳がよく、気づいたことをぽつりと言う', battle: ['後ろは任せて。外さないよ。', 'おっと、お客さんだ。'], heal: [] as string[] },
  lantern: { name: 'おともの灯持ち', cls: 'mage', desc: '後衛から魔法の矢を放つ。', voice: '好奇心の強い見習い魔術師。珍しいものを見ると、つい感心する', battle: ['あ、灯りはこのまま持ってますから！', 'ええと、魔法の矢、いきます。'], heal: [] as string[] },
} as const;
export type CompanionKind = keyof typeof COMPANION_KINDS;
export const MAX_COMPANIONS = 2;

export const DEFAULT_MAX_PLAYERS = 8;
export const HARD_MAX_PLAYERS = 16;

/** 宿の一覧に載っている卓 */
export interface RoomListing {
  code: string;
  hostName: string;
  phase: 'lobby' | 'play';
  /** えらんである筋書き・遊んでいる冒険の題（まだなら空） */
  title: string;
  members: number;
  maxPlayers: number;
}

export interface LobbyView {
  mode: 'new' | 'continue';
  scenarios: ScenarioCard[];
  scenario: ScenarioCard | null;
  /** シナリオの自動生成のようす */
  generating: boolean;
  genStep: string;
  genError: string | null;
  danger: Danger;
  maxPlayers: number;
  /** 宿の「立っている卓」の一覧に載せるか（載せた卓は、合言葉を知らなくても入れる） */
  listed: boolean;
  companions: CompanionKind[];
  /** 続きから遊べるセーブ（この卓のだれかが参加しているもの） */
  saves: SaveSummary[];
  /** えらんだセーブと、参加 PC の持ち主がそろっているか */
  save: {
    id: string;
    title: string;
    summary: string;
    required: Array<{ charId: string; charName: string; ownerId: string; ownerName: string; present: boolean }>;
    allPresent: boolean;
  } | null;
  /** 自分の PC（えらべるもの） */
  myChars: Sheet[];
}

export type HpState = 'healthy' | 'hurt' | 'bloodied' | 'down' | 'gone';

export interface PcView {
  charId: string;
  name: string;
  ownerName: string;
  cls: ClassId;
  origin: OriginId;
  level: number;
  portrait: number;
  groupId: string;
  /** 持ち主がいない（留守番） */
  absent: boolean;
  /** CPU の「おとも」 */
  companion: boolean;
  hpState: HpState;
  /** 同じ組の仲間だけ数字が見える */
  hp?: number;
  maxHp?: number;
  mp?: number;
  maxMp?: number;
  conds?: CondInst[];
  /** 重傷（次の大休憩まで動けない） */
  serious: boolean;
  dead: boolean;
}

export interface GroupView {
  id: string;
  name: string;
  memberIds: string[];
  /** ほかの組については、これだけが分かる */
  status: 'idle' | 'declaring' | 'gm' | 'rolling' | 'combat';
  mine: boolean;
}

export interface PendingRoll {
  id: string;
  charId: string;
  name: string;
  /** 「〈隠密〉 標準（難易度 12）」 */
  label: string;
  skill: SkillId | null;
  ability: Ability;
  dc: number;
  tierName: string;
  edge: Edge;
  mod: number;
  /** GM がこの判定を求めた理由 */
  reason: string;
  done: boolean;
}

export type TurnPhase = 'free' | 'judging' | 'rolling' | 'narrating' | 'combat' | 'ended';

export interface TurnView {
  phase: TurnPhase;
  declarations: Array<{ charId: string; name: string; text: string | null; intent: string; passed: boolean }>;
  /** 宣言の締め切りまでの残り（ミリ秒）。まだだれも宣言していなければ null */
  deadlineMs: number | null;
  rolls: PendingRoll[];
  /** GM が応えられなかったとき */
  gmError: string | null;
  /** GM の前に並んでいる仕事の数 */
  queue: number;
  /** GM が裁いている・語っているあいだに出された「次の手」。手番が空いたら宣言になる */
  queued: Array<{ charId: string; name: string; text: string; intent: string }>;
}

export type Zone = 'front' | 'back';

export interface CombatantView {
  id: string;
  side: 'party' | 'enemy';
  name: string;
  charId?: string;
  /** 図鑑の id（用語集で引ける） */
  monsterId?: string;
  zone: Zone;
  hpState: HpState;
  hp?: number;
  maxHp?: number;
  conds: CondInst[];
  /** かばってくれている者の名 */
  guardedBy?: string;
}

/** 戦闘のひと区切り（だれかの 1 行動）で起きたこと。画面の演出に使う */
export interface CombatFx {
  /** 区切りの通し番号。変わったら新しい演出 */
  seq: number;
  /** 動いた者 */
  actor: string | null;
  /** HP が動いた者。delta が負ならダメージ、正なら回復 */
  hits: { id: string; delta: number }[];
  /** その区切りの記録（新しいものから 4 行まで） */
  lines: string[];
}

export interface CombatView {
  round: number;
  /** 行動順 */
  order: CombatantView[];
  turnId: string | null;
  /** 自分の番なら、残っている行動 */
  mine: { main: boolean; move: boolean; minor: boolean; freePending: boolean } | null;
  deadlineMs: number | null;
  fx: CombatFx | null;
  /** 決着がついた（このあと戦闘の画面が閉じる） */
  result: 'victory' | 'defeat' | 'fled' | null;
}

export type CombatAction =
  | { a: 'attack'; target: string; power?: boolean }
  | { a: 'spell'; spellId: string; target?: string }
  | { a: 'guard'; target: string }
  | { a: 'defend' }
  | { a: 'help'; target: string }
  | { a: 'hide' }
  | { a: 'grapple'; target: string }
  | { a: 'shove'; target: string }
  | { a: 'item'; index: number; target?: string }
  | { a: 'move' }
  | { a: 'flee' }
  | { a: 'free'; text: string; target?: string }
  | { a: 'end' };

export interface RewardView {
  charId: string;
  name: string;
  xp: number;
  gold: number;
  items: string[];
  levelUps: number;
}

export interface PlayView {
  saveId: string;
  title: string;
  scenario: ScenarioCard;
  danger: Danger;
  chapter: number;
  chapters: number;
  /** 自分の組がいる場面 */
  scene: { title: string; place: string; safe: boolean; index: number; total: number; shortRestUsed: boolean; canCook: boolean };
  groups: GroupView[];
  party: PcView[];
  /** 自分の PC。PC を持たずに見ているときは null */
  me: {
    charId: string;
    sheet: Sheet;
    hp: number;
    mp: number;
    conds: CondInst[];
    death: { s: number; f: number };
    buff: Buff | null;
    groupId: string;
  } | null;
  log: LogEntry[];
  turn: TurnView;
  combat: CombatView | null;
  /** ほかの組からの合流の申しこみ */
  mergeRequests: Array<{ groupId: string; groupName: string; byName: string }>;
  clues: string[];
  npcs: Array<{ name: string; note: string }>;
  /** 作ったことのある料理 */
  recipes: string[];
  /** 出会ったことのある敵 */
  bestiary: string[];
  /** text: この卓の顛末（GM が綴る。writing のあいだは空）。truth: 明かされる真相 */
  ended: { result: 'success' | 'failure'; text: string; truth: string; writing: boolean; rewards: RewardView[] } | null;
}

export interface RoomView {
  code: string;
  you: { playerId: string; name: string };
  hostId: string;
  llm: boolean;
  members: MemberView[];
  phase: 'lobby' | 'play';
  lobby: LobbyView | null;
  play: PlayView | null;
}

/** つないだら最初に送る。ブラウザの合い言葉を URL に載せない（ログに残さない）ため */
export type HelloMessage = { t: 'hello'; token?: string; name?: string };

export type ClientMessage =
  // ロビー
  | { t: 'pick_pc'; charId: string | null }
  | { t: 'set_mode'; mode: 'new' | 'continue' }
  | { t: 'set_scenario'; scenarioId: string }
  | { t: 'generate'; length: Length; hint: string }
  | { t: 'set_options'; danger?: Danger; maxPlayers?: number; companions?: CompanionKind[]; listed?: boolean }
  | { t: 'load_save'; saveId: string | null }
  | { t: 'consent'; ok: boolean }
  | { t: 'start'; allowAbsent?: boolean }
  // 冒険
  | { t: 'say'; text: string }
  /** intent: 行動の指針（INTENTS の id。なければ free）。指針があれば text は空でもよい */
  | { t: 'declare'; text: string; intent?: string }
  | { t: 'pass' }
  /** 自分の宣言・見送りを取り消す */
  | { t: 'undeclare' }
  | { t: 'go' }
  | { t: 'roll'; rollId: string }
  | { t: 'retry_gm' }
  | { t: 'split' }
  | { t: 'merge_request'; groupId: string }
  | { t: 'merge_accept'; groupId: string }
  | { t: 'combat'; action: CombatAction }
  | { t: 'use_item'; index: number; target?: string }
  | { t: 'cast'; spellId: string; target?: string }
  | { t: 'give'; index: number; to: string }
  | { t: 'equip'; op: EquipOp }
  | { t: 'levelup'; choice: LevelUpChoice }
  | { t: 'rest'; kind: 'short' | 'long' }
  | { t: 'cook'; a: string; b: string }
  | { t: 'end_session' }
  /** 冒険が終わったあと、同じ卓・同じ顔ぶれでロビーへ戻る（卓主だけ） */
  | { t: 'to_lobby' }
  | { t: 'leave' };

export type ServerMessage =
  | { t: 'room'; room: RoomView }
  | { t: 'error'; message: string }
  | { t: 'closed'; reason: string };

export const TEXT_MAX = 300;
// 最初の宣言から、ほかの人の宣言を待つ時間。待たずに進み、間に合わなかった宣言は次の手になる
export const DECLARE_WAIT_MS = 25_000;
export const ROLL_WAIT_MS = 15_000;
export const COMBAT_TURN_MS = 75_000;
