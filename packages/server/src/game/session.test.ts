import { derive, type Sheet } from '@trpg-kagaribi/shared';
import { expect, test } from 'vitest';
import { openDb } from '../db.ts';
import type { Gm, RawOp } from '../gm/gm.ts';
import { PREMADE } from '../scenario/premade.ts';
import { fakeGm, fixed, flush, sheetOf } from '../test/helpers.ts';
import { Session, createSave } from './session.ts';

const NO_WAIT = { declareMs: 60_000, rollMs: 60_000, turnMs: 60_000, enemyMs: 0 };
const op = (o: Partial<RawOp> & Pick<RawOp, 'op'>): RawOp => ({ pc: -1, size: 'small', item: '', condition: '', monsters: [], text: '', amount: 0, ...o });

function setup(gm: Gm, opts: { danger?: 1 | 2 | 3; scenario?: number; rng?: () => number; classes?: Array<Parameters<typeof sheetOf>[0]>; enemyMs?: number } = {}) {
  const db = openDb(':memory:');
  const sheets: Sheet[] = (opts.classes ?? ['fighter', 'rogue', 'mage']).map((c, i) => sheetOf(c, `pc${i + 1}`, `o${i + 1}`));
  for (const s of sheets) db.saveCharacter(s);
  const save = createSave(PREMADE[opts.scenario ?? 0]!, opts.danger ?? 1, sheets, []);
  db.putSave(save);
  let changes = 0;
  const session = new Session(save, [], { db, gm, rng: opts.rng ?? fixed(15), onChange: () => changes++, delays: { ...NO_WAIT, enemyMs: opts.enemyMs ?? 0 } });
  return { db, save, session, changes: () => changes };
}

test('始めると PC は留守になり、GM が最初の場面を語る', async () => {
  const { session, save } = setup(fakeGm());
  expect(Object.values(save.pcs).every((p) => p.sheet.status === 'away' && p.sheet.saveId === save.id)).toBe(true);
  session.begin();
  await flush();
  expect(session.logs.some((l) => l.kind === 'gm' && l.text === '幕が上がる。')).toBe(true);
  expect(session.view('o1').turn.phase).toBe('free');
  session.stop();
});

test('宣言がそろうと GM が裁き、判定をふると語りが出る', async () => {
  const seen: string[] = [];
  const { session } = setup(
    fakeGm({
      narrate: async (ctx, input) => {
        if (input.mode === 'turn') seen.push(input.outcomes.map((o) => `${o.pc}:${o.success}`).join(','));
        return { narration: input.mode === 'turn' ? '扉が開いた。奥に金貨の袋がある。' : '幕が上がる。', ops: [op({ op: 'clue', text: '床に濡れた足あと' }), op({ op: 'gold', amount: 9999 })] };
      },
    }),
  );
  session.begin();
  await flush();
  expect(session.handle('o1', { t: 'declare', text: '倉庫の床を調べる' })).toBeNull();
  // 宣言は取り消して、言いなおせる
  expect(session.handle('o1', { t: 'undeclare' })).toBeNull();
  expect(session.view('o1').turn?.declarations.find((d) => d.text !== null)).toBeUndefined();
  expect(session.handle('o1', { t: 'declare', text: '倉庫の床を調べる' })).toBeNull();
  expect(session.handle('o2', { t: 'pass' })).toBeNull();
  expect(session.view('o1').turn.phase).toBe('free'); // まだ 3 人目を待っている
  expect(session.view('o1').turn.deadlineMs).toBeGreaterThan(0);
  session.handle('o3', { t: 'declare', text: '見張りに話しかける' });
  expect(session.view('o1').turn.phase).toBe('judging');
  await flush();
  const v = session.view('o1');
  expect(v.turn.phase).toBe('rolling');
  expect(v.turn.rolls.map((r) => r.charId).sort()).toEqual(['pc1', 'pc3']);
  expect(v.turn.rolls[0]!.label).toContain('〈知覚〉 標準（難易度 12）');
  // 人のサイコロはふれない
  session.handle('o2', { t: 'roll', rollId: v.turn.rolls[0]!.id });
  expect(session.view('o1').turn.rolls.every((r) => !r.done)).toBe(true);
  for (const r of v.turn.rolls) session.handle(r.charId === 'pc1' ? 'o1' : 'o3', { t: 'roll', rollId: r.id });
  expect(session.view('o1').turn.phase).toBe('narrating');
  await flush();
  const after = session.view('o1');
  expect(after.turn.phase).toBe('free');
  expect(after.log.at(-3)?.text ?? '').not.toBe('');
  expect(after.log.some((l) => l.kind === 'gm' && l.text === '扉が開いた。奥に金貨の袋がある。')).toBe(true);
  expect(after.clues).toEqual(['床に濡れた足あと']);
  expect(seen).toEqual(['1:true,3:true']); // 出目 15 + 修正値は難易度 12 以上
  // 金貨は場面の予算まで（Lv1 × 3 人 × 10 = 30 → 1 人 10）
  expect(after.me!.sheet.gold).toBe(30 + 10);
  session.stop();
});

