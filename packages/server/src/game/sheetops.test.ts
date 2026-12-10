import { expect, test } from 'vitest';
import { sheetOf } from '../test/helpers.ts';
import { applyShop, applyStash } from './sheetops.ts';

test('預かり所: 束のうち 1 つだけ預け、1 つずつ引きだせる', () => {
  const sheet = sheetOf('fighter', 'pc1');
  sheet.items = [{ itemId: 'potion', qty: 3 }];
  sheet.stash = [];
  expect(applyStash(sheet, { op: 'put', index: 0, qty: 1 })).toBeNull();
  expect(sheet.items).toEqual([{ itemId: 'potion', qty: 2 }]);
  expect(sheet.stash).toEqual([{ itemId: 'potion', qty: 1 }]);
  // もう 1 つ預けると、棚の同じ束にまとまる
  expect(applyStash(sheet, { op: 'put', index: 0, qty: 1 })).toBeNull();
  expect(sheet.stash).toEqual([{ itemId: 'potion', qty: 2 }]);
  expect(applyStash(sheet, { op: 'take', index: 0, qty: 1 })).toBeNull();
  expect(sheet.items).toEqual([{ itemId: 'potion', qty: 2 }]);
  expect(sheet.stash).toEqual([{ itemId: 'potion', qty: 1 }]);
  // 数を書かなければ束ごと
  expect(applyStash(sheet, { op: 'put', index: 0 })).toBeNull();
  expect(sheet.items).toEqual([]);
  expect(sheet.stash).toEqual([{ itemId: 'potion', qty: 3 }]);
  // 持っている数より多くは動かせない
  expect(applyStash(sheet, { op: 'take', index: 0, qty: 4 })).toMatch(/数が正しくありません/);
  expect(applyStash(sheet, { op: 'take', index: 0, qty: 0 })).toMatch(/数が正しくありません/);
  expect(sheet.stash).toEqual([{ itemId: 'potion', qty: 3 }]);
});

test('荷袋: ばらけた束は 1 つにまとまる。名前つきの品と、束にならない品はそのまま', async () => {
  const { tidyItems } = await import('@trpg-kagaribi/shared');
  const items = [
    { itemId: 'potion', qty: 2 }, { itemId: 'rope', qty: 1 }, { itemId: 'potion', qty: 2 }, { itemId: 'root', qty: 1 },
    { itemId: 'potion', qty: 1 }, { itemId: 'root', qty: 3 }, { itemId: 'root', qty: 1, name: '光る根' }, { itemId: 'rope', qty: 1 },
  ];
  expect(tidyItems(items)).toBe(true);
  expect(items).toEqual([
    { itemId: 'potion', qty: 3 }, { itemId: 'rope', qty: 1 }, { itemId: 'potion', qty: 2 }, { itemId: 'root', qty: 4 },
    { itemId: 'root', qty: 1, name: '光る根' }, { itemId: 'rope', qty: 1 },
  ]);
  expect(tidyItems(items)).toBe(false);
});

test('同じ品は 1 束まで: 店でも預かり棚からでも、束をこえては持てない', () => {
  const sheet = sheetOf('fighter', 'pc1', 'o1');
  sheet.gold = 1000;
  sheet.items = [{ itemId: 'potion', qty: 2 }];
  sheet.stash = [{ itemId: 'potion', qty: 3 }];
  expect(applyShop(sheet, { op: 'buy', itemId: 'potion', qty: 2 })).toBe('回復の霊薬は 3 つまでしか持てません');
  expect(sheet.gold).toBe(1000);
  expect(applyShop(sheet, { op: 'buy', itemId: 'potion', qty: 1 })).toBeNull();
  expect(applyStash(sheet, { op: 'take', index: 0, qty: 1 })).toBe('回復の霊薬は 3 つまでしか持てません');
  expect(sheet.stash).toEqual([{ itemId: 'potion', qty: 3 }]);
  // 預かり棚には、いくつでも置ける
  expect(applyStash(sheet, { op: 'put', index: 0 })).toBeNull();
  expect(sheet.stash.reduce((n, s) => n + s.qty, 0)).toBe(6);
});
