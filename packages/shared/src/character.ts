// 冒険者（PC）のシートと、そこから決まる数字。サーバと画面で同じ答えになるよう、ここで計算する。
import {
  ABILITIES, ABILITY_MAX, ABILITY_MIN, ABILITY_POINTS, MAX_LEVEL, SKILLS, SKILL_IDS, profBonus, xpToNext,
  type Ability, type ConditionId, type SkillId,
} from './rules/core.ts';
import { CLASSES, FEATS, FEAT_LIST, ORIGINS, SPELL_LIST, type ClassId, type FeatDef, type Mods, type OriginId, type SpellDef } from './rules/classes.ts';
import { BAG_SLOTS, ITEMS, type Buff, type ItemStack } from './rules/items.ts';

export const NAME_MAX = 16;
export const MAX_CHARACTERS = 6;
/** 肖像の数。0〜3 は顔の見える絵、4〜7 は顔の見えない絵（兜・頭巾・後ろ姿・影） */
export const PORTRAITS_PER_CLASS = 8;

export interface Equip {
  weapon: string | null;
  armor: string | null;
  shield: boolean;
  /** 装飾品（2 つまで） */
  acc: string[];
}

export interface Sheet {
  id: string;
  ownerId: string;
  ownerName: string;
  name: string;
  origin: OriginId;
  cls: ClassId;
  level: number;
  /** いまのレベルになってから貯めた冒険点 */
  xp: number;
  abilities: Record<Ability, number>;
  /** 習熟している技能 */
  skills: SkillId[];
  feats: string[];
  spells: string[];
  gold: number;
  items: ItemStack[];
  /** 踊る大鍋亭の預かり棚に置いた品（冒険には持っていかない） */
  stash?: ItemStack[];
  equip: Equip;
  /** 肖像（クラスごとに 0〜3） */
  portrait: number;
  /** 終えたシナリオの題 */
  titles: string[];
  /** home: 踊る大鍋亭にいる／away: 冒険中（留守）／dead: 墓地 */
  status: 'home' | 'away' | 'dead';
  saveId: string | null;
  /** 出発前に食べた献立（次の冒険の最初の大休憩まで効く） */
  meal: string | null;
  /** レベルアップでまだえらんでいないもの */
  pending: { feats: number; abilities: number; spells: number };
  /** 墓碑銘（死亡したとき） */
  epitaph?: string;
  /** 形見をもう譲ったか（死者 1 人につき 1 つ） */
  heirloomGiven?: boolean;
}

/** PC を作るときに画面から送るもの */
export interface CharacterDraft {
  name: string;
  origin: OriginId;
  cls: ClassId;
  abilities: Record<Ability, number>;
  /** クラスの得意技能のほかにえらぶ技能（2 つ。人間は 3 つ） */
  skills: SkillId[];
  portrait: number;
}

export const freeSkillCount = (origin: OriginId) => (ORIGINS[origin]?.extraSkill ? 3 : 2);

/** 割りふりが決まりどおりか。だめなら理由を返す */
export function validateDraft(d: CharacterDraft): string | null {
  if (!d.name.trim()) return '名を入れてください';
  if ([...d.name.trim()].length > NAME_MAX) return `名は ${NAME_MAX} 文字までです`;
  if (!ORIGINS[d.origin]) return '生まれを選んでください';
  const cls = CLASSES[d.cls];
  if (!cls) return 'クラスを選んでください';
  let sum = 0;
  let negatives = 0;
  for (const a of ABILITIES) {
    const v = d.abilities?.[a];
    if (!Number.isInteger(v) || v! < ABILITY_MIN || v! > ABILITY_MAX) return '能力値は −1 から +3 までです';
    sum += v!;
    if (v! < 0) negatives++;
  }
  if (negatives > 1) return '−1 にできる能力値は 1 つだけです';
  if (sum !== ABILITY_POINTS) return `能力値の合計を +${ABILITY_POINTS} にしてください（いま ${sum >= 0 ? '+' : ''}${sum}）`;
  const want = freeSkillCount(d.origin);
  const picked = [...new Set(d.skills ?? [])].filter((s) => SKILL_IDS.includes(s) && !cls.skills.includes(s));
  if (picked.length !== want) return `技能を ${want} つ選んでください（クラスの得意技能のほかに）`;
  return null;
}

/** いま効いている補正をすべて集める（生まれ・特技・装飾品・武器・食事） */
export function collectMods(sheet: Sheet, buff: Buff | null = null): Mods[] {
  const out: Mods[] = [];
  const o = ORIGINS[sheet.origin]?.mods;
  if (o) out.push(o);
  for (const f of sheet.feats) if (FEATS[f]?.mods) out.push(FEATS[f]!.mods!);
  for (const id of sheet.equip.acc) if (ITEMS[id]?.mods) out.push(ITEMS[id]!.mods!);
  const w = sheet.equip.weapon ? ITEMS[sheet.equip.weapon] : null;
  if (w?.mods) out.push(w.mods);
  if (buff) out.push(buff.mods);
  return out;
}

const sum = (mods: Mods[], f: (m: Mods) => number | undefined) => mods.reduce((n, m) => n + (f(m) ?? 0), 0);

