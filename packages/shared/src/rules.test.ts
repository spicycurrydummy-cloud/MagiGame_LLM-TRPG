import { expect, test } from 'vitest';
import {
  ABILITIES, CLASS_IDS, CLASSES, FEAT_LIST, ITEMS, MEALS, MONSTERS, MONSTER_LIST, RECIPES, SPELLS, addItem, availableFeats, bagRoom, combineEdge, derive, encounterBudget,
  fillEncounter, findRecipe, gainXp, glossary, mealsOfDay, newSheet, removeItem, rollD20, rollDice, validateDraft, xpToNext, type CharacterDraft,
} from './index.ts';

const base: CharacterDraft = { name: 'アル', origin: 'elf', cls: 'fighter', abilities: { str: 3, dex: 1, con: 2, int: -1, wis: 1, cha: 0 }, skills: ['survival', 'medicine'], portrait: 0 };

test('能力値の割りふり: 合計 +6、上限 +3、−1 は 1 つだけ', () => {
  expect(validateDraft(base)).toBeNull();
  expect(validateDraft({ ...base, abilities: { ...base.abilities, cha: 1 } })).toMatch(/合計/);
  expect(validateDraft({ ...base, abilities: { str: 4, dex: 1, con: 1, int: 0, wis: 0, cha: 0 } })).toMatch(/−1 から \+3/);
  expect(validateDraft({ ...base, abilities: { str: 3, dex: 3, con: 2, int: -1, wis: -1, cha: 0 } })).toMatch(/1 つだけ/);
});

test('技能: クラスの得意のほかに 2 つ（人間は 3 つ）', () => {
  expect(validateDraft({ ...base, skills: ['survival'] })).toMatch(/2 つ/);
  expect(validateDraft({ ...base, skills: ['athletics', 'survival'] })).toMatch(/2 つ/); // 運動は戦士の得意なので数えない
  expect(validateDraft({ ...base, origin: 'human', skills: ['survival', 'medicine'] })).toMatch(/3 つ/);
  expect(validateDraft({ ...base, origin: 'human', skills: ['survival', 'medicine', 'lore'] })).toBeNull();
});

test('シートから決まる数字', () => {
  const s = newSheet('a', 'o', 'O', base);
  const d = derive(s);
  expect(d.maxHp).toBe(12 + 2); // 戦士 12 + 耐久 2
  expect(d.def).toBe(10 + 4 + 2); // 鎖帷子は敏捷を足さない + 盾
  expect(d.attack).toMatchObject({ bonus: 3 + 2, die: '1d8', dmg: 3, ranged: false });
  expect(d.skills.athletics).toMatchObject({ bonus: 5, proficient: true });
  expect(d.skills.perception.bonus).toBe(1 + 2 + 1); // 判断 + 習熟 + エルフの夜目
  expect(d.skills.stealth.dis).toBe(true); // 鎖帷子
  expect(d.maxMp).toBe(0);
  const mage = newSheet('m', 'o', 'O', { ...base, cls: 'mage', abilities: { str: -1, dex: 2, con: 1, int: 3, wis: 1, cha: 0 }, skills: ['investigation', 'perception'] });
  expect(derive(mage)).toMatchObject({ maxHp: 8, maxMp: 5, spellDc: 13, spellAttack: 5 });
  // 食事の効果
  expect(derive(s, { name: '骨つき肉', desc: '', mods: { maxHp: 5 } }).maxHp).toBe(19);
});

test('冒険点とレベルアップ', () => {
  const s = newSheet('a', 'o', 'O', { ...base, cls: 'cleric', skills: ['lore', 'persuasion'] });
  expect(xpToNext(1)).toBe(3);
  expect(gainXp(s, 3)).toBe(1);
  expect(s).toMatchObject({ level: 2, xp: 0, pending: { feats: 1, abilities: 0, spells: 1 } });
  expect(gainXp(s, 6 + 9)).toBe(2);
  expect(s.level).toBe(4);
  expect(s.pending).toMatchObject({ feats: 2, abilities: 1, spells: 3 });
  expect(availableFeats(s).every((f) => f.cls === null || f.cls === 'cleric')).toBe(true);
  expect(derive(s).maxHp).toBe(9 + 2 + 3 * (5 + 2));
});

