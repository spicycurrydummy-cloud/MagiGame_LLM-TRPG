// 大鍋ルールの土台: 能力値・技能・難易度・状態・サイコロ。
// ここのデータから、画面の用語集と、GM（LLM）に渡す決まりの文の両方を作る。

export const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
export type Ability = (typeof ABILITIES)[number];

export const ABILITY_INFO: Record<Ability, { name: string; desc: string }> = {
  str: { name: '筋力', desc: '腕力と体格。重い武器の命中とダメージ、〈運動〉に使う。' },
  dex: { name: '敏捷', desc: '身のこなしと器用さ。軽い武器と弓、防御値、行動順、〈軽業〉〈隠密〉〈手先〉に使う。' },
  con: { name: '耐久', desc: '体力としぶとさ。レベルごとの HP に加わり、毒や病への抵抗に使う。' },
  int: { name: '知力', desc: '知識と推理。魔術師の呪文、〈知識〉〈魔法学〉〈調査〉に使う。' },
  wis: { name: '判断', desc: '感覚と直観。神官の呪文、〈知覚〉〈看破〉〈手当て〉〈野外〉に使う。' },
  cha: { name: '魅力', desc: '人を動かす力。吟遊詩人の呪文と〈交渉〉に使う。' },
};

/** 能力値の割りふり: 0 から始めて配る点 */
export const ABILITY_POINTS = 6;
export const ABILITY_MAX = 3;
export const ABILITY_MIN = -1;

export const SKILL_IDS = [
  'athletics', 'acrobatics', 'stealth', 'sleight', 'lore', 'arcana',
  'investigation', 'perception', 'insight', 'medicine', 'survival', 'persuasion',
] as const;
export type SkillId = (typeof SKILL_IDS)[number];

export const SKILLS: Record<SkillId, { name: string; ability: Ability; desc: string }> = {
  athletics: { name: '運動', ability: 'str', desc: '登る・跳ぶ・泳ぐ・押す・組みつく。力で押しとおす行動。' },
  acrobatics: { name: '軽業', ability: 'dex', desc: '身をかわす・綱を渡る・受け身を取る。' },
  stealth: { name: '隠密', ability: 'dex', desc: '気づかれずに動く・隠れる。相手の〈知覚〉と競う。' },
  sleight: { name: '手先', ability: 'dex', desc: '鍵開け・罠の解除・すり取り・細工。' },
  lore: { name: '知識', ability: 'int', desc: '歴史・紋章・地理・怪物の言い伝えを思い出す。' },
  arcana: { name: '魔法学', ability: 'int', desc: '魔法の品・呪い・儀式・古代文字を見きわめる。' },
  investigation: { name: '調査', ability: 'int', desc: '痕跡や書類から手がかりを組み立てる。' },
  perception: { name: '知覚', ability: 'wis', desc: '見つける・聞きつける・気配を察する。' },
  insight: { name: '看破', ability: 'wis', desc: '嘘や本心を見ぬく。相手の〈交渉〉と競う。' },
  medicine: { name: '手当て', ability: 'wis', desc: '傷の手当て・毒の見立て・気絶した仲間を安定させる。' },
  survival: { name: '野外', ability: 'wis', desc: '追跡・道探し・狩りと採集・獣の扱い・野営の料理。' },
  persuasion: { name: '交渉', ability: 'cha', desc: '説得する・だます・脅す・値切る。人を動かす話術すべて。' },
};

/** 難易度の段。GM はこの 5 つからだけえらぶ */
export const TIERS = [
  { tier: 1, name: '容易', dc: 8, desc: '素人でもたいてい成功する。' },
  { tier: 2, name: '標準', dc: 12, desc: '心得があれば五分以上。' },
  { tier: 3, name: '困難', dc: 16, desc: '得意な者でもしくじる。' },
  { tier: 4, name: '至難', dc: 20, desc: '達人の仕事。' },
  { tier: 5, name: '無謀', dc: 24, desc: '奇跡に近い。' },
] as const;
export type Tier = 1 | 2 | 3 | 4 | 5;
export const tierOf = (t: number) => TIERS[Math.min(5, Math.max(1, Math.round(t))) - 1]!;