export interface Derived {
  maxHp: number;
  maxMp: number;
  def: number;
  prof: number;
  /** 武器での攻撃 */
  attack: { name: string; bonus: number; die: string; dmg: number; ranged: boolean; ability: Ability };
  /** 呪文の命中の修正値と、相手が抵抗するときの難易度 */
  spellAttack: number;
  spellDc: number;
  initiative: number;
  initiativeAdv: boolean;
  skills: Record<SkillId, { bonus: number; proficient: boolean; adv: boolean; dis: boolean }>;
  resist: ConditionId[];
  shortRest: string[];
  damageBonus: number;
}

export function derive(sheet: Sheet, buff: Buff | null = null): Derived {
  const cls = CLASSES[sheet.cls];
  const mods = collectMods(sheet, buff);
  const ab = sheet.abilities;
  const prof = profBonus(sheet.level);
  const maxHp = Math.max(1, cls.hp + ab.con + (sheet.level - 1) * (cls.hpPerLevel + ab.con) + sum(mods, (m) => m.maxHp) + sheet.level * sum(mods, (m) => m.hpPerLevel));
  const maxMp = cls.casting ? Math.max(0, sheet.level * 2 + ab[cls.casting] + sum(mods, (m) => m.maxMp)) : 0;

  const armor = sheet.equip.armor ? ITEMS[sheet.equip.armor]?.armor : undefined;
  const def = 10 + (armor?.bonus ?? 0) + (armor?.heavy ? 0 : ab.dex) + (sheet.equip.shield ? 2 : 0) + sum(mods, (m) => m.def);

  const wItem = sheet.equip.weapon ? ITEMS[sheet.equip.weapon] : undefined;
  const w = wItem?.weapon ?? { die: '1d2' };
  const useDex = !!w.ranged || (!!w.finesse && ab.dex > ab.str);
  const ability: Ability = useDex ? 'dex' : 'str';
  const dmgAll = sum(mods, (m) => m.damage);
  const attack = {
    name: wItem?.name ?? '素手',
    bonus: ab[ability] + prof + (w.attack ?? 0) + sum(mods, (m) => m.attack),
    die: w.die,
    dmg: ab[ability] + (w.damage ?? 0) + dmgAll,
    ranged: !!w.ranged,
    ability,
  };

  const cast = cls.casting ? ab[cls.casting] : 0;
  const skills = {} as Derived['skills'];
  for (const id of SKILL_IDS) {
    const proficient = sheet.skills.includes(id);
    skills[id] = {
      bonus: ab[SKILLS[id].ability] + (proficient ? prof : 0) + sum(mods, (m) => m.skills?.[id]),
      proficient,
      adv: mods.some((m) => m.skillAdv?.includes(id)),
      dis: id === 'stealth' && !!armor?.stealthDis,
    };
  }
  return {
    maxHp, maxMp, def, prof, attack,
    spellAttack: cast + prof,
    spellDc: 8 + prof + cast,
    initiative: ab.dex + sum(mods, (m) => m.initiative),
    initiativeAdv: mods.some((m) => m.initiativeAdv),
    skills,
    resist: [...new Set(mods.flatMap((m) => m.resist ?? []))],
    shortRest: mods.map((m) => m.shortRest).filter((s): s is string => !!s),
    damageBonus: dmgAll,
  };
}

export const hasSpecial = (sheet: Sheet, special: NonNullable<FeatDef['special']>) => sheet.feats.some((f) => FEATS[f]?.special === special);

/** いまえらべる特技（まだ持っていないもの） */
export function availableFeats(sheet: Sheet): FeatDef[] {
  return FEAT_LIST.filter((f) => (f.cls === null || f.cls === sheet.cls) && f.level <= sheet.level && f.level > 1 && !sheet.feats.includes(f.id));
}

/** いまおぼえられる呪文 */
export function availableSpells(sheet: Sheet): SpellDef[] {
  return SPELL_LIST.filter((s) => s.cls.includes(sheet.cls) && s.level <= sheet.level && !sheet.spells.includes(s.id));
}

/** 冒険点を足し、上がれるだけレベルを上げる。上がったレベルの数を返す */
export function gainXp(sheet: Sheet, xp: number): number {
  let ups = 0;
  sheet.xp += Math.max(0, Math.round(xp));
  while (sheet.level < MAX_LEVEL && sheet.xp >= xpToNext(sheet.level)) {
    sheet.xp -= xpToNext(sheet.level);
    sheet.level++;
    ups++;
    if (sheet.level % 2 === 0) sheet.pending.feats++;
    if (sheet.level % 3 === 0) sheet.pending.abilities++;
    if (CLASSES[sheet.cls].casting) sheet.pending.spells++;
  }
  if (sheet.level >= MAX_LEVEL) sheet.xp = 0;
  return ups;
}

/**
 * 同じ品のはんぱな束を、1 つにまとめる（「霊薬 ×2」と「霊薬 ×1」→「霊薬 ×3」）。
 * 使ったり渡したりして束がばらけても、欄をむだに使わないようにする。名前つきの品（物語の品など）はまとめない。変えたら true
 */
