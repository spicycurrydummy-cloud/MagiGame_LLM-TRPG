// 品物のカタログ・宿の献立・野営の料理。
// 数字の効果がある品は、ここにあるものだけ。GM は名前を言いかえられるが、効果は変えられない。
import type { ConditionId } from './core.ts';
import type { Mods } from './classes.ts';

export type ItemKind = 'weapon' | 'armor' | 'shield' | 'consumable' | 'tool' | 'magic' | 'food' | 'ingredient';

export interface ItemDef {
  id: string;
  name: string;
  kind: ItemKind;
  /** 買値（金貨）。売値は半分。0 は店にならばない */
  price: number;
  desc: string;
  weapon?: { die: string; twoHanded?: boolean; finesse?: boolean; ranged?: boolean; attack?: number; damage?: number };
  armor?: { bonus: number; heavy?: boolean; stealthDis?: boolean; minStr?: number };
  /** 使うと起きること（消耗品） */
  use?: {
    heal?: string;
    mp?: string;
    cure?: ConditionId[];
    /** 敵 1 体に投げる */
    damage?: string;
    cond?: ConditionId;
    /** 小休憩で食べると回復に足す */
    restHeal?: string;
  };
  /** 身につけているあいだの補正（魔法の品・装飾品） */
  mods?: Mods;
  /** 装飾品として身につける（2 つまで） */
  accessory?: boolean;
  /** 1 枠に重ねられる数 */
  stack?: number;
}

const I = (d: ItemDef): ItemDef => d;

