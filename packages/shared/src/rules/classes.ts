// 生まれ・クラス・特技・呪文。
import type { Ability, ConditionId, SkillId } from './core.ts';

/** 数字にかかる補正。特技・魔法の品・食事で共通に使う */
export interface Mods {
  maxHp?: number;
  /** レベルごとに増える HP */
  hpPerLevel?: number;
  maxMp?: number;
  def?: number;
  attack?: number;
  damage?: number;
  /** 行動順の判定が有利 */
  initiativeAdv?: boolean;
  /** 行動順の判定への加算 */
  initiative?: number;
  skills?: Partial<Record<SkillId, number>>;
  /** この技能の判定が有利 */
  skillAdv?: SkillId[];
  /** この状態への抵抗が有利 */
  resist?: ConditionId[];
  /** 小休憩の回復に足すサイコロ */
  shortRest?: string;
}

export const ORIGIN_IDS = ['human', 'elf', 'dwarf', 'halfling'] as const;
export type OriginId = (typeof ORIGIN_IDS)[number];

export const ORIGINS: Record<OriginId, { name: string; trait: string; desc: string; mods?: Mods; extraSkill?: boolean; reroll?: boolean }> = {
  human: { name: '人間', trait: '多芸', desc: '習熟する技能をもう 1 つえらべる。', extraSkill: true },
  elf: { name: 'エルフ', trait: '夜目', desc: '暗がりでも物が見える。〈知覚〉に +1。', mods: { skills: { perception: 1 } } },
  dwarf: { name: 'ドワーフ', trait: '頑健', desc: '毒への抵抗が有利。最大 HP +2。', mods: { resist: ['poisoned'], maxHp: 2 } },
  halfling: { name: 'ハーフリング', trait: '幸運', desc: '大休憩ごとに 1 度、出目 1 をふりなおせる（自動で使う）。', reroll: true },
};

export const CLASS_IDS = ['fighter', 'rogue', 'ranger', 'cleric', 'mage', 'bard'] as const;
export type ClassId = (typeof CLASS_IDS)[number];

export interface ClassDef {
  name: string;
  desc: string;
  hp: number;
  hpPerLevel: number;
  /** クラスの得意技能（自動で習熟） */
  skills: [SkillId, SkillId];
  /** 呪文に使う能力値。呪文を使わないクラスは null */
  casting: Ability | null;
  /** はじめの装備（品物の id） */
  gear: { weapon: string; armor: string | null; shield: boolean; items: Array<[string, number]> };
  /** はじめから持つ特技 */
  feats: string[];
  /** はじめから知っている呪文 */
  spells: string[];
  /** 重い鎧を着られるか */
  heavy: boolean;
}

export const CLASSES: Record<ClassId, ClassDef> = {
  fighter: {
    name: '戦士', desc: '剣と盾で前線を支える。打たれ強く、仲間をかばう。',
    hp: 12, hpPerLevel: 7, skills: ['athletics', 'perception'], casting: null, heavy: true,
    gear: { weapon: 'longsword', armor: 'chain', shield: true, items: [['ration', 3], ['potion', 1]] },
    feats: ['guard'], spells: [],
  },
  rogue: {
    name: '盗賊', desc: '影に潜み、鍵と罠をあしらう。隙を突いた一撃は重い。',
    hp: 9, hpPerLevel: 5, skills: ['stealth', 'sleight'], casting: null, heavy: false,
    gear: { weapon: 'shortsword', armor: 'leather', shield: false, items: [['thieves_tools', 1], ['ration', 3], ['potion', 1]] },
    feats: ['sneak_attack'], spells: [],
  },
  ranger: {
    name: '狩人', desc: '弓と野の知恵で道を拓く。遠間からの射撃を得意とする。',
    hp: 10, hpPerLevel: 6, skills: ['survival', 'perception'], casting: null, heavy: false,
    gear: { weapon: 'bow', armor: 'leather', shield: false, items: [['ration', 3], ['rope', 1], ['potion', 1]] },
    feats: ['aimed_shot'], spells: [],
  },
  cleric: {
    name: '神官', desc: '祈りで傷を癒し、仲間を守る。不死の者に強い。',
    hp: 9, hpPerLevel: 5, skills: ['medicine', 'insight'], casting: 'wis', heavy: true,
    gear: { weapon: 'mace', armor: 'chain', shield: true, items: [['ration', 3], ['potion', 1]] },
    feats: [], spells: ['heal', 'holy_light', 'ward'],
  },
  mage: {
    name: '魔術師', desc: '古い言葉で炎と眠りを呼ぶ。脆いが、戦況を一手で変える。',
    hp: 7, hpPerLevel: 4, skills: ['arcana', 'lore'], casting: 'int', heavy: false,
    gear: { weapon: 'staff', armor: null, shield: false, items: [['ration', 3], ['mana_potion', 1], ['torch', 2]] },
    feats: [], spells: ['magic_missile', 'sleep_mist', 'light'],
  },
  bard: {
    name: '吟遊詩人', desc: '歌と弁舌で人を動かし、仲間を奮い立たせる。',
    hp: 8, hpPerLevel: 5, skills: ['persuasion', 'lore'], casting: 'cha', heavy: false,
    gear: { weapon: 'rapier', armor: 'leather', shield: false, items: [['ration', 3], ['potion', 1]] },
    feats: [], spells: ['inspire', 'discord'],
  },
};

