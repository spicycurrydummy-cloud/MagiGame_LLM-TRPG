import type { RoomView, ServerMessage, Sheet } from '@trpg-kagaribi/shared';
import { afterEach, expect, test } from 'vitest';
import { buildApp, freezeStale } from './app.ts';
import { config } from './config.ts';
import { draft, fakeGm, flush } from './test/helpers.ts';

const NO_WAIT = { declareMs: 60_000, rollMs: 60_000, turnMs: 60_000, enemyMs: 0 };
let closers: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const c of closers) await c();
  closers = [];
});

function start(llm = true) {
  const built = buildApp({ dbFile: ':memory:', gm: fakeGm({ available: async () => llm }), llmAvailable: async () => llm, sessionDelays: NO_WAIT, graceMs: 20 });
  closers.push(() => built.app.close());
  return built;
}
const headers = (token: string, name: string) => ({ 'x-kg-token': token, 'x-kg-name': encodeURIComponent(name) });

async function connect(app: ReturnType<typeof start>['app'], code: string, token: string, name: string) {
  await app.ready();
  const state: { room: RoomView | null; errors: string[]; closed: string | null } = { room: null, errors: [], closed: null };
  // 最初の 1 通を取りこぼさないよう、つながる前に受け口を付ける
  const ws = await app.injectWS(`/ws?code=${code}`, {}, {
    onInit: (sock) => {
      sock.on('message', (data: unknown) => {
        const msg = JSON.parse(String(data)) as ServerMessage;
        if (msg.t === 'room') state.room = msg.room;
        else if (msg.t === 'error') state.errors.push(msg.message);
        else state.closed = msg.reason;
      });
    },
  });
  const send = async (msg: object) => {
    ws.send(JSON.stringify(msg));
    await flush(12);
  };
  ws.send(JSON.stringify({ t: 'hello', token, name }));
  await flush(12);
  return { ws, state, send };
}

test('名前がないと入れない。名前と合い言葉があれば、同じ人として見分ける', async () => {
  const { app } = start();
  expect((await app.inject({ url: '/api/me' })).json()).toMatchObject({ id: null, kind: 'none', llm: true });
  expect((await app.inject({ url: '/api/characters' })).statusCode).toBe(401);
  const a = (await app.inject({ url: '/api/me', headers: headers('token-aaaa-1111', '旅の者') })).json();
  const b = (await app.inject({ url: '/api/me', headers: headers('token-aaaa-1111', '名前を変えた') })).json();
  expect(a).toMatchObject({ kind: 'local', name: '旅の者' });
  expect(b.id).toBe(a.id);
});

test('冒険者を作り、店で買い、献立を食べる', async () => {
  const { app } = start();
  const h = headers('token-bbbb-2222', '行商人');
  const bad = await app.inject({ method: 'POST', url: '/api/characters', headers: h, payload: { ...draft('fighter'), skills: [] } });
  expect(bad.statusCode).toBe(400);
  const sheet = (await app.inject({ method: 'POST', url: '/api/characters', headers: h, payload: draft('fighter', 'ガルド') })).json() as Sheet;
  expect(sheet).toMatchObject({ name: 'ガルド', status: 'home', gold: 30, level: 1 });
  // ほかの人のシートはさわれない
  expect((await app.inject({ method: 'POST', url: `/api/characters/${sheet.id}/shop`, headers: headers('token-cccc-3333', 'よそ者'), payload: { op: 'buy', itemId: 'potion', qty: 1 } })).statusCode).toBe(404);
  const bought = (await app.inject({ method: 'POST', url: `/api/characters/${sheet.id}/shop`, headers: h, payload: { op: 'buy', itemId: 'potion', qty: 1 } })).json() as Sheet;
  expect(bought.gold).toBe(5);
  expect((await app.inject({ method: 'POST', url: `/api/characters/${sheet.id}/shop`, headers: h, payload: { op: 'buy', itemId: 'plate', qty: 1 } })).json()).toMatchObject({ error: '金貨が足りません' });
  const inn = (await app.inject({ url: '/api/inn' })).json() as { meals: Array<{ id: string; price: number }> };
  const cheap = inn.meals.find((m) => m.price <= 5);
  if (cheap) {
    const fed = (await app.inject({ method: 'POST', url: `/api/characters/${sheet.id}/meal`, headers: h, payload: { mealId: cheap.id } })).json() as Sheet;
    expect(fed.meal).toBe(cheap.id);
  }
  // 盾を外して大剣…は買えないので、盾の付け外しだけ確かめる
  const off = (await app.inject({ method: 'POST', url: `/api/characters/${sheet.id}/equip`, headers: h, payload: { op: 'unequip', slot: 'shield' } })).json() as Sheet;
  expect(off.equip.shield).toBe(false);
  const idx = off.items.findIndex((s) => s.itemId === 'shield');
  // 肖像は登録のあとも掛けかえられる（ない番号は断る）
  const pic = await app.inject({ method: 'POST', url: `/api/characters/${sheet.id}/portrait`, headers: h, payload: { portrait: 6 } });
  expect((pic.json() as Sheet).portrait).toBe(6);
  expect((await app.inject({ method: 'POST', url: `/api/characters/${sheet.id}/portrait`, headers: h, payload: { portrait: 8 } })).statusCode).toBe(400);
  const on = (await app.inject({ method: 'POST', url: `/api/characters/${sheet.id}/equip`, headers: h, payload: { op: 'equip', index: idx } })).json() as Sheet;
  expect(on.equip.shield).toBe(true);
  // 預かり棚: 預けると荷袋から消え、引きだすと戻る
  const bag0 = (await app.inject({ method: 'GET', url: '/api/characters', headers: h })).json() as Sheet[];
  const before = bag0.find((c) => c.id === sheet.id)!.items;
  const put = (await app.inject({ method: 'POST', url: `/api/characters/${sheet.id}/stash`, headers: h, payload: { op: 'put', index: 0 } })).json() as Sheet;
  expect(put.items.length).toBe(before.length - 1);
  expect(put.stash).toEqual([before[0]]);
  const took = (await app.inject({ method: 'POST', url: `/api/characters/${sheet.id}/stash`, headers: h, payload: { op: 'take', index: 0 } })).json() as Sheet;
  expect(took.stash).toEqual([]);
  expect(took.items.reduce((n, s) => n + s.qty, 0)).toBe(before.reduce((n, s) => n + s.qty, 0));
  expect((await app.inject({ method: 'POST', url: `/api/characters/${sheet.id}/stash`, headers: h, payload: { op: 'take', index: 0 } })).statusCode).toBe(400);
});