test('GM が語れないときは、判定の結果を定型の文で出して先へ進める', async () => {
  let fail = true;
  const { session } = setup(
    fakeGm({
      narrate: async (_c, input) => {
        if (input.mode === 'turn' && fail) throw new Error('timeout');
        return { narration: input.mode === 'turn' ? '語りなおし。' : '幕が上がる。', ops: [] };
      },
    }),
    { classes: ['fighter'] },
  );
  session.begin();
  await flush();
  session.handle('o1', { t: 'declare', text: '壁を登る' });
  await flush();
  const v = session.view('o1');
  session.handle('o1', { t: 'roll', rollId: v.turn.rolls[0]!.id });
  await flush();
  const after = session.view('o1');
  expect(after.turn.phase).toBe('free');
  expect(after.turn.gmError).toMatch(/語れません/);
  expect(after.log.at(-1)!.text).toMatch(/〈知覚〉 標準に成功した/);
  fail = false;
  session.handle('o1', { t: 'retry_gm' });
  await flush();
  expect(session.view('o1').log.at(-1)!.text).toBe('語りなおし。');
  expect(session.view('o1').turn.gmError).toBeNull();
  session.stop();
});

test('別行動: 組が分かれると、ログも手がかりも GM への文脈も混ざらない', async () => {
  const contexts: Array<{ names: string[]; recent: string }> = [];
  const { session } = setup(
    fakeGm({
      judge: async (ctx, decls) => {
        contexts.push({ names: ctx.pcs.map((p) => p.name), recent: ctx.recent.join('\n') });
        return { rulings: decls.map((d) => ({ pc: d.pc, kind: 'none' as const, skill: '', tier: 2, edge: 'none' as const, help_pc: -1, reason: '' })) };
      },
      narrate: async (ctx, input) => ({
        narration: input.mode === 'turn' ? `${ctx.pcs.map((p) => p.name).join('と')}だけが見た秘密` : '幕が上がる。',
        ops: input.mode === 'turn' ? [op({ op: 'clue', text: `${ctx.pcs[0]!.name}の組の手がかり` })] : [],
      }),
    }),
  );
  session.begin();
  await flush();
  expect(session.handle('o3', { t: 'split' })).toBeNull();
  const v3 = session.view('o3');
  expect(v3.groups.length).toBe(2);
  expect(v3.me!.groupId).not.toBe(session.view('o1').me!.groupId);
  // 別働隊だけで宣言 → すぐ裁かれる（1 人しかいないので）
  session.handle('o3', { t: 'say', text: 'ここだけの話だ' });
  session.handle('o3', { t: 'declare', text: '裏口へ回る' });
  await flush();
  const mine = session.view('o3');
  const other = session.view('o1');
  expect(mine.log.some((l) => l.text.includes('だけが見た秘密'))).toBe(true);
  expect(other.log.some((l) => l.text.includes('だけが見た秘密'))).toBe(false);
  expect(other.log.some((l) => l.text === 'ここだけの話だ' || l.text === '裏口へ回る')).toBe(false);
  expect(mine.clues).toEqual(['pc3の組の手がかり']);
  expect(other.clues).toEqual([]);
  expect(contexts.at(-1)!.names).toEqual(['pc3']);
  // 分かれる前のログは両方が読める。ほかの組は「何かしている」ことしか分からない
  expect(other.log.some((l) => l.text === '幕が上がる。')).toBe(true);
  expect(other.party.find((p) => p.charId === 'pc3')!.hp).toBeUndefined();
  // 本隊の宣言の文脈に、別働隊のやりとりは入らない
  session.handle('o1', { t: 'declare', text: '表から入る' });
  session.handle('o2', { t: 'pass' });
  await flush();
  expect(contexts.at(-1)!.names).toEqual(['pc1', 'pc2']);
  expect(contexts.at(-1)!.recent).not.toContain('ここだけの話だ');
  expect(contexts.at(-1)!.recent).not.toContain('秘密');
  // 別れた側からも、別れたあとの本隊の出来事は見えない（別れる前の記録は読める）
  expect(session.view('o1').log.some((l) => l.text.includes('pc1とpc2だけが見た秘密'))).toBe(true);
  const away = session.view('o3');
  expect(away.log.some((l) => l.text.includes('pc1とpc2だけが見た秘密') || l.text === '表から入る')).toBe(false);
  expect(away.log.some((l) => l.text === '幕が上がる。')).toBe(true);
  expect(away.clues).toEqual(['pc3の組の手がかり']);
  // 合流: 申しこみ → 承諾。合流後も、分かれていたあいだのログは混ざらない
  const main = session.view('o1').me!.groupId;
  expect(session.handle('o3', { t: 'merge_request', groupId: main })).toBeNull();
  expect(session.view('o1').mergeRequests.length).toBe(1);
  expect(session.handle('o1', { t: 'merge_accept', groupId: mine.me!.groupId })).toBeNull();
  const merged = session.view('o1');
  expect(merged.groups.length).toBe(1);
  expect(merged.groups[0]!.memberIds.sort()).toEqual(['pc1', 'pc2', 'pc3']);
  expect(merged.log.some((l) => l.text.includes('pc3だけが見た秘密'))).toBe(false);
  expect(session.view('o3').log.some((l) => l.text.includes('pc3だけが見た秘密'))).toBe(true);
  expect(session.view('o3').log.some((l) => l.text.includes('pc1とpc2だけが見た秘密'))).toBe(false);
  session.stop();
});

