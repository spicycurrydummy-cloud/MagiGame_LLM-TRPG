import { MONSTERS, derive, type LogEntry } from '@trpg-kagaribi/shared';
import { expect, test } from 'vitest';
import { PREMADE } from '../scenario/premade.ts';
import { fixed, seeded, sheetOf } from '../test/helpers.ts';
import { beginFree, currentId, enemyMoraleBreak, finishCombat, outcome, pcAction, pcId, pickEnemies, resolveFree, startCombat, step, type Env, type FreeRuling } from './combat.ts';
import { createSave } from './session.ts';
import type { Group } from './state.ts';

function setup(danger: 1 | 2 | 3, rng = seeded(1), classes: Array<Parameters<typeof sheetOf>[0]> = ['fighter', 'mage']) {
  const save = createSave(PREMADE[0]!, danger, classes.map((c, i) => sheetOf(c, `pc${i + 1}`)), []);
  const logs: LogEntry[] = [];
  const env: Env = { save, rng, log: (groupId, kind, text, extra) => logs.push({ id: logs.length + 1, groupId, kind, text, ...extra }) };
  const g: Group = save.groups[0]!;
  return { save, env, g, logs };
}

/** PC の入力待ちになるまで進める */
function run(env: Env, g: Group) {
  for (let i = 0; i < 100; i++) {
    const r = step(env, g);
    if (r.kind !== 'auto') return r;
  }
  throw new Error('終わらない');
}

test('強すぎる敵は、予算におさまる敵に差しかえる', () => {
  expect(pickEnemies(['young_dragon'], 1, false).every((id) => MONSTERS[id]!.power <= 1)).toBe(true);
  // 山場は主 1 体 + 取り巻き
  const boss = pickEnemies(['bandit_captain', 'giant_rat'], 3, true);
  expect(boss[0]).toBe('bandit_captain');
  expect(boss.filter((x) => x === 'bandit_captain').length).toBe(1);
  expect(boss.length).toBeGreaterThan(1);
});

test('戦闘が始まり、PC の番で入力を待つ', () => {
  const { env, g, save } = setup(1);
  expect(startCombat(env, g, ['giant_rat'], '影喰いの鼠', false)).toBe(true);
  const c = g.combat!;
  expect(c.enemies.length).toBeGreaterThanOrEqual(1);
  expect(c.enemies[0]!.name).toContain('影喰いの鼠');
  expect(save.bestiary).toContain('giant_rat');
  const r = run(env, g);
  expect(r.kind).toBe('wait');
  expect(currentId(c)!.startsWith('pc:')).toBe(true);
});

test('出目 20 は会心、近接は後衛から届かない', () => {
  const { env, g, save } = setup(1, fixed(20));
  startCombat(env, g, ['goblin'], '', false);
  run(env, g);
  const c = g.combat!;
  const mage = save.pcs.pc2!;
  const fighter = save.pcs.pc1!;
  // 魔術師は後衛。杖では殴れない
  if (currentId(c) === pcId('pc2')) {
    expect(pcAction(env, g, 'pc2', { a: 'attack', target: c.enemies[0]!.id })).toMatch(/後衛/);
    expect(mage.zone).toBe('back');
    pcAction(env, g, 'pc2', { a: 'defend' });
    run(env, g);
  }
  expect(currentId(c)).toBe(pcId('pc1'));
  const before = c.enemies[0]!.hp;
  expect(pcAction(env, g, 'pc1', { a: 'attack', target: c.enemies[0]!.id })).toBeNull();
  // 出目がすべて最大: 会心で 1d8 が 2 個 = 16、+ 筋力 2
  expect(before - c.enemies[0]!.hp).toBe(Math.min(before, 18));
  expect(fighter.hp).toBeGreaterThan(0);
});

test('敵をすべて倒すと勝ち。戦利品が配られ、戦闘が片づく', () => {
  const { env, g, save, logs } = setup(1, fixed(20));
  startCombat(env, g, ['giant_rat'], '', false);
  let r = run(env, g);
  for (let i = 0; i < 40 && r.kind === 'wait'; i++) {
    const c = g.combat!;
    const me = currentId(c)!.slice(3);
    const target = c.enemies.find((e) => e.hp > 0)!;
    const err = save.pcs[me]!.sheet.cls === 'mage' ? pcAction(env, g, me, { a: 'spell', spellId: 'magic_missile', target: target.id }) ?? null : pcAction(env, g, me, { a: 'attack', target: target.id });
    if (err) pcAction(env, g, me, { a: 'defend' });
    r = run(env, g);
  }
  expect(r).toMatchObject({ kind: 'ended', outcome: 'victory' });
  const gold = save.pcs.pc1!.sheet.gold;
  const spoils = finishCombat(env, g, 'victory');
  expect(g.combat).toBeNull();
  expect(spoils.event).toContain('勝った');
  expect(save.pcs.pc1!.sheet.gold).toBeGreaterThan(gold);
  expect(logs.some((l) => l.kind === 'reward')).toBe(true);
});

