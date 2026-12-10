// 敵の図鑑。GM は id でえらび、名前と見た目だけを言いかえられる。数字はここのまま。
import type { Ability, ConditionId } from './core.ts';

export type Temper = 'nearest' | 'weakest' | 'caster';

export interface MonsterDef {
  id: string;
  name: string;
  /** 強さ（敵の予算で数える重さ） */
  power: number;
  hp: number;
  def: number;
  /** 命中の修正値 */
  atk: number;
  dmg: string;
  /** 抵抗の判定の修正値（どの能力値でも共通） */
  save: number;
  /** 行動順の修正値 */
  init: number;
  ranged?: boolean;
  /** だれをねらうか: 近い相手（前衛）／弱った相手／呪文使い */
  temper: Temper;
  kind: 'beast' | 'humanoid' | 'undead' | 'monster' | 'construct' | 'dragon';
  /** 特別な攻撃。使う確率（0〜1）で通常攻撃の代わりに使う */
  special?: {
    name: string;
    chance: number;
    /** 全員をねらう */
    all?: boolean;
    damage?: string;
    /** 相手が抵抗する能力値と難易度。成功でダメージ半分・状態なし */
    save?: Ability;
    dc?: number;
    cond?: ConditionId;
  };
  /** 倒すと落とすことがある食材 */
  drop?: string;
  desc: string;
}

const M = (d: MonsterDef): MonsterDef => d;

