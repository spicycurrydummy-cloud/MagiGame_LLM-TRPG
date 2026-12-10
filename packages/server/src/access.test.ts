// だれが入れるか: 招待制・出どころの検査・回数の制限・管理画面。
import { afterEach, expect, test } from 'vitest';
import { buildAdmin } from './admin/admin.ts';
import { buildApp } from './app.ts';
import { createLimiter } from './limit.ts';
import { fakeGm } from './test/helpers.ts';

let closers: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const c of closers) await c();
  closers = [];
});

const KEY = 'k'.repeat(48);
const ADMIN_HOST = '127.0.0.1:8893';
function start(accessMode: 'open' | 'invite') {
  const built = buildApp({ dbFile: ':memory:', gm: fakeGm({ available: async () => true }), llmAvailable: async () => true, accessMode, graceMs: 20 });
  const admin = buildAdmin(built, { key: KEY, port: 8893, publicUrl: 'https://inn.example' });
  closers.push(() => admin.close(), () => built.app.close());
  const adm = (method: 'GET' | 'POST' | 'DELETE', url: string, body?: object, key = KEY) =>
    admin.inject({ method, url, headers: { host: ADMIN_HOST, 'x-admin-key': key }, payload: body });
  return { ...built, admin, adm };
}
const TOKEN_A = 'a'.repeat(36);
const TOKEN_B = 'b'.repeat(36);
const tok = (token: string) => ({ 'x-kg-token': token, 'x-kg-name': 'x' });

test('招待制: 入口の文がなければ入れない。文は何度でも使え、作りなおすと前の文もブラウザも入れない', async () => {
  const { app, adm } = start('invite');
  const join = (token: string, invite: string, name = '') => app.inject({ method: 'POST', url: '/api/join', headers: tok(token), payload: { invite, name } });
  const me = async (token: string) => (await app.inject({ url: '/api/me', headers: tok(token) })).json() as { id: string | null; name: string };
  // 名前と合い言葉だけでは入れない
  expect((await app.inject({ url: '/api/me', headers: tok(TOKEN_A) })).json()).toMatchObject({ id: null, access: 'invite' });
  expect((await app.inject({ url: '/api/characters', headers: tok(TOKEN_A) })).statusCode).toBe(401);
  expect((await join(TOKEN_A, 'x'.repeat(24))).statusCode).toBe(400);

  const made = (await adm('POST', '/api/guests', { name: '友人' })).json() as { id: string; link: string };
  expect(made.link).toMatch(/^https:\/\/inn\.example\/#invite=/);
  const invite = made.link.split('invite=')[1]!;
  // 名を入れなければ、宿主がつけた名で入る
  expect((await join(TOKEN_A, invite)).statusCode).toBe(200);
  expect(await me(TOKEN_A)).toMatchObject({ id: `m:${made.id}`, name: '友人' });
  // 宿主は、あとからいつでも同じ入口を写せる
  const state1 = (await adm('GET', '/api/state')).json() as { guests: Array<{ link: string | null }> };
  expect(state1.guests[0]!.link).toBe(made.link);
  // 入口の URL が変わった・端末を替えた: 同じ文をもう一度開けば、同じ人として入る。前のブラウザは外れる
  expect((await join(TOKEN_B, invite)).statusCode).toBe(200);
  expect(await me(TOKEN_B)).toMatchObject({ id: `m:${made.id}` });
  expect(await me(TOKEN_A)).toMatchObject({ id: null });
  expect((await join(TOKEN_A, invite)).statusCode).toBe(200);

  // 別の人の入口を同じブラウザで開くと、その人に切りかわる（2 人に同時にはならない）
  const other = (await adm('POST', '/api/guests', { name: '別の客' })).json() as { id: string; link: string };
  expect((await join(TOKEN_A, other.link.split('invite=')[1]!)).statusCode).toBe(200);
  expect(await me(TOKEN_A)).toMatchObject({ id: `m:${other.id}` });
  expect((await join(TOKEN_A, invite)).statusCode).toBe(200);
  expect(await me(TOKEN_A)).toMatchObject({ id: `m:${made.id}` });

  // 出入り禁止にすると入れず、入口の文も使えない。解くと戻る
  expect((await adm('POST', `/api/guests/${made.id}/ban`)).statusCode).toBe(200);
  expect(await me(TOKEN_A)).toMatchObject({ id: null });
  expect((await join(TOKEN_B, invite)).statusCode).toBe(400);
  expect((await adm('POST', `/api/guests/${made.id}/unban`)).statusCode).toBe(200);
  expect(await me(TOKEN_A)).toMatchObject({ id: `m:${made.id}` });

  // 入口を作りなおすと、前の文も前のブラウザも入れず、新しい文で同じ人として入る
  const again = (await adm('POST', `/api/guests/${made.id}/reinvite`)).json() as { link: string };
  expect(await me(TOKEN_A)).toMatchObject({ id: null });
  expect((await join(TOKEN_A, invite)).statusCode).toBe(400);
  expect((await join(TOKEN_B, again.link.split('invite=')[1]!)).statusCode).toBe(200);
  expect(await me(TOKEN_B)).toMatchObject({ id: `m:${made.id}`, name: '友人' });

  expect((await adm('DELETE', `/api/guests/${made.id}`)).statusCode).toBe(200);
  expect(await me(TOKEN_B)).toMatchObject({ id: null });
});

test('管理画面: 鍵がなければ使えず、ほかの名前で指されても通さない', async () => {
  const { admin, adm } = start('invite');
  expect((await adm('GET', '/api/state', undefined, 'wrong')).statusCode).toBe(401);
  expect((await admin.inject({ url: '/api/state', headers: { host: 'evil.example:8893', 'x-admin-key': KEY } })).statusCode).toBe(403);
  expect((await admin.inject({ method: 'POST', url: '/api/guests', headers: { host: ADMIN_HOST, origin: 'https://evil.example', 'x-admin-key': KEY }, payload: { name: 'x' } })).statusCode).toBe(403);
  expect((await adm('GET', '/api/state')).statusCode).toBe(200);
});

test('出どころの検査: よそのサイトからの書きこみは通さない。招待の口は、招待制でなければ無い', async () => {
  const { app } = start('open');
  const h = { 'x-kg-token': TOKEN_A, 'x-kg-name': 'x', host: 'inn.local:8793' };
  expect((await app.inject({ method: 'POST', url: '/api/rooms', headers: { ...h, origin: 'https://evil.example' }, payload: {} })).statusCode).toBe(403);
  expect((await app.inject({ method: 'POST', url: '/api/rooms', headers: { ...h, origin: 'http://inn.local:8793' }, payload: {} })).statusCode).toBe(200);
  expect((await app.inject({ method: 'POST', url: '/api/join', headers: h, payload: {} })).statusCode).toBe(404);
  // 卓の合言葉は、入っている人しか確かめられない
  expect((await app.inject({ url: '/api/rooms/ZZZZ' })).statusCode).toBe(401);
});

test('回数の制限: 上限に届くと止まり、時間がたつと戻る', () => {
  const l = createLimiter(2, 1000);
  l.hit('a', 0);
  expect(l.blocked('a', 10)).toBe(false);
  l.hit('a', 10);
  expect(l.blocked('a', 20)).toBe(true);
  expect(l.blocked('b', 20)).toBe(false);
  expect(l.blocked('a', 1011)).toBe(false);
});