test('探索行（危険度 I）では死なない。全員倒れると敗北し、HP 1 で起きる', () => {
  // 出目 1: PC の攻撃はすべて外れ、敵の攻撃も外れる…ので、HP を手で 1 にして殴らせる
  const { env, g, save } = setup(1, seeded(7), ['mage']);
  startCombat(env, g, ['orc'], '', false);
  save.pcs.pc1!.hp = 1;
  let r = run(env, g);
  for (let i = 0; i < 60 && r.kind === 'wait'; i++) {
    pcAction(env, g, 'pc1', { a: 'end' });
    r = run(env, g);
  }
  expect(r).toMatchObject({ kind: 'ended', outcome: 'defeat' });
  expect(save.pcs.pc1!.dead).toBe(false);
  finishCombat(env, g, 'defeat');
  expect(save.pcs.pc1!.hp).toBe(1);
  expect(save.pcs.pc1!.conds.some((c) => c.id === 'unconscious')).toBe(false);
});

test('決死行（危険度 III）では、死亡判定を 3 度しくじると死ぬ', () => {
  const { env, g, save } = setup(3, fixed(2), ['fighter', 'mage']);
  startCombat(env, g, ['giant_rat'], '', false);
  const mage = save.pcs.pc2!;
  mage.hp = 0;
  mage.conds.push({ id: 'unconscious' });
  let r = run(env, g);
  for (let i = 0; i < 12 && r.kind === 'wait' && !mage.dead; i++) {
    pcAction(env, g, 'pc1', { a: 'defend' });
    r = run(env, g);
  }
  expect(mage.dead).toBe(true);
  expect(outcome(env, g)).toBeNull(); // 戦士はまだ立っている
});

test('かばう: 仲間への攻撃を戦士が受ける', () => {
  const { env, g, save } = setup(1, fixed(15), ['fighter', 'mage']);
  startCombat(env, g, ['goblin_archer'], '', false);
  let r = run(env, g);
  const c = g.combat!;
  const mageMax = derive(save.pcs.pc2!.sheet).maxHp;
  for (let i = 0; i < 6 && r.kind === 'wait'; i++) {
    const me = currentId(c)!.slice(3);
    if (me === 'pc1') expect(pcAction(env, g, 'pc1', { a: 'guard', target: pcId('pc2') })).toBeNull();
    else pcAction(env, g, me, { a: 'defend' });
    r = run(env, g);
  }
  // 射手は呪文使いをねらうが、かばわれているあいだは戦士に当たる
  expect(save.pcs.pc2!.hp).toBe(mageMax);
});

test('降参: 追いつめるまでは折れず、折れたら戦いが終わる。心のない敵は折れない', () => {
  const { env, g, logs } = setup(1, fixed(20), ['fighter']);
  startCombat(env, g, ['bandit', 'bandit'], '', false);
  run(env, g);
  const c = g.combat!;
  const ruling: FreeRuling = { kind: 'check', key: 'persuasion', dc: 16, tierName: '困難', edge: 'none', effect: 'yield', cond: null, reason: '' };
  // まだ無傷: 説得が通っても、ひるむだけ
  expect(enemyMoraleBreak(env, g, 'surrender')).toBe(false);
  c.turnIdx = c.order.indexOf(pcId('pc1'));
  c.left.main = true;
  expect(beginFree(env, g, 'pc1')).toBeNull();
  resolveFree(env, g, 'pc1', '武器を捨てろと迫る', ruling, c.enemies[0]!.id);
  expect(c.enemies[0]!.conds.some((x) => x.id === 'frightened')).toBe(true);
  expect(outcome(env, g)).toBeNull();
  // 半分以下まで削ると、降参が通る
  for (const e of c.enemies) e.hp = 2;
  c.left.main = true;
  expect(beginFree(env, g, 'pc1')).toBeNull();
  resolveFree(env, g, 'pc1', '武器を捨てろと迫る', ruling, c.enemies[0]!.id);
  expect(c.enemies.every((e) => e.yielded)).toBe(true);
  expect(outcome(env, g)).toBe('victory');
  expect(finishCombat(env, g, 'victory').event).toMatch(/降参し/);
  expect(logs.some((l) => /降参した/.test(l.text))).toBe(true);

  const b = setup(1, fixed(20), ['fighter']);
  startCombat(b.env, b.g, ['skeleton'], '', false);
  b.g.combat!.enemies[0]!.hp = 1;
  expect(enemyMoraleBreak(b.env, b.g, 'flee')).toBe(false);
});