export const ITEM_LIST: ItemDef[] = [
  // 武器
  I({ id: 'dagger', name: '短剣', kind: 'weapon', price: 5, desc: '1d4。軽く、敏捷でも振るえる。', weapon: { die: '1d4', finesse: true } }),
  I({ id: 'staff', name: '樫の杖', kind: 'weapon', price: 5, desc: '1d4。魔術師の旅の友。', weapon: { die: '1d4' } }),
  I({ id: 'shortsword', name: '小剣', kind: 'weapon', price: 15, desc: '1d6。軽く、敏捷でも振るえる。', weapon: { die: '1d6', finesse: true } }),
  I({ id: 'rapier', name: '細剣', kind: 'weapon', price: 25, desc: '1d8。敏捷でも振るえる突きの剣。', weapon: { die: '1d8', finesse: true } }),
  I({ id: 'mace', name: '戦棍', kind: 'weapon', price: 15, desc: '1d6。片手の打撃武器。', weapon: { die: '1d6' } }),
  I({ id: 'longsword', name: '長剣', kind: 'weapon', price: 30, desc: '1d8。片手で扱える剣。', weapon: { die: '1d8' } }),
  I({ id: 'battleaxe', name: '戦斧', kind: 'weapon', price: 30, desc: '1d8。片手の斧。', weapon: { die: '1d8' } }),
  I({ id: 'greatsword', name: '大剣', kind: 'weapon', price: 60, desc: '1d12。両手持ち。盾は持てない。', weapon: { die: '1d12', twoHanded: true } }),
  I({ id: 'greataxe', name: '大斧', kind: 'weapon', price: 60, desc: '1d12。両手持ち。盾は持てない。', weapon: { die: '1d12', twoHanded: true } }),
  I({ id: 'bow', name: '長弓', kind: 'weapon', price: 40, desc: '1d8。後衛から後衛を射抜ける。両手持ち。', weapon: { die: '1d8', ranged: true, twoHanded: true, finesse: true } }),
  I({ id: 'sling', name: '投石紐', kind: 'weapon', price: 5, desc: '1d4。片手で使える飛び道具。', weapon: { die: '1d4', ranged: true, finesse: true } }),
  // 防具
  I({ id: 'leather', name: '革鎧', kind: 'armor', price: 20, desc: '防御 +2。', armor: { bonus: 2 } }),
  I({ id: 'chain', name: '鎖帷子', kind: 'armor', price: 75, desc: '防御 +4。重い鎧（敏捷を足さない）。〈隠密〉が不利。', armor: { bonus: 4, heavy: true, stealthDis: true } }),
  I({ id: 'plate', name: '板金鎧', kind: 'armor', price: 400, desc: '防御 +6。重い鎧。〈隠密〉が不利。筋力 +2 以上が要る。', armor: { bonus: 6, heavy: true, stealthDis: true, minStr: 2 } }),
  I({ id: 'shield', name: '盾', kind: 'shield', price: 15, desc: '防御 +2。片手がふさがる。' }),
  // 消耗品
  I({ id: 'potion', name: '回復の霊薬', kind: 'consumable', price: 25, desc: 'HP を 2d4+2 回復する。小行動で飲める。', use: { heal: '2d4+2' }, stack: 3 }),
  I({ id: 'great_potion', name: '上級回復の霊薬', kind: 'consumable', price: 100, desc: 'HP を 4d4+4 回復する。', use: { heal: '4d4+4' }, stack: 3 }),
  I({ id: 'mana_potion', name: '魔力の水薬', kind: 'consumable', price: 40, desc: 'MP を 1d4+2 回復する。', use: { mp: '1d4+2' }, stack: 3 }),
  I({ id: 'antidote', name: '解毒薬', kind: 'consumable', price: 15, desc: '毒を取りのぞく。', use: { cure: ['poisoned'] }, stack: 3 }),
  I({ id: 'smelling_salts', name: '気つけ薬', kind: 'consumable', price: 15, desc: '恐怖・睡眠・魅了を取りのぞく。', use: { cure: ['frightened', 'asleep', 'charmed'] }, stack: 3 }),
  I({ id: 'fire_flask', name: '火炎瓶', kind: 'consumable', price: 30, desc: '敵 1 体に投げる。2d6 のダメージと炎上。', use: { damage: '2d6', cond: 'burning' }, stack: 3 }),
  I({ id: 'flash_powder', name: '閃光粉', kind: 'consumable', price: 30, desc: '敵 1 体に投げる。盲目にする。', use: { cond: 'blinded' }, stack: 3 }),
  I({ id: 'holy_water', name: '聖水', kind: 'consumable', price: 25, desc: '敵 1 体に投げる。2d6 のダメージ（不死の者には 2 倍）。', use: { damage: '2d6' }, stack: 3 }),
  // 道具（数字の効果はなく、あると GM が判定を有利にしたり、不可能を可能にしたりする）
  I({ id: 'thieves_tools', name: '盗賊の七つ道具', kind: 'tool', price: 25, desc: '錠前と罠に挑むための道具。なければ〈手先〉が不利。' }),
  I({ id: 'rope', name: '麻縄', kind: 'tool', price: 5, desc: '15 メートルの丈夫な縄。' }),
  I({ id: 'torch', name: '松明', kind: 'tool', price: 1, desc: '1 時間ほど燃える明かり。', stack: 5 }),
  I({ id: 'crowbar', name: '鉄梃', kind: 'tool', price: 5, desc: '扉や箱をこじ開ける。' }),
  I({ id: 'climbing_kit', name: '登攀具', kind: 'tool', price: 20, desc: '鉤と楔。崖や壁に挑める。' }),
  I({ id: 'healers_kit', name: '薬師の鞄', kind: 'tool', price: 20, desc: '包帯と軟膏。〈手当て〉に +2。', mods: { skills: { medicine: 2 } }, accessory: true }),
  I({ id: 'cook_set', name: '旅の鍋一式', kind: 'tool', price: 15, desc: '鍋と塩と香辛料。野営の料理の判定に +2。' }),
  // 魔法の品（店では買えない）
  I({ id: 'sword_plus1', name: '銀の長剣', kind: 'magic', price: 0, desc: '1d8。命中 +1、ダメージ +1 の魔法の剣。', weapon: { die: '1d8', attack: 1, damage: 1 } }),
  I({ id: 'dagger_plus1', name: '影の短剣', kind: 'magic', price: 0, desc: '1d4。命中 +1、ダメージ +1。敏捷でも振るえる。', weapon: { die: '1d4', finesse: true, attack: 1, damage: 1 } }),
  I({ id: 'bow_plus1', name: '風鳴りの弓', kind: 'magic', price: 0, desc: '1d8。命中 +1、ダメージ +1 の魔法の弓。', weapon: { die: '1d8', ranged: true, twoHanded: true, finesse: true, attack: 1, damage: 1 } }),
  I({ id: 'staff_plus1', name: '星見の杖', kind: 'magic', price: 0, desc: '1d4。最大 MP +3。', weapon: { die: '1d4' }, mods: { maxMp: 3 } }),
  I({ id: 'ring_protection', name: '守りの指輪', kind: 'magic', price: 0, desc: '防御値 +1。', mods: { def: 1 }, accessory: true }),
  I({ id: 'boots_swift', name: '俊足の長靴', kind: 'magic', price: 0, desc: '行動順の判定が有利。〈軽業〉に +2。', mods: { initiativeAdv: true, skills: { acrobatics: 2 } }, accessory: true }),
  I({ id: 'cloak_shadow', name: '宵闇の外套', kind: 'magic', price: 0, desc: '〈隠密〉の判定が有利。', mods: { skillAdv: ['stealth'] }, accessory: true }),
  I({ id: 'circlet_wisdom', name: '賢者の額冠', kind: 'magic', price: 0, desc: '〈知識〉〈魔法学〉に +2。', mods: { skills: { lore: 2, arcana: 2 } }, accessory: true }),
  I({ id: 'amulet_vitality', name: '生命の護符', kind: 'magic', price: 0, desc: '最大 HP +8。', mods: { maxHp: 8 }, accessory: true }),
  I({ id: 'belt_giant', name: '巨人の帯', kind: 'magic', price: 0, desc: '〈運動〉に +3、近接のダメージ +1。', mods: { skills: { athletics: 3 }, damage: 1 }, accessory: true }),
  I({ id: 'charm_tongue', name: '甘言の耳飾り', kind: 'magic', price: 0, desc: '〈交渉〉〈看破〉に +2。', mods: { skills: { persuasion: 2, insight: 2 } }, accessory: true }),
  I({ id: 'spoon_plenty', name: '満腹の匙', kind: 'magic', price: 0, desc: 'かき混ぜるだけで味がととのう。野営の料理が必ず成功する。', accessory: true }),
  // 携帯食
  I({ id: 'ration', name: '干し肉と堅パン', kind: 'food', price: 2, desc: '小休憩で食べると、回復に +1d6。', use: { restHeal: '1d6' }, stack: 3 }),
  I({ id: 'cheese', name: '山羊の熟成チーズ', kind: 'food', price: 4, desc: '小休憩で食べると、回復に +1d8。', use: { restHeal: '1d8' }, stack: 3 }),
  I({ id: 'honey_cake', name: '蜂蜜の焼き菓子', kind: 'food', price: 6, desc: '小休憩で食べると、回復に +1d6、MP も 1 戻る。', use: { restHeal: '1d6', mp: '1' }, stack: 3 }),
  // 食材
  I({ id: 'meat', name: '獣肉', kind: 'ingredient', price: 6, desc: '猪や鹿の赤身。焼いても煮ても力になる。', stack: 5 }),
  I({ id: 'mushroom', name: '森茸', kind: 'ingredient', price: 4, desc: '香り高い森のきのこ。', stack: 5 }),
  I({ id: 'fish', name: '川魚', kind: 'ingredient', price: 5, desc: '銀の鱗の川魚。身がしまっている。', stack: 5 }),
  I({ id: 'herb', name: '香草', kind: 'ingredient', price: 3, desc: '臭みを消し、気を鎮める野の草。', stack: 5 }),
  I({ id: 'root', name: '根菜', kind: 'ingredient', price: 2, desc: '土のついた蕪と人参。腹もちがよい。', stack: 5 }),
  I({ id: 'egg', name: '大鳥の卵', kind: 'ingredient', price: 12, desc: '両手に余る、めずらしい卵。', stack: 5 }),
  I({ id: 'pepper', name: '竜唐辛子', kind: 'ingredient', price: 10, desc: '火を噴くほど辛い、赤い実。', stack: 5 }),
];
export const ITEMS: Record<string, ItemDef> = Object.fromEntries(ITEM_LIST.map((i) => [i.id, i]));