export type Edge = 'none' | 'adv' | 'dis';

export const CONDITION_IDS = [
  'prone', 'restrained', 'poisoned', 'burning', 'blinded', 'frightened',
  'asleep', 'charmed', 'unconscious', 'hidden', 'inspired', 'warded', 'defending',
] as const;
export type ConditionId = (typeof CONDITION_IDS)[number];

export interface ConditionDef {
  name: string;
  desc: string;
  /** よい状態か（画面の色分け） */
  good?: boolean;
  /** 自分の攻撃と判定が不利 */
  selfDis?: boolean;
  /** 自分への攻撃が有利 */
  hitAdv?: boolean;
  /** 自分への攻撃が不利 */
  hitDis?: boolean;
  /** 行動できない */
  helpless?: boolean;
  /** 自分の番の終わりに、この判定に成功すると解ける */
  save?: Ability;
  /** 既定の長さ（ラウンド）。なければ解けるまで */
  rounds?: number;
}

export const CONDITIONS: Record<ConditionId, ConditionDef> = {
  prone: { name: '転倒', desc: '地に倒れている。攻撃が不利になり、受ける攻撃は有利になる。自分の番の終わりに立ち上がる。', selfDis: true, hitAdv: true, rounds: 1 },
  restrained: { name: '拘束', desc: '縛られ、または組みつかれている。攻撃が不利、受ける攻撃は有利。番の終わりに筋力の抵抗（難易度 12）で振りほどく。', selfDis: true, hitAdv: true, save: 'str' },
  poisoned: { name: '毒', desc: '毒が回っている。攻撃とすべての判定が不利。番の終わりに耐久の抵抗（難易度 12）で抜ける。', selfDis: true, save: 'con' },
  burning: { name: '炎上', desc: '火がついている。番の始めに 1d6 のダメージ。番の終わりに敏捷の抵抗（難易度 12）で消える。', save: 'dex' },
  blinded: { name: '盲目', desc: '目が見えない。攻撃が不利、受ける攻撃は有利。1 ラウンドで治る。', selfDis: true, hitAdv: true, rounds: 1 },
  frightened: { name: '恐怖', desc: '足がすくんでいる。攻撃とすべての判定が不利。番の終わりに判断の抵抗（難易度 12）で立ち直る。', selfDis: true, save: 'wis' },
  asleep: { name: '睡眠', desc: '眠っていて行動できない。受ける攻撃は有利。ダメージを受けるか、2 ラウンドで目覚める。', helpless: true, hitAdv: true, rounds: 2 },
  charmed: { name: '魅了', desc: '心を奪われ、1 ラウンドのあいだ敵対する行動が取れない。', helpless: true, rounds: 1 },
  unconscious: { name: '気絶', desc: 'HP が 0 で倒れている。行動できない。回復を受けると起き上がる。', helpless: true, hitAdv: true },
  hidden: { name: '潜伏', desc: '身を隠している。次の攻撃が有利になり、受ける攻撃は不利。攻撃すると解ける。', good: true, hitDis: true },
  inspired: { name: '鼓舞', desc: '勇気づけられている。次の攻撃か判定に +1d4。使うと消える。', good: true },
  warded: { name: '加護', desc: '守りの力に包まれている。防御値 +2。3 ラウンド続く。', good: true, rounds: 3 },
  defending: { name: '防御態勢', desc: '守りを固めている。次の自分の番まで、受ける攻撃が不利。', good: true, hitDis: true, rounds: 1 },
};

export interface CondInst {
  id: ConditionId;
  /** 残りラウンド。undefined は解けるまで */
  rounds?: number;
}