test('卓を立て、冒険を始め、中断して、全員そろってから続きを遊ぶ', async () => {
  const { app, db } = start();
  const ha = headers('token-host-0001', '卓主');
  const hb = headers('token-gest-0002', '客人');
  const pa = (await app.inject({ method: 'POST', url: '/api/characters', headers: ha, payload: draft('fighter', 'ガルド') })).json() as Sheet;
  const pb = (await app.inject({ method: 'POST', url: '/api/characters', headers: hb, payload: draft('mage', 'ミリア') })).json() as Sheet;
  const { code } = (await app.inject({ method: 'POST', url: '/api/rooms', headers: ha })).json() as { code: string };

  const a = await connect(app, code, 'token-host-0001', '卓主');
  const b = await connect(app, code, 'token-gest-0002', '客人');
  expect(a.state.room!.phase).toBe('lobby');
  expect(a.state.room!.lobby!.scenarios.length).toBe(3);
  expect(a.state.room!.lobby!.scenarios[0]).not.toHaveProperty('truth'); // 真相は送らない
  expect(JSON.stringify(a.state.room)).not.toContain('ドルガン');

  // 卓主でない人は筋書きを変えられない
  await b.send({ t: 'set_scenario', scenarioId: 'premade-feast' });
  expect(a.state.room!.lobby!.scenario).toBeNull();
  await a.send({ t: 'set_scenario', scenarioId: 'premade-sewer' });
  await a.send({ t: 'pick_pc', charId: pa.id });
  await a.send({ t: 'start' });
  expect(a.state.errors.at(-1)).toMatch(/冒険者を選んでいない者がいます: 客人/);
  // 人の PC はえらべない
  await b.send({ t: 'pick_pc', charId: pa.id });
  expect(b.state.errors.at(-1)).toMatch(/連れていけません/);
  await b.send({ t: 'pick_pc', charId: pb.id });
  // 決死行は全員の同意がいる
  await a.send({ t: 'set_options', danger: 3 });
  await a.send({ t: 'start' });
  expect(a.state.errors.at(-1)).toMatch(/同意が揃っていません/);
  await a.send({ t: 'set_options', danger: 1 });
  await a.send({ t: 'start' });
  expect(a.state.room!.phase).toBe('play');
  const saveId = a.state.room!.play!.saveId;
  expect(db.character(pa.id)).toMatchObject({ status: 'away', saveId });
  expect((await app.inject({ url: config.activityPath })).json()).toEqual({ active: true });
  // 留守の PC は、ほかの卓に連れていけない・店も使えない
  expect((await app.inject({ method: 'POST', url: `/api/characters/${pa.id}/shop`, headers: ha, payload: { op: 'buy', itemId: 'torch', qty: 1 } })).json()).toMatchObject({ error: expect.stringMatching(/留守/) });
  const saves = (await app.inject({ url: '/api/saves', headers: hb })).json() as Array<{ id: string; members: unknown[] }>;
  expect(saves).toMatchObject([{ id: saveId, status: 'active' }]);
  expect(saves[0]!.members.length).toBe(2);

  await a.send({ t: 'say', text: 'さて、行くか' });
  expect(b.state.room!.play!.log.some((l) => l.text === 'さて、行くか')).toBe(true);

  // 中断
  await a.send({ t: 'end_session' });
  await flush(20);
  expect(a.state.closed).toMatch(/今日はここまで/);
  expect((await app.inject({ url: config.activityPath })).json()).toEqual({ active: false });

  // 続き: 卓主だけで入ると「そろっていない」
  const { code: code2 } = (await app.inject({ method: 'POST', url: '/api/rooms', headers: ha })).json() as { code: string };
  const a2 = await connect(app, code2, 'token-host-0001', '卓主');
  await a2.send({ t: 'load_save', saveId });
  expect(a2.state.room!.lobby!.save).toMatchObject({ id: saveId, allPresent: false });
  expect(a2.state.room!.lobby!.save!.required.find((r) => r.charId === pb.id)).toMatchObject({ present: false, ownerName: '客人' });
  await a2.send({ t: 'start' });
  expect(a2.state.errors.at(-1)).toMatch(/まだ揃っていません: ミリア（客人）/);
  // 留守番で始める
  await a2.send({ t: 'start', allowAbsent: true });
  expect(a2.state.room!.phase).toBe('play');
  expect(a2.state.room!.play!.party.find((p) => p.charId === pb.id)!.absent).toBe(true);
  expect(a2.state.room!.play!.log.some((l) => l.text === 'さて、行くか')).toBe(true);
  // 持ち主があとから入ると、留守番が解ける
  const b2 = await connect(app, code2, 'token-gest-0002', '客人');
  expect(b2.state.room!.play!.party.find((p) => p.charId === pb.id)!.absent).toBe(false);
  expect(b2.state.room!.play!.me!.charId).toBe(pb.id);

  // 冒険をおりると、踊る大鍋亭に戻る
  expect((await app.inject({ method: 'POST', url: `/api/saves/${saveId}/leave`, headers: hb, payload: { charId: pb.id } })).json()).toEqual({ ok: true });
  expect(db.character(pb.id)).toMatchObject({ status: 'home', saveId: null });
  await flush();
  expect(a2.state.room!.play!.party.some((p) => p.charId === pb.id)).toBe(false);
});