export interface FeatDef {
  id: string;
  name: string;
  /** えらべるクラス。null はだれでも */
  cls: ClassId | null;
  /** えらべるようになるレベル */
  level: number;
  desc: string;
  mods?: Mods;
  /** サーバの戦闘処理が見る印 */
  special?:
    | 'guard' | 'sneak' | 'sneak_plus' | 'aimed' | 'power' | 'extra_attack' | 'crit19'
    | 'uncanny' | 'diehard' | 'recovery' | 'potent_heal' | 'spell_power' | 'song_of_rest' | 'turn_undead';
}

const feat = (id: string, name: string, cls: ClassId | null, level: number, desc: string, extra: Partial<FeatDef> = {}): FeatDef => ({ id, name, cls, level, desc, ...extra });

export const FEAT_LIST: FeatDef[] = [
  feat('guard', 'かばう', 'fighter', 1, '主行動。味方 1 人を次の自分の番までかばい、その味方への攻撃を代わりに受ける。', { special: 'guard' }),
  feat('power_attack', '渾身の一撃', 'fighter', 2, '攻撃のとき選べる。命中 −2 の代わりにダメージ +5。', { special: 'power' }),
  feat('extra_attack', '連撃', 'fighter', 4, '攻撃の主行動で 2 回攻撃できる。', { special: 'extra_attack' }),
  feat('diehard', '不屈', 'fighter', 4, '大休憩ごとに 1 度、HP が 0 になるダメージを受けても HP 1 で踏みとどまる。', { special: 'diehard' }),
  feat('bulwark', '鉄壁', 'fighter', 6, '防御値 +1。', { mods: { def: 1 } }),

  feat('sneak_attack', '不意打ち', 'rogue', 1, '有利な攻撃が命中すると、ダメージ +2d6。', { special: 'sneak' }),
  feat('uncanny_dodge', '身かわし', 'rogue', 2, '各ラウンド、最初に受けるダメージを半分にする。', { special: 'uncanny' }),
  feat('vital_strike', '急所狙い', 'rogue', 4, '出目 19 でも会心になる。不意打ちのダメージがさらに +1d6。', { special: 'crit19' }),
  feat('shadow_step', '影歩き', 'rogue', 4, '〈隠密〉と〈軽業〉の判定が有利。', { mods: { skillAdv: ['stealth', 'acrobatics'] } }),
  feat('nimble_fingers', '神業の指', 'rogue', 6, '〈手先〉に +3。', { mods: { skills: { sleight: 3 } } }),

  feat('aimed_shot', 'ねらい撃ち', 'ranger', 1, '自分の番の最初の射撃が命中すると、ダメージ +1d6。', { special: 'aimed' }),
  feat('beast_friend', '獣の友', 'ranger', 2, '〈野外〉の判定が有利。', { mods: { skillAdv: ['survival'] } }),
  feat('double_shot', '二連射', 'ranger', 4, '攻撃の主行動で 2 回攻撃できる。', { special: 'extra_attack' }),
  feat('keen_eye', '鷹の目', 'ranger', 4, '〈知覚〉に +2、命中 +1。', { mods: { skills: { perception: 2 }, attack: 1 } }),
  feat('trailblazer', '先駆け', 'ranger', 6, '行動順の判定が有利。', { mods: { initiativeAdv: true } }),

  feat('potent_heal', '篤き祈り', 'cleric', 2, '回復の呪文の回復量に、自分のレベルを足す。', { special: 'potent_heal' }),
  feat('turn_undead', '退魔', 'cleric', 2, '不死の者への呪文ダメージが 2 倍になる。', { special: 'turn_undead' }),
  feat('sanctuary', '聖域の心得', 'cleric', 4, '防御値 +1、〈手当て〉に +2。', { mods: { def: 1, skills: { medicine: 2 } } }),
  feat('deep_faith', '深き信仰', 'cleric', 4, '最大 MP +4。', { mods: { maxMp: 4 } }),

  feat('arcane_recovery', '魔力の泉', 'mage', 2, '小休憩で MP が最大の半分まで戻る。', { special: 'recovery' }),
  feat('spell_power', '呪文強化', 'mage', 2, '呪文のダメージ +2。', { special: 'spell_power' }),
  feat('deep_well', '深き魔力', 'mage', 4, '最大 MP +4。', { mods: { maxMp: 4 } }),
  feat('scholar', '碩学', 'mage', 4, '〈知識〉〈魔法学〉〈調査〉に +2。', { mods: { skills: { lore: 2, arcana: 2, investigation: 2 } } }),

  feat('song_of_rest', '安らぎの歌', 'bard', 2, '小休憩のとき、同じ組の全員の回復に +1d6。', { special: 'song_of_rest' }),
  feat('silver_tongue', '銀の舌', 'bard', 2, '〈交渉〉の判定が有利。', { mods: { skillAdv: ['persuasion'] } }),
  feat('jack_of_trades', '器用貧乏', 'bard', 4, 'すべての技能に +1。', { mods: { skills: { athletics: 1, acrobatics: 1, stealth: 1, sleight: 1, lore: 1, arcana: 1, investigation: 1, perception: 1, insight: 1, medicine: 1, survival: 1, persuasion: 1 } } }),
  feat('encore', '尽きぬ調べ', 'bard', 4, '最大 MP +4。', { mods: { maxMp: 4 } }),

  feat('tough', '頑健', null, 2, 'レベルごとに最大 HP +1。', { mods: { hpPerLevel: 1 } }),
  feat('alert', '警戒', null, 2, '〈知覚〉に +2、行動順に +2。', { mods: { skills: { perception: 2 }, initiative: 2 } }),
  feat('iron_stomach', '鉄の胃袋', null, 2, '毒への抵抗が有利。小休憩の回復に +1d6。', { mods: { resist: ['poisoned'], shortRest: '1d6' } }),
  feat('steady', '不動心', null, 4, '恐怖・魅了・睡眠への抵抗が有利。', { mods: { resist: ['frightened', 'charmed', 'asleep'] } }),
  feat('weapon_master', '武芸', null, 6, '命中 +1、ダメージ +1。', { mods: { attack: 1, damage: 1 } }),
];
export const FEATS: Record<string, FeatDef> = Object.fromEntries(FEAT_LIST.map((f) => [f.id, f]));

