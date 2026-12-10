// シートへの操作（レベルアップの選択・装備・買い物）。踊る大鍋亭（REST）と冒険中（WebSocket）の両方で使う。
// どれも、できなければ理由の文を返し、シートは変えない。
import {
  ABILITIES, BAG_SLOTS, FEATS, ITEMS, SPELLS, STASH_SLOTS, addItem, bagLimitText, bagRoom, availableFeats, availableSpells, canEquip, sellPrice,
  type EquipOp, type LevelUpChoice, type Sheet, type ShopOp, type StashOp,
} from '@trpg-kagaribi/shared';

const ABILITY_CAP = 5;

export function applyLevelUp(sheet: Sheet, choice: LevelUpChoice): string | null {
  if ('feat' in choice) {
    if (sheet.pending.feats <= 0) return 'いま選べる特技はありません';
    if (!FEATS[choice.feat] || !availableFeats(sheet).some((f) => f.id === choice.feat)) return 'その特技は選べません';
    sheet.feats.push(choice.feat);
    sheet.pending.feats--;
    return null;
  }
  if ('ability' in choice) {
    if (sheet.pending.abilities <= 0) return 'いま上げられる能力値はありません';
    if (!ABILITIES.includes(choice.ability)) return 'その能力値はありません';
    if (sheet.abilities[choice.ability] >= ABILITY_CAP) return `能力値は +${ABILITY_CAP} までです`;
    sheet.abilities[choice.ability]++;
    sheet.pending.abilities--;
    return null;
  }
  if ('spell' in choice) {
    if (sheet.pending.spells <= 0) return 'いま覚えられる呪文はありません';
    if (!SPELLS[choice.spell] || !availableSpells(sheet).some((s) => s.id === choice.spell)) return 'その呪文は覚えられません';
    sheet.spells.push(choice.spell);
    sheet.pending.spells--;
    return null;
  }
  return '選択が正しくありません';
}

export function applyEquip(sheet: Sheet, op: EquipOp): string | null {
  const bag = sheet.items;
  const put = (itemId: string) => addItem(bag, itemId, 1);
  if (op.op === 'equip') {
    const stack = bag[op.index];
    if (!stack || stack.name) return 'その品は装備できません';
    const def = ITEMS[stack.itemId];
    const err = canEquip(sheet, stack.itemId);
    if (!def || err) return err ?? 'その品は装備できません';
    // 先に持ち物から 1 つ取り出し、外した品を戻す
    const take = () => {
      stack.qty--;
      if (stack.qty <= 0) bag.splice(bag.indexOf(stack), 1);
    };
    if (def.weapon) {
      take();
      const old = sheet.equip.weapon;
      sheet.equip.weapon = def.id;
      if (old) put(old);
      if (def.weapon.twoHanded && sheet.equip.shield) {
        sheet.equip.shield = false;
        put('shield');
      }
    } else if (def.armor) {
      take();
      const old = sheet.equip.armor;
      sheet.equip.armor = def.id;
      if (old) put(old);
    } else if (def.kind === 'shield') {
      if (sheet.equip.shield) return '盾はもう持っています';
      const w = sheet.equip.weapon ? ITEMS[sheet.equip.weapon]?.weapon : undefined;
      if (w?.twoHanded) return '両手持ちの武器を構えているあいだは、盾を持てません';
      take();
      sheet.equip.shield = true;
    } else if (def.accessory) {
      if (sheet.equip.acc.includes(def.id)) return '同じ装飾品は 1 つまでです';
      if (sheet.equip.acc.length >= 2) return '装飾品は 2 つまでです。先にどれかを外してください';
      take();
      sheet.equip.acc.push(def.id);
    }
    return null;
  }
  if (bag.length >= BAG_SLOTS) return '持ち物がいっぱいで、外した品をしまえません';
  if (op.slot === 'weapon' && sheet.equip.weapon) {
    put(sheet.equip.weapon);
    sheet.equip.weapon = null;
  } else if (op.slot === 'armor' && sheet.equip.armor) {
    put(sheet.equip.armor);
    sheet.equip.armor = null;
  } else if (op.slot === 'shield' && sheet.equip.shield) {
    put('shield');
    sheet.equip.shield = false;
  } else if (op.slot === 'acc' && op.itemId && sheet.equip.acc.includes(op.itemId)) {
    put(op.itemId);
    sheet.equip.acc = sheet.equip.acc.filter((x) => x !== op.itemId);
  } else {
    return '外す品がありません';
  }
  return null;
}

export function applyShop(sheet: Sheet, op: ShopOp): string | null {
  const qty = Math.min(20, Math.max(1, Math.round(Number(op.qty)) || 1));
  if (op.op === 'buy') {
    const def = ITEMS[op.itemId];
    if (!def || def.price <= 0) return 'その品は店にありません';
    if (sheet.gold < def.price * qty) return '金貨が足りません';
    if (bagRoom(sheet.items, def.id) < qty) return bagLimitText(def.id);
    if (!addItem(sheet.items, def.id, qty)) return '持ち物がいっぱいです';
    sheet.gold -= def.price * qty;
    return null;
  }
  const stack = sheet.items[op.index];
  const def = stack ? ITEMS[stack.itemId] : undefined;
  if (!stack || !def || stack.name) return 'その品は売れません';
  const n = Math.min(qty, stack.qty);
  // 魔法の品は値がつかないので、まとめて 50 金貨で引きとる
  sheet.gold += (def.price > 0 ? sellPrice(def) : 50) * n;
  stack.qty -= n;
  if (stack.qty <= 0) sheet.items.splice(op.index, 1);
  return null;
}

/** 預かり棚との出し入れ。束ごと、または数を決めて動かす。同じ品の束があればまとめる */
export function applyStash(sheet: Sheet, op: StashOp): string | null {
  if (op?.op !== 'put' && op?.op !== 'take') return '入力が正しくありません';
  const stash = (sheet.stash ??= []);
  const [from, to, cap, full] = op.op === 'put'
    ? [sheet.items, stash, STASH_SLOTS, '預かり棚がいっぱいです'] as const
    : [stash, sheet.items, BAG_SLOTS, '持ち物がいっぱいです'] as const;
  const stack = from[op.index];
  if (!stack) return 'その品はありません';
  const next = to.map((s) => ({ ...s }));
  // 動かす数。書かなければ束ごと
  const count = op.qty === undefined ? stack.qty : Math.floor(Number(op.qty));
  if (!Number.isFinite(count) || count < 1 || count > stack.qty) return '数が正しくありません';
  if (op.op === 'take' && !stack.name && bagRoom(to, stack.itemId) < count) return bagLimitText(stack.itemId);
  let left = count;
  const stackMax = ITEMS[stack.itemId]?.stack ?? 1;
  if (!stack.name) {
    for (const s of next) {
      if (left <= 0) break;
      if (s.itemId === stack.itemId && !s.name && s.qty < stackMax) {
        const put = Math.min(left, stackMax - s.qty);
        s.qty += put;
        left -= put;
      }
    }
  }
  if (left > 0) {
    if (next.length >= cap) return full;
    next.push({ ...stack, qty: left });
  }
  to.splice(0, to.length, ...next);
  if (count === stack.qty) from.splice(op.index, 1);
  else stack.qty -= count;
  return null;
}