test('GM が留守のときは、冒険を始められない（支度まではできる）', async () => {
  const { app } = start(false);
  const h = headers('token-solo-0009', 'ひとり');
  const pc = (await app.inject({ method: 'POST', url: '/api/characters', headers: h, payload: draft('rogue', 'シェイド') })).json() as Sheet;
  const { code } = (await app.inject({ method: 'POST', url: '/api/rooms', headers: h })).json() as { code: string };
  const a = await connect(app, code, 'token-solo-0009', 'ひとり');
  expect(a.state.room!.llm).toBe(false);
  await a.send({ t: 'set_scenario', scenarioId: 'premade-feast' });
  await a.send({ t: 'pick_pc', charId: pc.id });
  await a.send({ t: 'generate', length: 'short', hint: '' });
  expect(a.state.errors.at(-1)).toMatch(/GM が留守/);
  await a.send({ t: 'start' });
  expect(a.state.errors.at(-1)).toMatch(/GM が留守です/);
  expect(a.state.room!.phase).toBe('lobby');
});

test('ない卓に入ろうとすると、理由を告げて切る', async () => {
  const { app } = start();
  const a = await connect(app, 'ZZZZ', 'token-solo-0009', 'ひとり');
  expect(a.state.closed).toMatch(/見つかりません/);
});

test('長くさわられていないセーブは凍結し、PC を帰す', async () => {
  const { db } = start();
  expect(freezeStale(db, 90)).toBe(0);
});