export type SpellTarget = 'enemy' | 'enemies' | 'ally' | 'allies' | 'self' | 'none';

export interface SpellDef {
  id: string;
  name: string;
  cls: ClassId[];
  /** おぼえられるレベル */
  level: number;
  mp: number;
  target: SpellTarget;
  desc: string;
  /** 命中判定がいる（呪文の能力値 + 習熟 対 防御値） */
  attack?: boolean;
  damage?: string;
  /** 相手が抵抗する能力値（難易度 = 8 + 習熟 + 呪文の能力値） */
  save?: Ability;
  /** 抵抗に成功するとダメージ半分 */
  half?: boolean;
  /** 抵抗に失敗した相手（または味方）につける状態 */
  cond?: ConditionId;
  /** 回復量（呪文の能力値を足す） */
  heal?: string;
  cure?: ConditionId[];
  /** 不死の者にダメージ 2 倍 */
  holy?: boolean;
  /** 数字の効果がなく、使いみちは GM が裁く（戦闘の外で宣言に添える） */
  utility?: boolean;
}

export const SPELL_LIST: SpellDef[] = [
  { id: 'magic_missile', name: '魔法の矢', cls: ['mage'], level: 1, mp: 1, target: 'enemy', damage: '2d4+1', desc: '必ず当たる光の矢。2d4+1 + 知力のダメージ。' },
  { id: 'sleep_mist', name: '眠りの霧', cls: ['mage', 'bard'], level: 1, mp: 2, target: 'enemy', save: 'wis', cond: 'asleep', desc: '相手 1 体が判断で抵抗。失敗すると睡眠。' },
  { id: 'light', name: '灯火', cls: ['mage', 'cleric'], level: 1, mp: 0, target: 'none', utility: true, desc: '杖の先や小石に、松明ほどの明かりを灯す。' },
  { id: 'frost_lance', name: '氷の槍', cls: ['mage'], level: 1, mp: 2, target: 'enemy', attack: true, damage: '2d8', desc: '命中判定。2d8 + 知力のダメージ。' },
  { id: 'unlock', name: '開錠', cls: ['mage'], level: 2, mp: 2, target: 'none', utility: true, desc: '「困難」までの錠前を、判定なしで開ける。魔法で封じられた扉には GM が判定を求める。' },
  { id: 'web', name: '蜘蛛の糸', cls: ['mage'], level: 3, mp: 2, target: 'enemy', save: 'dex', cond: 'restrained', desc: '相手 1 体が敏捷で抵抗。失敗すると拘束。' },
  { id: 'fireball', name: '火球', cls: ['mage'], level: 5, mp: 3, target: 'enemies', damage: '4d6', save: 'dex', half: true, desc: '敵すべてに 4d6。敏捷の抵抗に成功した相手は半分。' },
  { id: 'detect_magic', name: '魔力感知', cls: ['mage', 'cleric', 'bard'], level: 1, mp: 1, target: 'none', utility: true, desc: '近くの魔法の気配と、その大まかな性質が分かる。' },

  { id: 'heal', name: '癒しの祈り', cls: ['cleric'], level: 1, mp: 1, target: 'ally', heal: '1d8', desc: '味方 1 人の HP を 1d8 + 判断だけ回復する。気絶から起こせる。' },
  { id: 'holy_light', name: '聖なる光', cls: ['cleric'], level: 1, mp: 1, target: 'enemy', attack: true, damage: '1d8', holy: true, desc: '命中判定。1d8 + 判断のダメージ。不死の者には 2 倍。' },
  { id: 'ward', name: '守りの加護', cls: ['cleric'], level: 1, mp: 1, target: 'ally', cond: 'warded', desc: '味方 1 人に加護（防御値 +2、3 ラウンド）。' },
  { id: 'purify', name: '浄化', cls: ['cleric'], level: 2, mp: 1, target: 'ally', cure: ['poisoned', 'frightened', 'blinded', 'charmed', 'burning'], desc: '味方 1 人の毒・恐怖・盲目・魅了・炎上を取りのぞく。' },
  { id: 'bless', name: '祝福', cls: ['cleric'], level: 3, mp: 2, target: 'allies', cond: 'inspired', desc: '味方すべてに鼓舞（次の攻撃か判定に +1d4）。' },
  { id: 'great_heal', name: '大いなる癒し', cls: ['cleric'], level: 5, mp: 3, target: 'ally', heal: '3d8', desc: '味方 1 人の HP を 3d8 + 判断だけ回復する。' },

  { id: 'inspire', name: '鼓舞の歌', cls: ['bard'], level: 1, mp: 1, target: 'ally', cond: 'inspired', desc: '味方 1 人に鼓舞（次の攻撃か判定に +1d4）。' },
  { id: 'discord', name: '不協和音', cls: ['bard'], level: 1, mp: 1, target: 'enemy', damage: '1d6', save: 'wis', cond: 'frightened', desc: '耳を裂く音で 1d6 + 魅力のダメージ。判断の抵抗に失敗すると恐怖。' },
  { id: 'soothing_tune', name: '癒しの調べ', cls: ['bard'], level: 2, mp: 2, target: 'allies', heal: '1d4', desc: '味方すべての HP を 1d4 + 魅力だけ回復する。' },
  { id: 'beguile', name: '惑わしの言葉', cls: ['bard'], level: 3, mp: 2, target: 'enemy', save: 'wis', cond: 'charmed', desc: '相手 1 体が判断で抵抗。失敗すると魅了（1 ラウンド行動できない）。戦闘の外では、相手の態度をやわらげる。' },
];
export const SPELLS: Record<string, SpellDef> = Object.fromEntries(SPELL_LIST.map((s) => [s.id, s]));