export const MONSTER_LIST: MonsterDef[] = [
  M({ id: 'giant_rat', name: '大鼠', power: 0.25, hp: 5, def: 11, atk: 3, dmg: '1d4+1', save: 0, init: 2, temper: 'nearest', kind: 'beast', desc: '猫ほどもある鼠。群れで地下にはびこる。' }),
  M({ id: 'bat_swarm', name: '吸血蝙蝠の群れ', power: 0.5, hp: 9, def: 12, atk: 4, dmg: '1d6', save: 1, init: 3, temper: 'weakest', kind: 'beast', desc: '闇の天井から降りそそぐ羽音。' }),
  M({ id: 'goblin', name: 'ゴブリン', power: 0.5, hp: 7, def: 13, atk: 4, dmg: '1d6+1', save: 0, init: 2, temper: 'weakest', kind: 'humanoid', desc: '小ずるい緑の小鬼。数をたのみ、弱った者をねらう。' }),
  M({ id: 'goblin_archer', name: 'ゴブリンの射手', power: 0.5, hp: 6, def: 12, atk: 4, dmg: '1d6+1', save: 0, init: 2, ranged: true, temper: 'caster', kind: 'humanoid', desc: '物陰から粗末な弓を引く小鬼。' }),
  M({ id: 'bandit', name: '野盗', power: 0.5, hp: 9, def: 12, atk: 3, dmg: '1d8+1', save: 0, init: 1, temper: 'nearest', kind: 'humanoid', desc: '街道で旅人をおそう、食いつめ者。金で話がつくこともある。' }),
  M({ id: 'skeleton', name: '骸骨兵', power: 0.5, hp: 10, def: 13, atk: 4, dmg: '1d6+2', save: 0, init: 2, temper: 'nearest', kind: 'undead', desc: '古い鎧をまとった白骨。命じられたまま動く。' }),
  M({ id: 'wolf', name: '森狼', power: 0.5, hp: 9, def: 12, atk: 4, dmg: '1d6+2', save: 1, init: 3, temper: 'weakest', kind: 'beast', drop: 'meat', special: { name: '引き倒し', chance: 0.3, damage: '1d6+2', save: 'str', dc: 11, cond: 'prone' }, desc: '群れで獲物を囲む灰色の狼。' }),
  M({ id: 'boar', name: '牙猪', power: 0.5, hp: 11, def: 11, atk: 3, dmg: '1d8+2', save: 1, init: 0, temper: 'nearest', kind: 'beast', drop: 'meat', desc: '怒ると見さかいなく突っこむ。肉は絶品。' }),
  M({ id: 'giant_spider', name: '大蜘蛛', power: 1, hp: 16, def: 13, atk: 5, dmg: '1d8+2', save: 1, init: 3, temper: 'weakest', kind: 'beast', special: { name: '毒牙', chance: 0.4, damage: '1d8+2', save: 'con', dc: 12, cond: 'poisoned' }, desc: '巣にかかった獲物に毒牙を立てる。' }),
  M({ id: 'zombie', name: '動く屍', power: 0.5, hp: 15, def: 9, atk: 3, dmg: '1d6+1', save: 1, init: -2, temper: 'nearest', kind: 'undead', desc: 'のろいが、なかなか倒れない。' }),
  M({ id: 'cultist', name: '邪教の徒', power: 0.5, hp: 9, def: 12, atk: 3, dmg: '1d6+1', save: 1, init: 1, temper: 'nearest', kind: 'humanoid', desc: '頭巾の奥で祈りをつぶやく狂信者。' }),
  M({ id: 'slime', name: '粘液塊', power: 1, hp: 22, def: 8, atk: 4, dmg: '1d8+1', save: 2, init: -3, temper: 'nearest', kind: 'monster', drop: 'mushroom', desc: '天井からしたたる、酸の塊。' }),
  M({ id: 'orc', name: 'オーク', power: 1, hp: 15, def: 13, atk: 5, dmg: '1d12+3', save: 1, init: 1, temper: 'nearest', kind: 'humanoid', desc: '大斧を振るう荒くれ。正面からの力くらべを好む。' }),
  M({ id: 'bandit_captain', name: '野盗の頭', power: 2, hp: 32, def: 15, atk: 5, dmg: '1d8+3', save: 2, init: 3, temper: 'caster', kind: 'humanoid', special: { name: '二段斬り', chance: 0.4, damage: '2d8+3' }, desc: '手下を束ねる古強者。引きどきを知っている。' }),
  M({ id: 'dark_acolyte', name: '闇の祭司', power: 2, hp: 24, def: 13, atk: 5, dmg: '2d6', save: 3, init: 1, ranged: true, temper: 'weakest', kind: 'humanoid', special: { name: '恐怖の呪言', chance: 0.35, all: true, save: 'wis', dc: 13, cond: 'frightened' }, desc: '後ろから呪いを投げる。まっ先に倒したい相手。' }),
  M({ id: 'ghoul', name: '食屍鬼', power: 1, hp: 18, def: 12, atk: 4, dmg: '2d4+2', save: 1, init: 2, temper: 'weakest', kind: 'undead', special: { name: '麻痺の爪', chance: 0.3, damage: '2d4+2', save: 'con', dc: 11, cond: 'restrained' }, desc: '墓をあばく、飢えた屍。' }),
  M({ id: 'harpy', name: 'ハーピー', power: 1, hp: 16, def: 12, atk: 4, dmg: '2d4+1', save: 1, init: 2, ranged: true, temper: 'caster', kind: 'monster', drop: 'egg', special: { name: '惑わしの歌', chance: 0.3, save: 'wis', dc: 12, cond: 'charmed' }, desc: '崖に巣をかける翼の魔物。歌で獲物を呼ぶ。' }),
  M({ id: 'giant_toad', name: '大蝦蟇', power: 1, hp: 20, def: 11, atk: 4, dmg: '1d10+2', save: 1, init: 1, temper: 'nearest', kind: 'beast', drop: 'meat', special: { name: '舌で絡める', chance: 0.3, save: 'str', dc: 12, cond: 'restrained' }, desc: '沼にひそむ、牛ほどの蝦蟇。' }),
  M({ id: 'river_pike', name: '人喰い大魚', power: 1, hp: 17, def: 12, atk: 5, dmg: '1d10+2', save: 1, init: 3, temper: 'weakest', kind: 'beast', drop: 'fish', desc: '浅瀬に入った足をねらう、川の主。' }),
  M({ id: 'ogre', name: 'オーガ', power: 2, hp: 45, def: 11, atk: 6, dmg: '2d8+4', save: 2, init: -1, temper: 'nearest', kind: 'monster', special: { name: 'なぎ払い', chance: 0.25, all: true, damage: '1d8+4', save: 'dex', dc: 12 }, desc: '丸太を棍棒にする人食い鬼。腹が減っている。' }),
  M({ id: 'living_armor', name: '動く鎧', power: 2, hp: 33, def: 17, atk: 5, dmg: '1d10+3', save: 2, init: 0, temper: 'nearest', kind: 'construct', desc: '主を失っても、持ち場を守りつづける。' }),
  M({ id: 'wight', name: '塚人', power: 3, hp: 45, def: 14, atk: 6, dmg: '1d10+3', save: 3, init: 2, temper: 'weakest', kind: 'undead', special: { name: '生気吸い', chance: 0.35, damage: '2d6+3', save: 'con', dc: 13, cond: 'frightened' }, desc: '古塚に眠っていた王の成れの果て。' }),
  M({ id: 'minotaur', name: 'ミノタウロス', power: 3, hp: 60, def: 14, atk: 7, dmg: '2d10+4', save: 3, init: 0, temper: 'nearest', kind: 'monster', drop: 'meat', special: { name: '突進', chance: 0.3, damage: '2d10+4', save: 'str', dc: 14, cond: 'prone' }, desc: '迷宮の番をする牛頭の巨人。' }),
  M({ id: 'owlbear', name: '梟熊', power: 3, hp: 55, def: 13, atk: 7, dmg: '2d8+5', save: 3, init: 1, temper: 'weakest', kind: 'beast', drop: 'egg', desc: '梟の頭に熊の体。縄張りに入った者を許さない。' }),
  M({ id: 'gargoyle', name: 'ガーゴイル', power: 2, hp: 40, def: 15, atk: 5, dmg: '2d6+2', save: 2, init: 1, temper: 'caster', kind: 'construct', desc: '石像のふりをして、頭上から襲いかかる。' }),
  M({ id: 'basilisk', name: 'バジリスク', power: 3, hp: 48, def: 15, atk: 6, dmg: '2d6+3', save: 3, init: -1, temper: 'nearest', kind: 'monster', special: { name: '石化のまなざし', chance: 0.3, save: 'con', dc: 13, cond: 'restrained' }, desc: '見つめた者の手足を石に変える蜥蜴。' }),
  M({ id: 'necromancer', name: '死霊術師', power: 4, hp: 50, def: 13, atk: 7, dmg: '3d6', save: 4, init: 2, ranged: true, temper: 'weakest', kind: 'humanoid', special: { name: '枯死の波', chance: 0.35, all: true, damage: '3d6', save: 'con', dc: 14, cond: 'poisoned' }, desc: '死者を兵に変える、禁じられた術の使い手。' }),
  M({ id: 'troll', name: 'トロル', power: 5, hp: 84, def: 15, atk: 7, dmg: '2d8+5', save: 4, init: 1, temper: 'nearest', kind: 'monster', special: { name: 'かみ裂き', chance: 0.3, damage: '3d8+5' }, desc: '傷がみるみるふさがる巨体。火を嫌う。' }),
  M({ id: 'wyvern', name: 'ワイバーン', power: 6, hp: 110, def: 14, atk: 8, dmg: '2d10+5', save: 4, init: 2, temper: 'weakest', kind: 'dragon', drop: 'egg', special: { name: '尾の毒針', chance: 0.35, damage: '2d8+5', save: 'con', dc: 15, cond: 'poisoned' }, desc: '翼ある竜の眷属。尾に毒針を持つ。' }),
  M({ id: 'young_dragon', name: '若き赤竜', power: 10, hp: 178, def: 18, atk: 10, dmg: '2d10+6', save: 6, init: 2, temper: 'weakest', kind: 'dragon', drop: 'pepper', special: { name: '炎の息', chance: 0.3, all: true, damage: '8d6', save: 'dex', dc: 17, cond: 'burning' }, desc: '財宝の山に身を横たえる、炎の主。話は通じるが、気は短い。' }),
];
export const MONSTERS: Record<string, MonsterDef> = Object.fromEntries(MONSTER_LIST.map((m) => [m.id, m]));

/**
 * 敵の数を、予算に合うように決める。
 * 予算 = 人数 × 平均レベル × 0.5 × 危険度の係数（ボス戦は 1.5 倍）。
 * えらばれた種類を 1 体ずつ順に足していき、予算を超える手前で止める。最低 1 体、最大 8 体。
 */
export function fillEncounter(kinds: string[], budget: number): string[] {
  const defs = kinds.map((k) => MONSTERS[k]).filter((m): m is MonsterDef => !!m);
  if (defs.length === 0) return [];
  // 強い順にならべ、主役（いちばん強い種類）から 1 体入れる
  defs.sort((a, b) => b.power - a.power);
  const out: string[] = [];
  let left = budget;
  for (let guard = 0; guard < 32 && out.length < 8; guard++) {
    const d = defs[guard % defs.length]!;
    if (d.power <= left || out.length === 0) {
      out.push(d.id);
      left -= d.power;
    } else if (defs.every((x) => x.power > left)) {
      break;
    }
  }
  return out;
}

export function encounterBudget(players: number, avgLevel: number, dangerCoef: number, boss: boolean): number {
  return Math.max(0.5, players * avgLevel * 0.5 * dangerCoef * (boss ? 1.5 : 1));
}