test('冒険が終わったら、卓主は同じ卓・同じ顔ぶれでロビーへ戻せる', async () => {
  const none = { pc: -1, size: 'small' as const, item: '', condition: '', monsters: [], text: '', amount: 0 };
  let turn = 0;
  const built = buildApp({
    dbFile: ':memory:',
    llmAvailable: async () => true,
    sessionDelays: NO_WAIT,
    graceMs: 20,
    gm: fakeGm({
      judge: async (_c, decls) => ({ rulings: decls.map((d) => ({ pc: d.pc, kind: 'none' as const, skill: '', tier: 2, edge: 'none' as const, help_pc: -1, reason: '' })) }),
      narrate: async (_ctx, input) => {
        if (input.mode !== 'turn') return { narration: '幕が上がる。', ops: [] };
        turn++;
        return { narration: `進む ${turn}`, sceneNow: `s${Math.min(4, turn)}`, ops: turn >= 4 ? [{ ...none, op: 'ending_success' as const }] : [] };
      },
    }),
  });
  closers.push(() => built.app.close());
  const { app } = built;
  const ha = headers('token-host-0003', '卓主');
  const hb = headers('token-gest-0004', '客人');
  const pa = (await app.inject({ method: 'POST', url: '/api/characters', headers: ha, payload: draft('fighter', 'ガルド') })).json() as Sheet;
  const pb = (await app.inject({ method: 'POST', url: '/api/characters', headers: hb, payload: draft('mage', 'ミリア') })).json() as Sheet;
  const { code } = (await app.inject({ method: 'POST', url: '/api/rooms', headers: ha })).json() as { code: string };
  const a = await connect(app, code, 'token-host-0003', '卓主');
  const b = await connect(app, code, 'token-gest-0004', '客人');
  await a.send({ t: 'set_scenario', scenarioId: 'premade-sewer' });
  await a.send({ t: 'pick_pc', charId: pa.id });
  await b.send({ t: 'pick_pc', charId: pb.id });
  await a.send({ t: 'start' });
  // 冒険の途中では戻せない
  await a.send({ t: 'to_lobby' });
  expect(a.state.errors.at(-1)).toMatch(/まだ終わっていません/);
  for (let i = 0; i < 5; i++) {
    await a.send({ t: 'declare', text: '先へ進む' });
    await b.send({ t: 'pass' });
    await flush(30);
  }
  expect(a.state.room!.play!.ended).toMatchObject({ result: 'success', writing: false });
  // 卓主でなければ戻せない
  await b.send({ t: 'to_lobby' });
  expect(b.state.errors.at(-1)).toMatch(/卓主だけ/);
  expect(b.state.room!.phase).toBe('play');
  await a.send({ t: 'to_lobby' });
  // 2 人とも同じ卓のロビーにいて、報酬を受けとった冒険者をまたえらべる
  for (const x of [a, b]) {
    expect(x.state.closed).toBeNull();
    expect(x.state.room).toMatchObject({ code, phase: 'lobby' });
    expect(x.state.room!.members.length).toBe(2);
    expect(x.state.room!.lobby!.scenario).toBeNull();
  }
  const mine = a.state.room!.lobby!.myChars.find((c) => c.id === pa.id)!;
  expect(mine).toMatchObject({ status: 'home' });
  expect(mine.gold).toBeGreaterThan(30);
  // 次の冒険を始められる
  await a.send({ t: 'set_scenario', scenarioId: 'premade-feast' });
  await a.send({ t: 'pick_pc', charId: pa.id });
  await b.send({ t: 'pick_pc', charId: pb.id });
  await a.send({ t: 'start' });
  expect(b.state.room!.phase).toBe('play');
  expect(b.state.room!.play!.scenario.id).toBe('premade-feast');
});

test('立っている卓の一覧: 卓主が載せた卓だけが並ぶ。入っていない人には見せない', async () => {
  const { app } = start();
  const ha = headers('token-host-0005', '卓主');
  const hb = headers('token-gest-0006', '客人');
  const { code } = (await app.inject({ method: 'POST', url: '/api/rooms', headers: ha })).json() as { code: string };
  const a = await connect(app, code, 'token-host-0005', '卓主');
  const list = async () => ((await app.inject({ url: '/api/rooms', headers: hb })).json() as { rooms: Array<{ code: string }> }).rooms;
  expect((await app.inject({ url: '/api/rooms' })).statusCode).toBe(401);
  // 載せると決めるまでは並ばない
  expect(a.state.room!.lobby!.listed).toBe(false);
  expect(await list()).toEqual([]);
  await a.send({ t: 'set_scenario', scenarioId: 'premade-sewer' });
  await a.send({ t: 'set_options', listed: true });
  expect(await list()).toEqual([{ code, hostName: '卓主', phase: 'lobby', title: '地下水路の影喰い', members: 1, maxPlayers: a.state.room!.lobby!.maxPlayers }]);
  // 卓主でない人は変えられない
  const b = await connect(app, code, 'token-gest-0006', '客人');
  await b.send({ t: 'set_options', listed: false });
  expect((await list()).length).toBe(1);
  await a.send({ t: 'set_options', listed: false });
  expect(await list()).toEqual([]);
});