test('留守番: 持ち主がいない PC は宣言を待たれない', async () => {
  const { session } = setup(fakeGm());
  session.begin();
  await flush();
  session.setPresent('o3', false);
  expect(session.view('o1').party.find((p) => p.charId === 'pc3')!.absent).toBe(true);
  session.handle('o1', { t: 'declare', text: '進む' });
  session.handle('o2', { t: 'pass' });
  expect(session.view('o1').turn.phase).toBe('judging'); // pc3 を待たない
  await flush();
  session.setPresent('o3', true);
  expect(session.view('o1').party.find((p) => p.charId === 'pc3')!.absent).toBe(false);
  session.stop();
});

test('次の手: GM が裁いているあいだの宣言は預かり、手番が空いたら宣言になる', async () => {
  const { session } = setup(fakeGm({
    judge: async (_c, decls) => ({ rulings: decls.map((d) => ({ pc: d.pc, kind: 'none' as const, skill: '', tier: 2, edge: 'none' as const, help_pc: -1, reason: '' })) }),
  }));
  session.begin();
  await flush();
  session.handle('o1', { t: 'declare', text: '扉を開ける' });
  session.handle('o2', { t: 'pass' });
  session.handle('o3', { t: 'pass' });
  expect(session.view('o1').turn.phase).toBe('judging');
  // 裁きのあいだに書いても断られず、「次の手」として全員に見える
  expect(session.handle('o2', { t: 'declare', text: '先に廊下をのぞく' })).toBeNull();
  expect(session.handle('o3', { t: 'declare', text: '後ろを見張る' })).toBeNull();
  expect(session.view('o1').turn.queued.map((q) => q.text)).toEqual(['先に廊下をのぞく', '後ろを見張る']);
  expect(session.view('o1').turn.declarations.find((d) => d.charId === 'pc2')!.text).toBeNull();
  // 預けた手は取り消せる
  expect(session.handle('o3', { t: 'undeclare' })).toBeNull();
  expect(session.view('o1').turn.queued.map((q) => q.charId)).toEqual(['pc2']);
  await flush();
  // 語りが済むと、預けた手が宣言になっている（残りの人を少し待つ）
  const v = session.view('o1');
  expect(v.turn.phase).toBe('free');
  expect(v.turn.queued).toEqual([]);
  expect(v.turn.declarations.find((d) => d.charId === 'pc2')!.text).toBe('先に廊下をのぞく');
  expect(v.turn.deadlineMs).not.toBeNull();
  expect(session.logs.filter((l) => l.kind === 'declare').map((l) => l.text)).toEqual(['扉を開ける']);
  session.stop();
});