export function tidyItems(items: ItemStack[]): boolean {
  let changed = false;
  for (let i = 0; i < items.length; i++) {
    const a = items[i]!;
    const max = ITEMS[a.itemId]?.stack ?? 1;
    if (a.name || a.note || max <= 1) continue;
    for (let j = items.length - 1; j > i && a.qty < max; j--) {
      const b = items[j]!;
      if (b.itemId !== a.itemId || b.name || b.note) continue;
      const move = Math.min(max - a.qty, b.qty);
      a.qty += move;
      b.qty -= move;
      changed = true;
      if (b.qty <= 0) items.splice(j, 1);
    }
  }
  return changed;
}

/**
 * 荷袋にあと何個入るか（欄の空きは見ない）。重ねられる品は 1 束まで（霊薬なら 3 つ）。
 * 重ねられない品と、名前つきの物語の品にはかぎりがない
 */
export function bagRoom(items: ItemStack[], itemId: string): number {
  const max = ITEMS[itemId]?.stack ?? 1;
  if (max <= 1) return Infinity;
  const have = items.filter((s) => s.itemId === itemId && !s.name).reduce((n, s) => n + s.qty, 0);
  return Math.max(0, max - have);
}

/** 「回復の霊薬は 3 つまでしか持てません」 */
export const bagLimitText = (itemId: string) => `${ITEMS[itemId]?.name ?? 'その品'}は ${ITEMS[itemId]?.stack ?? 1} つまでしか持てません`;

/** 荷袋に足す。入りきらない・1 束をこえるなら false（何も変えない） */
export function addItem(items: ItemStack[], itemId: string, qty = 1, name?: string, note?: string): boolean {
  const def = ITEMS[itemId];
  const stackMax = def?.stack ?? 1;
  if (def && !name && bagRoom(items, itemId) < qty) return false;
  const next = items.map((s) => ({ ...s }));
  let left = qty;
  if (def && !name) {
    for (const s of next) {
      if (left <= 0) break;
      if (s.itemId === itemId && !s.name && s.qty < stackMax) {
        const put = Math.min(left, stackMax - s.qty);
        s.qty += put;
        left -= put;
      }
    }
  }
  while (left > 0) {
    if (next.length >= BAG_SLOTS) return false;
    const put = Math.min(left, stackMax);
    next.push({ itemId, qty: put, ...(name ? { name } : {}), ...(note ? { note } : {}) });
    left -= put;
  }
  items.splice(0, items.length, ...next);
  return true;
}

/** 持ち物から減らす。足りなければ false */
export function removeItem(items: ItemStack[], itemId: string, qty = 1): boolean {
  const have = items.filter((s) => s.itemId === itemId && !s.name).reduce((n, s) => n + s.qty, 0);
  if (have < qty) return false;
  let left = qty;
  for (let i = items.length - 1; i >= 0 && left > 0; i--) {
    const s = items[i]!;
    if (s.itemId !== itemId || s.name) continue;
    const take = Math.min(left, s.qty);
    s.qty -= take;
    left -= take;
    if (s.qty <= 0) items.splice(i, 1);
  }
  return true;
}

export const countItem = (items: ItemStack[], itemId: string) => items.filter((s) => s.itemId === itemId && !s.name).reduce((n, s) => n + s.qty, 0);

/** 新しい PC のシートを作る（下書きは validateDraft を通っていること） */
export function newSheet(id: string, ownerId: string, ownerName: string, d: CharacterDraft): Sheet {
  const cls = CLASSES[d.cls];
  const items: ItemStack[] = [];
  for (const [itemId, qty] of cls.gear.items) addItem(items, itemId, qty);
  return {
    id, ownerId, ownerName,
    name: [...d.name.trim()].slice(0, NAME_MAX).join(''),
    origin: d.origin, cls: d.cls, level: 1, xp: 0,
    abilities: { ...d.abilities },
    skills: [...new Set([...cls.skills, ...d.skills])],
    feats: [...cls.feats], spells: [...cls.spells],
    gold: 30, items,
    equip: { weapon: cls.gear.weapon, armor: cls.gear.armor, shield: cls.gear.shield, acc: [] },
    portrait: Math.min(PORTRAITS_PER_CLASS - 1, Math.max(0, Math.round(d.portrait) || 0)),
    titles: [], status: 'home', saveId: null, meal: null,
    pending: { feats: 0, abilities: 0, spells: 0 },
  };
}

/** 装備できるか。できなければ理由 */
export function canEquip(sheet: Sheet, itemId: string): string | null {
  const def = ITEMS[itemId];
  if (!def) return 'その品は装備できません';
  if (def.armor) {
    if (def.armor.heavy && !CLASSES[sheet.cls].heavy) return `${CLASSES[sheet.cls].name}は重い鎧を着られません`;
    if (def.armor.minStr !== undefined && sheet.abilities.str < def.armor.minStr) return `筋力 +${def.armor.minStr} 以上が要ります`;
    return null;
  }
  if (def.weapon || def.kind === 'shield' || def.accessory) return null;
  return 'その品は装備できません';
}