/** 持ち物の 1 枠。itemId が 'story' のものは、数字の効果のない「物語の品」 */
export interface ItemStack {
  itemId: string;
  qty: number;
  /** GM が言いかえた名前（物語の品はこれが名前） */
  name?: string;
  note?: string;
}
export const BAG_SLOTS = 10;
/** 踊る大鍋亭の預かり棚（冒険者ごと）に置ける数 */
export const STASH_SLOTS = 20;
export const STORY_ITEM = 'story';
export const itemName = (s: ItemStack) => s.name ?? ITEMS[s.itemId]?.name ?? '謎の品';

/** 食事の効果。1 人に 1 つまで（あとから食べたほうが残る） */
export interface Buff {
  name: string;
  desc: string;
  mods: Mods;
}

export interface MealDef {
  id: string;
  name: string;
  price: number;
  /** 見た目・におい・味 */
  flavor: string;
  effect: string;
  mods: Mods;
}

/** 踊る大鍋亭の献立。日がわりで 6 品がならぶ。効果は最初の大休憩まで */
export const MEALS: MealDef[] = [
  { id: 'roast', name: '骨つき肉のあぶり焼き', price: 20, flavor: '炉の上で脂を滴らせる、拳ふたつ分の骨つき肉。岩塩と黒胡椒だけで食わせる。', effect: '最大 HP +5', mods: { maxHp: 5 } },
  { id: 'stew', name: '森茸と麦の煮こみ', price: 10, flavor: '木の椀になみなみと。茸の出汁を吸った大麦が、匙を立てても倒れない。', effect: '毒への抵抗が有利', mods: { resist: ['poisoned'] } },
  { id: 'trout', name: '川魚の香草づつみ', price: 12, flavor: '蕗の葉をひらくと、湯気と香草の匂い。白い身がほろりと骨から外れる。', effect: '〈知覚〉+2', mods: { skills: { perception: 2 } } },
  { id: 'mead', name: '蜂蜜酒と焼き林檎', price: 12, flavor: '琥珀の酒に、蜜をかけて焼いた林檎。舌がなめらかになる。', effect: '〈交渉〉+2', mods: { skills: { persuasion: 2 } } },
  { id: 'hotpot', name: '竜唐辛子の辛鍋', price: 18, flavor: '真っ赤に煮えたつ鉄鍋。ひと口で汗が噴き、目が冴える。', effect: '行動順の判定が有利', mods: { initiativeAdv: true } },
  { id: 'pie', name: '猪と根菜の包み焼き', price: 15, flavor: '黄金色の皮を割ると、肉汁と根菜がこぼれ出す。腹の底から力が湧く。', effect: '〈運動〉+2、ダメージ +1', mods: { skills: { athletics: 2 }, damage: 1 } },
  { id: 'omelet', name: '大鳥の卵のふわふわ焼き', price: 25, flavor: '大皿からはみ出す黄色い山。バターの香りに、隣の卓の手が止まる。', effect: '最大 HP +3、最大 MP +2', mods: { maxHp: 3, maxMp: 2 } },
  { id: 'soup', name: '賢者の薬草汁', price: 10, flavor: '緑がかった澄んだ汁。苦いが、頭の霧が晴れる。', effect: '〈知識〉〈魔法学〉〈調査〉+1', mods: { skills: { lore: 1, arcana: 1, investigation: 1 } } },
  { id: 'sausage', name: '腸詰めの盛り合わせと黒麦酒', price: 14, flavor: '皮のはじける腸詰めが五種。泡の立つ黒麦酒で流しこむ。', effect: '恐怖への抵抗が有利、命中 +1', mods: { resist: ['frightened'], attack: 1 } },
  { id: 'bread', name: '焼きたての田舎パンと山羊乳', price: 5, flavor: '厚い皮を裂くと湯気。山羊の乳は冷たく、ほのかに甘い。', effect: '小休憩の回復 +1d6', mods: { shortRest: '1d6' } },
  { id: 'eel', name: '沼鰻の串焼き', price: 16, flavor: '甘辛いたれが炭に落ちて煙を上げる。皮はぱりぱり、身はとろり。', effect: '〈隠密〉〈軽業〉+2', mods: { skills: { stealth: 2, acrobatics: 2 } } },
  { id: 'feast', name: '冒険者の大皿', price: 30, flavor: '肉、魚、腸詰め、揚げ芋、チーズ。卓の半分を埋める山盛り。', effect: '最大 HP +8', mods: { maxHp: 8 } },
];