test('名前: 一行がまだ知らない人物の名は呼び名で見せ、語りに名が出たら名前に戻る', async () => {
  let turn = 0;
  const seen: Array<Array<{ name: string; alias: string }>> = [];
  const { session } = setup(
    fakeGm({
      judge: async (_c, decls) => ({ rulings: decls.map((d) => ({ pc: d.pc, kind: 'none' as const, skill: '', tier: 2, edge: 'none' as const, help_pc: -1, reason: '' })) }),
      narrate: async (ctx, input) => {
        if (input.mode !== 'turn') return { narration: '幕が上がる。', ops: [] };
        seen.push(ctx.unnamed ?? []);
        turn++;
        return turn === 1
          ? { narration: '帳簿の端に、走り書きがある。', ops: [op({ op: 'clue', text: 'ドルガンは組合を恨んでいる' })] }
          : { narration: '大男は低く笑った。「ドルガンだ。覚えておけ」', ops: [] };
      },
    }),
    { classes: ['fighter'] },
  );
  session.begin();
  await flush();
  session.handle('o1', { t: 'declare', text: '帳簿を調べる' });
  await flush();
  // 手帳の手がかりは、名前ではなく呼び名で出る。GM には「まだ名を知らない」と伝わっている
  expect(session.view('o1').clues).toEqual(['頬に傷のある大男は組合を恨んでいる']);
  expect(seen[0]!.map((n) => n.name)).toContain('ドルガン');
  session.handle('o1', { t: 'declare', text: '名を問う' });
  await flush();
  // 語りで名が出たあとは、前の手がかりも名前で読める
  expect(session.view('o1').clues).toEqual(['ドルガンは組合を恨んでいる']);
  session.handle('o1', { t: 'declare', text: '身がまえる' });
  await flush();
  expect(seen[2]!.map((n) => n.name)).not.toContain('ドルガン');
  session.stop();
});

test('金貨: 払うのは払った 1 人だけ。払う場面で、一行が金貨を得ることはない', async () => {
  let turn = 0;
  const { session, save } = setup(
    fakeGm({
      judge: async (_c, decls) => ({ rulings: decls.map((d) => ({ pc: d.pc, kind: 'none' as const, skill: '', tier: 2, edge: 'none' as const, help_pc: -1, reason: '' })) }),
      narrate: async (_ctx, input) => {
        if (input.mode !== 'turn') return { narration: '幕が上がる。', ops: [] };
        turn++;
        if (turn === 1) return { narration: '門番に金貨を握らせると、黙って道をあけた。', ops: [op({ op: 'pay', pc: 1, amount: 10 })] };
        // 取りちがえ: 払う場面なのに「得る」を申し出た
        if (turn === 2) return { narration: '女将に金貨を渡すと、奥の席へ通された。', ops: [op({ op: 'gold', amount: 15 })] };
        if (turn === 3) return { narration: '渡し守に金貨を払った。', ops: [op({ op: 'gold', pc: 2, amount: -5 })] };
        return { narration: '商人は礼を言い、金貨の袋を差しだした。一行はそれを受け取った。', ops: [op({ op: 'gold', amount: 9 })] };
      },
    }),
  );
  const gold = () => ['pc1', 'pc2', 'pc3'].map((id) => save.pcs[id]!.sheet.gold);
  const turnOnce = async () => {
    session.handle('o1', { t: 'declare', text: '進む' });
    session.handle('o2', { t: 'pass' });
    session.handle('o3', { t: 'pass' });
    await flush();
  };
  session.begin();
  await flush();
  const [a, b, c] = gold() as [number, number, number];
  await turnOnce();
  expect(gold()).toEqual([a - 10, b, c]);
  expect(session.logs.some((l) => l.text === 'pc1は金貨 10 枚を払った。')).toBe(true);
  await turnOnce();
  expect(gold()).toEqual([a - 10, b, c]);
  await turnOnce();
  expect(gold()).toEqual([a - 10, b - 5, c]);
  await turnOnce();
  expect(gold()).toEqual([a - 10 + 3, b - 5 + 3, c + 3]);
  session.stop();
});