export const DANGERS = [
  {
    id: 1,
    name: '探索行',
    tag: '危険度 I',
    desc: 'HP が 0 になっても気絶するだけ。戦闘が終われば HP 1 で起き上がる。死なない。',
    budget: 0.75,
    xp: 1,
  },
  {
    id: 2,
    name: '冒険行',
    tag: '危険度 II',
    desc: 'HP が 0 になると死亡判定。3 度しくじれば「重傷」で、次の大休憩まで戦線を離れ、その章の金貨が半分になる。',
    budget: 1,
    xp: 1.5,
  },
  {
    id: 3,
    name: '決死行',
    tag: '危険度 III',
    desc: 'HP が 0 になると死亡判定。3 度しくじれば「死亡」。その冒険者は墓地に眠り、二度と使えない。',
    budget: 1.25,
    xp: 2,
  },
] as const;
export type Danger = 1 | 2 | 3;
export const dangerOf = (d: number) => DANGERS[Math.min(3, Math.max(1, Math.round(d))) - 1]!;

export const LENGTHS = {
  short: { name: '短編', sessions: '1 回（60〜90 分）', scenes: 4, chapters: 1, xp: 3, gold: 50, treasure: '消耗品 1' },
  medium: { name: '中編', sessions: '2〜3 回', scenes: 7, chapters: 2, xp: 8, gold: 150, treasure: '魔法の品 1' },
  long: { name: '長編', sessions: '5 回〜', scenes: 13, chapters: 4, xp: 20, gold: 400, treasure: '魔法の品 2' },
} as const;
export type Length = keyof typeof LENGTHS;

export const MAX_LEVEL = 10;
export const xpToNext = (level: number) => level * 3;
export const profBonus = (level: number) => (level >= 9 ? 4 : level >= 5 ? 3 : 2);

// ===== サイコロ =====

export type Rng = () => number;

export function rollDie(sides: number, rng: Rng = Math.random): number {
  return 1 + Math.floor(rng() * sides);
}

/** "2d6+1" のような式をふる。"0" や "3" のような定数も受ける。 */
export function rollDice(expr: string, rng: Rng = Math.random, double = false): { total: number; dice: number[] } {
  let total = 0;
  const dice: number[] = [];
  for (const part of expr.replace(/\s+/g, '').replace(/-/g, '+-').split('+')) {
    if (!part) continue;
    const m = /^(-?)(\d*)d(\d+)$/.exec(part);
    if (m) {
      const n = (Number(m[2]) || 1) * (double ? 2 : 1);
      for (let i = 0; i < n; i++) {
        const v = rollDie(Number(m[3]), rng);
        dice.push(v);
        total += m[1] ? -v : v;
      }
    } else {
      total += Number(part) || 0;
    }
  }
  return { total, dice };
}

export interface D20Roll {
  /** 採用した出目 */
  die: number;
  /** ふった出目すべて（有利・不利のときは 2 個） */
  dice: number[];
  edge: Edge;
  mod: number;
  /** 鼓舞などの追加のサイコロ */
  bonus: number;
  total: number;
  crit: boolean;
  fumble: boolean;
}

export function rollD20(mod: number, edge: Edge = 'none', rng: Rng = Math.random, bonus = 0): D20Roll {
  const a = rollDie(20, rng);
  let dice = [a];
  let die = a;
  if (edge !== 'none') {
    const b = rollDie(20, rng);
    dice = [a, b];
    die = edge === 'adv' ? Math.max(a, b) : Math.min(a, b);
  }
  return { die, dice, edge, mod, bonus, total: die + mod + bonus, crit: die === 20, fumble: die === 1 };
}

/** 有利と不利をまとめる（重ならず、両方あれば打ち消す） */
export function combineEdge(...edges: Array<Edge | null | undefined | false>): Edge {
  const adv = edges.includes('adv');
  const dis = edges.includes('dis');
  return adv === dis ? 'none' : adv ? 'adv' : 'dis';
}

export const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