test('持ち物: 重ねられる数と 10 枠', () => {
  const bag: Array<{ itemId: string; qty: number }> = [];
  // 同じ品は 1 束まで。こえるぶんは、1 つも入らない
  expect(addItem(bag, 'potion', 4)).toBe(false);
  expect(bag).toEqual([]);
  expect(addItem(bag, 'potion', 2)).toBe(true);
  expect(bagRoom(bag, 'potion')).toBe(1);
  expect(addItem(bag, 'potion', 2)).toBe(false);
  expect(addItem(bag, 'potion', 1)).toBe(true);
  expect(bag).toEqual([{ itemId: 'potion', qty: 3 }]);
  expect(bagRoom(bag, 'potion')).toBe(0);
  expect(removeItem(bag, 'potion', 1)).toBe(true);
  expect(bag).toEqual([{ itemId: 'potion', qty: 2 }]);
  expect(removeItem(bag, 'potion', 3)).toBe(false);
  // すでに 1 束をこえて持っている者からは取りあげないが、増やせもしない
  const old = [{ itemId: 'potion', qty: 3 }, { itemId: 'potion', qty: 2 }];
  expect(addItem(old, 'potion', 1)).toBe(false);
  expect(old.length).toBe(2);
  // 重ねられない品にはかぎりがない
  expect(bagRoom(bag, 'rope')).toBe(Infinity);
  for (let i = 0; i < 9; i++) expect(addItem(bag, 'rope', 1)).toBe(true);
  expect(addItem(bag, 'rope', 1)).toBe(false);
  expect(bag.length).toBe(10);
});

test('サイコロ', () => {
  const max = () => 0.999;
  expect(rollDice('2d6+3', max).total).toBe(15);
  expect(rollDice('1d8', max, true).dice).toEqual([8, 8]);
  expect(rollDice('3', max).total).toBe(3);
  const seq = [0.0, 0.95];
  let i = 0;
  const r = rollD20(2, 'adv', () => seq[i++]!);
  expect(r).toMatchObject({ die: 20, dice: [1, 20], total: 22, crit: true });
  expect(combineEdge('adv', 'dis')).toBe('none');
  expect(combineEdge('adv', null, 'adv')).toBe('adv');
});

test('敵の数は予算におさまる', () => {
  const budget = encounterBudget(4, 1, 1, false);
  expect(budget).toBe(2);
  const ids = fillEncounter(['goblin', 'goblin_archer'], budget);
  expect(ids.length).toBe(4);
  expect(ids.reduce((n, id) => n + MONSTERS[id]!.power, 0)).toBeLessThanOrEqual(budget);
  expect(fillEncounter(['ogre'], 1)).toEqual(['ogre']); // 最低 1 体
  expect(fillEncounter(['giant_rat'], 100).length).toBe(8); // 最大 8 体
});

test('データのつじつま: 参照している id がすべてある', () => {
  for (const c of CLASS_IDS) {
    const d = CLASSES[c];
    expect(ITEMS[d.gear.weapon]).toBeTruthy();
    if (d.gear.armor) expect(ITEMS[d.gear.armor]).toBeTruthy();
    for (const [id] of d.gear.items) expect(ITEMS[id]).toBeTruthy();
    for (const s of d.spells) expect(SPELLS[s]?.cls).toContain(c);
    // Lv10 までに 5 回えらぶので、えらべる特技が 5 つ以上いる
    expect(FEAT_LIST.filter((f) => (f.cls === c || f.cls === null) && f.level > 1).length).toBeGreaterThanOrEqual(5);
  }
  for (const r of RECIPES) for (const i of r.ingredients) expect(ITEMS[i]?.kind).toBe('ingredient');
  for (const m of MONSTER_LIST) if (m.drop) expect(ITEMS[m.drop]?.kind).toBe('ingredient');
  expect(findRecipe('root', 'meat')?.id).toBe('hunter_stew');
  expect(mealsOfDay(20000).length).toBeGreaterThanOrEqual(4);
  expect(new Set(MEALS.map((m) => m.id)).size).toBe(MEALS.length);
  const keys = glossary().map((e) => e.key);
  expect(new Set(keys).size).toBe(keys.length);
  expect(ABILITIES.length).toBe(6);
});