test('品: 語りに出てこない品は渡さない。同じ場面で渡せる数にはかぎりがある', async () => {
  let turn = 0;
  const { session, save } = setup(
    fakeGm({
      judge: async (_c, decls) => ({ rulings: decls.map((d) => ({ pc: d.pc, kind: 'none' as const, skill: '', tier: 2, edge: 'none' as const, help_pc: -1, reason: '' })) }),
      narrate: async (_ctx, input) => {
        if (input.mode !== 'turn') return { narration: '幕が上がる。', ops: [] };
        turn++;
        // 取りちがえ: 鎧と剣を調べただけなのに、手近な id（根菜）を渡そうとした
        if (turn === 1) return { narration: '錆びた鎧と剣を調べる。鎧の胸には王家の紋が刻まれている。', ops: [op({ op: 'give_item', pc: 1, item: 'root' }), op({ op: 'give_item', pc: 1, item: 'root' })] };
        // 取りちがえ: カタログにない物を、名前つきで別の id に載せた
        if (turn === 2) return { narration: '台座から錆びた剣を引きぬいた。', ops: [op({ op: 'give_item', pc: 1, item: 'root', text: '錆びた剣' })] };
        // 正しい使いかた。ただし、同じ場面で渡せるのは 5 つまで
        return { narration: '畑の隅で、土のついた根菜を掘りだした。', ops: Array.from({ length: 4 }, () => op({ op: 'give_item', pc: 1, item: 'root' })) };
      },
    }),
    { classes: ['fighter'] },
  );
  const roots = () => save.pcs.pc1!.sheet.items.filter((s) => s.itemId === 'root').reduce((n, s) => n + s.qty, 0);
  session.begin();
  await flush();
  session.handle('o1', { t: 'declare', text: '鎧と剣を調べる' });
  await flush();
  expect(roots()).toBe(0);
  session.handle('o1', { t: 'declare', text: '剣を抜く' });
  await flush();
  expect(roots()).toBe(0);
  expect(save.pcs.pc1!.sheet.items.some((s) => s.name === '錆びた剣')).toBe(true);
  session.handle('o1', { t: 'declare', text: '畑を掘る' });
  await flush();
  expect(roots()).toBe(4);
  session.handle('o1', { t: 'declare', text: 'もっと掘る' });
  await flush();
  expect(roots()).toBe(5);
  session.handle('o1', { t: 'declare', text: 'まだ掘る' });
  await flush();
  expect(roots()).toBe(5);
  session.stop();
});

test('戦闘 → 勝利 → GM がその後を語る', async () => {
  const events: string[] = [];
  const { session, save } = setup(
    fakeGm({
      judge: async (_c, decls) => ({ rulings: decls.map((d) => ({ pc: d.pc, kind: 'none' as const, skill: '', tier: 2, edge: 'none' as const, help_pc: -1, reason: '' })) }),
      narrate: async (_ctx, input) => {
        if (input.mode === 'event') events.push(input.event ?? '');
        return { narration: input.mode, ops: input.mode === 'turn' ? [op({ op: 'combat', monsters: ['giant_rat'], text: '影喰い' })] : [] };
      },
    }),
    { rng: fixed(20), classes: ['fighter'] },
  );
  session.begin();
  await flush();
  session.handle('o1', { t: 'declare', text: '水路に踏みこむ' });
  await flush();
  let v = session.view('o1');
  expect(v.turn.phase).toBe('combat');
  expect(v.combat!.order.some((c) => c.side === 'enemy' && c.name.startsWith('影喰い') && c.hp === undefined)).toBe(true);
  expect(session.handle('o1', { t: 'declare', text: '逃げる' })).toMatch(/戦闘中/);
  for (let i = 0; i < 20 && v.combat; i++) {
    const foe = v.combat.order.find((c) => c.side === 'enemy' && c.hpState !== 'down' && c.hpState !== 'gone');
    if (v.combat.mine?.main && foe) session.handle('o1', { t: 'combat', action: { a: 'attack', target: foe.id } });
    await flush();
    v = session.view('o1');
  }
  expect(v.combat).toBeNull();
  expect(events[0]).toContain('影喰い');
  expect(events[0]).toContain('勝った');
  expect(v.bestiary).toEqual(['giant_rat']);
  expect(save.pcs.pc1!.sheet.gold).toBeGreaterThan(30);
  session.stop();
});

