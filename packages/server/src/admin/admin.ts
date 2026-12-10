// 宿主の管理画面（招待制のときだけ）。ゲームとは別のポートで、この PC の中（127.0.0.1）だけに開く。
// 外へ出すトンネルはゲームのポートだけをつなぐので、友人からは届かない。
// そのうえで、起動のたびに確かめる鍵（data/admin-key）を、すべての呼び出しに求める。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import { NAME_MAX } from '@trpg-kagaribi/shared';
import type { buildApp } from '../app.ts';
import { config } from '../config.ts';
import { cleanName, guestOwnerId, sha256 } from '../identity.ts';
import { library } from '../scenario/library.ts';
import { ADMIN_PAGE } from './page.ts';

type Built = ReturnType<typeof buildApp>;

/** 管理画面の鍵。なければ作る（持ち主だけが読める） */
export function loadAdminKey(file: string): string {
  try {
    const k = fs.readFileSync(file, 'utf8').trim();
    if (k.length >= 32) return k;
  } catch {
    // まだ無い
  }
  const key = crypto.randomBytes(24).toString('hex');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${key}\n`, { mode: 0o600 });
  return key;
}

const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function buildAdmin(built: Built, opts: { key: string; port: number; publicUrl: string }) {
  const { db, rooms } = built;
  const app = Fastify({ logger: false, bodyLimit: 16 * 1024 });
  const hosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`]);

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    reply.status(err.statusCode && err.statusCode < 500 ? err.statusCode : 400).send({ error: err.message });
  });
  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('cache-control', 'no-store');
    reply.header('content-security-policy', "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    // ほかの名前でこのポートを指させる手口（DNS の付けかえ）を通さない
    if (!hosts.has(req.headers.host ?? '')) return reply.status(403).send({ error: 'この PC の中から開いてください' });
    if (!req.url.startsWith('/api/')) return;
    const origin = req.headers.origin;
    if (origin && !hosts.has(origin.replace(/^https?:\/\//, ''))) return reply.status(403).send({ error: 'この出どころからは使えません' });
    const key = req.headers['x-admin-key'];
    if (typeof key !== 'string' || !same(key, opts.key)) return reply.status(401).send({ error: '鍵が合いません。サーバの起動時に出た URL から開きなおしてください' });
  });

  app.get('/', async (_req, reply) => reply.type('text/html; charset=utf-8').send(ADMIN_PAGE));

  const fail = (status: number, message: string) => Object.assign(new Error(message), { statusCode: status });
  const guestOf = (req: { params: unknown }) => {
    const g = db.guest((req.params as { id: string }).id);
    if (!g) throw fail(404, 'その人は台帳にいません');
    return g;
  };
  /** この人を、いる卓すべてから外す */
  const kick = (guestId: string, reason: string) => {
    for (const r of rooms.list()) r.kick(guestOwnerId(guestId), reason);
  };
  const newInvite = () => crypto.randomBytes(18).toString('base64url');
  const inviteLink = (code: string) => `${opts.publicUrl || `http://127.0.0.1:${config.port}`}/#invite=${code}`;

  app.get('/api/state', async () => {
    const tables = rooms.list().map((r) => r.summary());
    return {
      publicUrl: opts.publicUrl,
      gameUrl: `http://127.0.0.1:${config.port}`,
      llm: await built.llmAvailable(),
      scenarios: library.scenarios.map((s) => ({ id: s.card.id, title: s.card.title, scenes: s.scenes.length })),
      scenarioErrors: library.errors,
      model: config.llmModel,
      guests: db.guests().map((g) => {
        const owner = guestOwnerId(g.id);
        const at = tables.filter((t) => t.members.some((m) => m.playerId === owner));
        return {
          id: g.id, name: g.name, status: g.status, link: g.pass ? inviteLink(g.pass) : null, createdAt: g.createdAt, lastSeen: g.lastSeen,
          characters: db.countCharacters(owner),
          online: at.some((t) => t.members.some((m) => m.playerId === owner && m.connected)),
          rooms: at.map((t) => t.code),
        };
      }),
      rooms: tables.map((t) => ({ code: t.code, phase: t.phase, title: t.title, members: t.members.map((m) => ({ name: m.name, connected: m.connected })) })),
    };
  });

  // シナリオの棚（content/scenarios）を読み直す
  app.post('/api/scenarios/reload', async () => {
    const shelf = library.reload();
    return { count: shelf.scenarios.length, errors: shelf.errors };
  });

  // 招待を作る。招待の文は、この返事でしか見られない（台帳にはハッシュだけ）
  app.post('/api/guests', async (req) => {
    const name = cleanName((req.body as { name?: unknown } | null)?.name);
    if (!name) throw fail(400, `名前を入れてください（${NAME_MAX} 文字まで）`);
    if (db.guests().length >= 50) throw fail(400, '招待できるのは 50 人までです');
    const id = crypto.randomBytes(8).toString('hex');
    const code = newInvite();
    db.putInvite(id, name, sha256(code), code);
    return { id, link: inviteLink(code) };
  });
  // 招待を出しなおす（ブラウザを替えた・招待の文をなくした）。冒険者はそのまま引きつぐ
  app.post('/api/guests/:id/reinvite', async (req) => {
    const g = guestOf(req);
    kick(g.id, '宿主が入口を作りなおしました。新しい入口から入ってください');
    const code = newInvite();
    db.putInvite(g.id, g.name, sha256(code), code);
    return { id: g.id, link: inviteLink(code) };
  });
  app.post('/api/guests/:id/kick', async (req) => {
    kick(guestOf(req).id, '宿主が卓から外しました');
    return { ok: true };
  });
  app.post('/api/guests/:id/ban', async (req) => {
    const g = guestOf(req);
    db.setGuestStatus(g.id, 'banned');
    kick(g.id, '宿主が出入りを止めました');
    return { ok: true };
  });
  app.post('/api/guests/:id/unban', async (req) => {
    const g = guestOf(req);
    if (g.status !== 'banned') throw fail(400, 'この人は止められていません');
    if (!g.pass) throw fail(400, '入口を作りなおしてください');
    db.setGuestStatus(g.id, 'active');
    return { ok: true };
  });
  app.delete('/api/guests/:id', async (req) => {
    const g = guestOf(req);
    kick(g.id, '宿主が台帳から外しました');
    db.deleteGuest(g.id, guestOwnerId(g.id));
    return { ok: true };
  });
  app.post('/api/rooms/:code/close', async (req) => {
    const room = rooms.get((req.params as { code: string }).code);
    if (!room) throw fail(404, 'その卓はありません');
    room.close('宿主が卓を畳みました。冒険の続きは「冒険の記録」から遊べます');
    return { ok: true };
  });

  return app;
}
