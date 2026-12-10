import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { loadScenarios } from './library.ts';
import { PREMADE } from './premade.ts';

const base = {
  title: '試しの一本', blurb: 'あらすじ', stage: '試しの村', length: 'short', truth: '真相', success: '成功', failure: '失敗',
  scenes: [{ title: '始まり', place: '村', goal: '依頼を受ける', exits: '森へ向かう', opening: '村の広場。', enemies: ['goblin'] }],
};
const shelfOf = (folders: Record<string, unknown>) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-'));
  for (const [name, body] of Object.entries(folders)) {
    fs.mkdirSync(path.join(root, name));
    fs.writeFileSync(path.join(root, name, 'scenario.json'), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return { root, shelf: loadScenarios(root) };
};

test('定番の 3 本が棚から読める', () => {
  expect(PREMADE.map((s) => s.card.id)).toEqual(['premade-sewer', 'premade-feast', 'premade-barrow']);
  expect(PREMADE.every((s) => s.card.cover)).toBe(true);
});

test('フォルダを置くだけで並ぶ。id と場面の id は省ける', () => {
  const { shelf } = shelfOf({ 'my-quest': base });
  expect(shelf.errors).toEqual([]);
  expect(shelf.scenarios[0]!.card).toMatchObject({ id: 'my-quest', premade: true, danger: 2 });
  expect(shelf.scenarios[0]!.scenes[0]).toMatchObject({ id: 's1', chapter: 1, boss: false, safe: false, clues: [] });
});

test('読めないものは棚に並べず、わけを残す', () => {
  const { shelf } = shelfOf({
    a: base,
    b: { ...base, scenes: [{ ...base.scenes[0], enemies: ['space_dragon'] }] },
    c: '{ こわれた',
    d: { ...base, id: 'a' },
    e: { ...base, truth: 'あ'.repeat(5000) },
    _draft: '下書きは読まない',
  });
  expect(shelf.scenarios.map((s) => s.card.id)).toEqual(['a']);
  expect(shelf.errors.map((e) => e.folder)).toEqual(['b', 'c', 'd', 'e']);
  expect(shelf.errors[0]!.reason).toContain('space_dragon');
});