test('転倒や拘束は戦いの中だけ。隊列も戦いごとに初めの位置へ戻る', async () => {
  let turns = 0;
  const { session, save } = setup(
    fakeGm({
      judge: async (_c, decls) => ({ rulings: decls.map((d) => ({ pc: d.pc, kind: 'none' as const, skill: '', tier: 2, edge: 'none' as const, help_pc: -1, reason: '' })) }),
      narrate: async (_ctx, input) => {
        if (input.mode !== 'turn') return { narration: input.mode, ops: [] };
        turns++;
        return turns === 1
          ? { narration: '足を取られ、毒の棘が刺さる。', ops: [op({ op: 'condition', pc: 1, condition: 'prone' }), op({ op: 'condition', pc: 1, condition: 'restrained' }), op({ op: 'condition', pc: 1, condition: 'poisoned' })] }
          : { narration: '鼠が飛びだす。', ops: [op({ op: 'combat', monsters: ['giant_rat'] })] };
      },
    }),
    { rng: fixed(20), classes: ['fighter'] },
  );
  const pc = save.pcs.pc1!;
  session.begin();
  await flush();
  session.handle('o1', { t: 'declare', text: '茂みを抜ける' });
  await flush();
  // 戦いの外では、解けるきっかけのない転倒・拘束はつかない
  expect(pc.conds.map((c) => c.id)).toEqual(['poisoned']);

  // 前の戦いから持ちこした位置と状態（古いセーブ）も、戦いの始めに消える
  pc.zone = 'back';
  pc.conds.push({ id: 'restrained' });
  session.handle('o1', { t: 'declare', text: '先へ進む' });
  await flush();
  let v = session.view('o1');
  expect(v.turn.phase).toBe('combat');
  expect(pc.zone).toBe('front');
  expect(pc.conds.map((c) => c.id)).toEqual(['poisoned']);

  // 戦いの中で下がり、拘束されたまま勝っても、終われば元どおり
  pc.zone = 'back';
  pc.conds.push({ id: 'restrained' }, { id: 'prone', rounds: 1 });
  for (const e of save.groups[0]!.combat!.enemies) e.hp = 1;
  pc.zone = 'front';
  for (let i = 0; i < 20 && v.combat; i++) {
    const foe = v.combat.order.find((c) => c.side === 'enemy' && c.hpState !== 'down' && c.hpState !== 'gone');
    if (v.combat.mine?.main && foe) session.handle('o1', { t: 'combat', action: { a: 'attack', target: foe.id } });
    await flush();
    v = session.view('o1');
  }
  expect(v.combat).toBeNull();
  expect(pc.conds.some((c) => c.id === 'restrained' || c.id === 'prone')).toBe(false);
  expect(pc.zone).toBe('front');
  session.stop();
});

test('戦闘は 1 行動ずつ間をおいて進み、決着を見せてから片づく', async () => {
  const { session } = setup(
    fakeGm({
      judge: async (_c, decls) => ({ rulings: decls.map((d) => ({ pc: d.pc, kind: 'none' as const, skill: '', tier: 2, edge: 'none' as const, help_pc: -1, reason: '' })) }),
      narrate: async (_ctx, input) => ({ narration: input.mode, ops: input.mode === 'turn' ? [op({ op: 'combat', monsters: ['giant_rat'], text: '' })] : [] }),
    }),
    { rng: fixed(20), classes: ['fighter'], enemyMs: 30 },
  );
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  session.begin();
  await flush();
  session.handle('o1', { t: 'declare', text: '水路に踏みこむ' });
  await flush();
  let sawResult = false;
  let lastSeq = 0;
  for (let i = 0; i < 200 && session.view('o1').combat; i++) {
    const v = session.view('o1').combat!;
    if (v.fx) {
      // 区切りは 1 つずつ増える（まとめて飛ばない）
      expect(v.fx.seq - lastSeq).toBeLessThanOrEqual(1);
      lastSeq = v.fx.seq;
    }
    if (v.result) {
      sawResult = true;
      expect(v.mine).toBeNull();
      expect(session.handle('o1', { t: 'combat', action: { a: 'defend' } })).toMatch(/決着/);
    }
    const foe = v.order.find((c) => c.side === 'enemy' && c.hpState !== 'down' && c.hpState !== 'gone');
    if (v.mine?.main && foe) {
      session.handle('o1', { t: 'combat', action: { a: 'attack', target: foe.id } });
      const fx = session.view('o1').combat!.fx!;
      expect(fx.actor).toBe('pc:pc1');
      expect(fx.hits.some((h) => h.id === foe.id && h.delta < 0)).toBe(true);
      expect(fx.lines.length).toBeGreaterThan(0);
      lastSeq = fx.seq;
    }
    await wait(10);
  }
  expect(sawResult).toBe(true);
  expect(session.view('o1').combat).toBeNull();
  session.stop();
});