/** その日にならぶ 6 品（日付で決まる） */
export function mealsOfDay(day: number): MealDef[] {
  const out: MealDef[] = [];
  for (let i = 0; i < 6; i++) out.push(MEALS[(day * 5 + i * 7) % MEALS.length]!);
  return [...new Set(out)];
}

export interface RecipeDef {
  id: string;
  name: string;
  ingredients: [string, string];
  flavor: string;
  effect: string;
  mods: Mods;
  /** 大成功のときの効果 */
  greatEffect: string;
  greatMods: Mods;
}

/** 野営の料理。食材 2 つで 1 品。効果は次の大休憩まで、同じ組の全員に */
export const RECIPES: RecipeDef[] = [
  { id: 'hunter_stew', name: '狩人の煮こみ', ingredients: ['meat', 'root'], flavor: '獣肉と根菜を、焚き火でことこと。', effect: '最大 HP +4', mods: { maxHp: 4 }, greatEffect: '最大 HP +8', greatMods: { maxHp: 8 } },
  { id: 'herb_grill', name: '獣肉の香草焼き', ingredients: ['meat', 'herb'], flavor: '香草をすりこんだ肉を、枝に刺して炙る。', effect: 'ダメージ +1', mods: { damage: 1 }, greatEffect: '命中 +1、ダメージ +1', greatMods: { attack: 1, damage: 1 } },
  { id: 'fish_soup', name: '川魚の澄まし汁', ingredients: ['fish', 'herb'], flavor: '骨から取った出汁に、香草をひと束。', effect: '〈知覚〉〈看破〉+1', mods: { skills: { perception: 1, insight: 1 } }, greatEffect: '〈知覚〉〈看破〉+2', greatMods: { skills: { perception: 2, insight: 2 } } },
  { id: 'mushroom_saute', name: '森茸の炒めもの', ingredients: ['mushroom', 'herb'], flavor: '鍋肌で音を立てる茸。香りが夜気に溶ける。', effect: '最大 MP +2', mods: { maxMp: 2 }, greatEffect: '最大 MP +4', greatMods: { maxMp: 4 } },
  { id: 'forest_pot', name: '森の寄せ鍋', ingredients: ['mushroom', 'root'], flavor: '茸と根菜がくたくたになるまで煮た、やさしい鍋。', effect: '毒への抵抗が有利', mods: { resist: ['poisoned'] }, greatEffect: '毒・恐怖への抵抗が有利', greatMods: { resist: ['poisoned', 'frightened'] } },
  { id: 'fisher_roast', name: '川魚と根菜の石焼き', ingredients: ['fish', 'root'], flavor: '焼けた石の上で、魚の皮が音を立てる。', effect: '防御値 +1', mods: { def: 1 }, greatEffect: '防御値 +1、最大 HP +3', greatMods: { def: 1, maxHp: 3 } },
  { id: 'giant_omelet', name: '大鳥の卵のオムレツ', ingredients: ['egg', 'mushroom'], flavor: '鍋からあふれそうな卵に、茸をたっぷり。', effect: '最大 HP +3、最大 MP +2', mods: { maxHp: 3, maxMp: 2 }, greatEffect: '最大 HP +6、最大 MP +3', greatMods: { maxHp: 6, maxMp: 3 } },
  { id: 'dragon_grill', name: '竜唐辛子の激辛焼き', ingredients: ['pepper', 'meat'], flavor: '赤い実をまぶした肉。煙だけで目にしみる。', effect: '行動順の判定が有利', mods: { initiativeAdv: true }, greatEffect: '行動順が有利、命中 +1', greatMods: { initiativeAdv: true, attack: 1 } },
  { id: 'fire_fish', name: '川魚の辛味煮', ingredients: ['pepper', 'fish'], flavor: '赤い煮汁に白い身。汗が止まらない。', effect: '恐怖・睡眠への抵抗が有利', mods: { resist: ['frightened', 'asleep'] }, greatEffect: '恐怖・睡眠・魅了への抵抗が有利', greatMods: { resist: ['frightened', 'asleep', 'charmed'] } },
  { id: 'egg_soup', name: '卵と香草のとろみ汁', ingredients: ['egg', 'herb'], flavor: '黄色い卵の花が咲く、とろりとした汁。', effect: '小休憩の回復 +1d6', mods: { shortRest: '1d6' }, greatEffect: '小休憩の回復 +2d6', greatMods: { shortRest: '2d6' } },
];

export function findRecipe(a: string, b: string): RecipeDef | null {
  return RECIPES.find((r) => (r.ingredients[0] === a && r.ingredients[1] === b) || (r.ingredients[0] === b && r.ingredients[1] === a)) ?? null;
}

/** 店にならぶ品 */
export const SHOP_ITEMS = ITEM_LIST.filter((i) => i.price > 0);
export const sellPrice = (i: ItemDef) => Math.floor(i.price / 2);