test('小休憩は 1 場面に 1 度、大休憩は安全な場所だけ。料理は大休憩のあとに 1 品', async () => {
  const { session, save } = setup(fakeGm(), { classes: ['fighter', 'ranger'] });
  session.begin();
  await flush();
  const pc = save.pcs.pc1!;
  const max = derive(pc.sheet).maxHp;
  pc.hp = 1;
  expect(session.handle('o1', { t: 'rest', kind: 'short' })).toBeNull();
  expect(pc.hp).toBeGreaterThanOrEqual(Math.ceil(max / 2));
  expect(session.handle('o1', { t: 'rest', kind: 'short' })).toMatch(/もう小休憩/);
  expect(session.handle('o1', { t: 'cook', a: 'meat', b: 'root' })).toMatch(/大休憩のとき/);
  // 最初の場面（踊る大鍋亭）は安全
  pc.sheet.meal = null;
  pc.buff = { name: '骨つき肉', desc: '', mods: { maxHp: 5 } };
  expect(session.handle('o1', { t: 'rest', kind: 'long' })).toBeNull();
  expect(pc.hp).toBe(max);
  expect(pc.buff).toBeNull(); // 宿の献立は最初の大休憩まで
  pc.sheet.items.push({ itemId: 'meat', qty: 1 }, { itemId: 'root', qty: 1 });
  expect(session.handle('o1', { t: 'cook', a: 'meat', b: 'herb' })).toMatch(/持っていません/);
  expect(session.handle('o1', { t: 'cook', a: 'meat', b: 'root' })).toBeNull();
  // 出目 15 で成功 → 組の全員に効く
  expect(save.pcs.pc2!.buff?.name).toBe('狩人の煮こみ');
  expect(derive(pc.sheet, pc.buff).maxHp).toBe(max + 4);
  expect(session.view('o1').recipes).toEqual(['hunter_stew']);
  expect(session.handle('o1', { t: 'cook', a: 'meat', b: 'root' })).toMatch(/大休憩のとき/);
  // 安全でない場面では大休憩できない
  save.groups[0]!.sceneId = 's2';
  expect(session.handle('o1', { t: 'rest', kind: 'long' })).toMatch(/安心して眠れません/);
  session.stop();
});

test('結末: 報酬が配られ、PC は踊る大鍋亭に戻る。物語の品は消える', async () => {
  let turn = 0;
  const { session, save, db } = setup(
    fakeGm({
      judge: async (_c, decls) => ({ rulings: decls.map((d) => ({ pc: d.pc, kind: 'none' as const, skill: '', tier: 2, edge: 'none' as const, help_pc: -1, reason: '' })) }),
      narrate: async (_ctx, input) => {
        if (input.mode !== 'turn') return { narration: '場面', ops: [] };
        turn++;
        return { narration: `進む ${turn}`, sceneNow: `s${Math.min(4, turn)}`, ops: [turn === 1 ? op({ op: 'give_item', pc: 1, text: '密輸船の合図の紙' }) : op({ op: 'camp' }), ...(turn >= 4 ? [op({ op: 'ending_success' })] : [])] };
      },
    }),
    { danger: 2, classes: ['fighter', 'mage'] },
  );
  session.begin();
  await flush();
  for (let i = 0; i < 5 && !session.ended; i++) {
    session.handle('o1', { t: 'declare', text: '先へ' });
    session.handle('o2', { t: 'pass' });
    await flush(16);
    if (i === 0) expect(save.pcs.pc1!.sheet.items.some((s) => s.name === '密輸船の合図の紙')).toBe(true);
  }
  expect(session.ended).toBe(true);
  const v = session.view('o1');
  expect(v.ended).toMatchObject({ result: 'success', writing: false, text: '一行は事を収め、宿へ戻った。' });
  expect(v.ended!.truth).toBe(save.scenario.truth);
  // 短編 3 点 × 冒険行 1.5 = 5 点 → Lv1→2（3 点）で、あまり 2 点
  expect(v.ended!.rewards.find((r) => r.charId === 'pc1')).toMatchObject({ xp: 5, gold: 50, levelUps: 1, items: ['上級回復の霊薬'] });
  const home = db.character('pc1')!;
  expect(home).toMatchObject({ status: 'home', saveId: null, level: 2, xp: 2, gold: 80, titles: ['地下水路の影喰い'] });
  expect(home.items.some((s) => s.itemId === 'story')).toBe(false);
  expect(home.pending.feats).toBe(1);
  expect(db.save(save.id)!.status).toBe('done');
  expect(session.handle('o1', { t: 'declare', text: 'まだやる' })).toMatch(/終わりました/);
  session.stop();
});

test('冒険をおりる: 入ったときの姿で戻り、冒険で得たものは置いていく', async () => {
  const { session, save, db } = setup(fakeGm(), { classes: ['fighter', 'mage'] });
  session.begin();
  await flush();
  save.pcs.pc1!.sheet.gold += 500;
  save.pcs.pc1!.sheet.items.push({ itemId: 'great_potion', qty: 1 });
  const back = session.removePc('pc1')!;
  expect(back).toMatchObject({ status: 'home', saveId: null, gold: 30 });
  expect(back.items.some((s) => s.itemId === 'great_potion')).toBe(false);
  expect(save.pcs.pc1).toBeUndefined();
  expect(db.save(save.id)!.status).toBe('active'); // まだ pc2 がいる
  session.removePc('pc2');
  expect(db.save(save.id)!.status).toBe('frozen');
  session.stop();
});

test('続きから: 中断したセーブを開きなおすと、あらすじが出て宣言できる', async () => {
  const gm = fakeGm();
  const { session, save, db } = setup(gm, { classes: ['fighter'] });
  session.begin();
  await flush();
  session.handle('o1', { t: 'declare', text: '調べる' });
  await flush(); // 判定待ちのまま中断する
  expect(session.view('o1').turn.phase).toBe('rolling');
  save.groups[0]!.summary = '一行は倉庫街にいる。';
  session.stop();
  const loaded = db.save(save.id)!;
  const again = new Session(loaded, db.logs(save.id), { db, gm, onChange: () => {}, delays: NO_WAIT });
  again.resume();
  const v = again.view('o1');
  expect(v.turn.phase).toBe('free');
  expect(v.log.at(-1)!.text).toContain('一行は倉庫街にいる。');
  expect(v.log.some((l) => l.text === '幕が上がる。')).toBe(true);
  expect(again.handle('o1', { t: 'declare', text: 'もう一度調べる' })).toBeNull();
  again.stop();
});

test('行動の指針: えらんだ指針は GM に伝わり、文がなければ決まり文句で宣言になる', async () => {
  const got: Array<{ text: string; intent?: string }> = [];
  const { session } = setup(
    fakeGm({
      judge: async (_ctx, decls) => {
        got.push(...decls.map((d) => ({ text: d.text, intent: d.intent })));
        return { rulings: decls.map((d) => ({ pc: d.pc, kind: 'none' as const, skill: 'perception', tier: 2, edge: 'none' as const, help_pc: -1, reason: '' })) };
      },
    }),
    { classes: ['fighter', 'mage'] },
  );
  session.begin();
  await flush();
  expect(session.handle('o1', { t: 'declare', text: '', intent: 'free' })).toMatch(/宣言を書いて/);
  expect(session.handle('o1', { t: 'declare', text: '', intent: 'investigate' })).toBeNull();
  expect(session.view('o1').turn.declarations.find((d) => d.charId === 'pc1')).toMatchObject({ text: 'あたりを調べる。', intent: 'investigate' });
  // 知らない指針は「自由に」と同じ
  session.handle('o2', { t: 'declare', text: '扉を見張りつつ、書記に事情を聞く', intent: 'nope' });
  await flush();
  expect(got).toEqual([{ text: 'あたりを調べる。', intent: 'investigate' }, { text: '扉を見張りつつ、書記に事情を聞く', intent: undefined }]);
  const decl = session.logs.filter((l) => l.kind === 'declare').map((l) => l.text);
  expect(decl).toEqual(['〔調べる〕あたりを調べる。', '扉を見張りつつ、書記に事情を聞く']);
  session.stop();
});

test('おとものひとこと: 短いセリフだけ、語り 3 回に 1 度まで。冒険者の番号や長い文は通さない', async () => {
  const db = openDb(':memory:');
  const sheets = [sheetOf('fighter', 'pc1', 'o1')];
  db.saveCharacter(sheets[0]!);
  const save = createSave(PREMADE[0]!, 1, sheets, ['healer']);
  db.putSave(save);
  let aside: { pc: number; line: string } | undefined = { pc: 2, line: 'いい匂いがしますね。' };
  const gm = fakeGm({ narrate: async () => ({ narration: '物語は進む。', ops: [], aside }), judge: async (_c, decls) => ({ rulings: decls.map((d) => ({ pc: d.pc, kind: 'none' as const, skill: 'perception', tier: 2, edge: 'none' as const, help_pc: -1, reason: '' })) }) });
  const session = new Session(save, [], { db, gm, rng: fixed(15), onChange: () => {}, delays: NO_WAIT });
  const said = () => session.logs.filter((l) => l.kind === 'say').map((l) => `${l.name}:${l.text}`);
  const turn = async () => {
    session.handle('o1', { t: 'declare', text: '進む' });
    await flush();
  };
  session.begin();
  await flush();
  expect(said()).toEqual([]); // 幕あけでは黙っている
  await turn();
  expect(said()).toEqual(['おともの薬師:いい匂いがしますね。']);
  await turn();
  await turn();
  expect(said()).toHaveLength(1); // 間をあける
  await turn();
  expect(said()).toHaveLength(2);
  aside = { pc: 1, line: 'おれが言う。' }; // 冒険者にはしゃべらせない
  for (let i = 0; i < 3; i++) await turn();
  aside = { pc: 2, line: 'あ'.repeat(41) };
  await turn();
  expect(said()).toHaveLength(2);
  session.stop();
});
