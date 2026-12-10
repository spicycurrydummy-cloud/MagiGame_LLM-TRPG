import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import {
  ITEMS, LOCAL_NAME_HEADER, LOCAL_TOKEN_HEADER, MAX_CHARACTERS, MEALS, PORTRAITS_PER_CLASS, STORY_ITEM, addItem, bagLimitText, bagRoom, mealsOfDay, tidyItems, newSheet, validateDraft,
  type CharacterDraft, type ClientMessage, type HelloMessage, type EquipOp, type InnInfo, type LevelUpChoice, type LogEntry, type Me, type RoomListing, type SaveSummary, type Sheet, type ShopOp, type StashOp,
} from '@trpg-kagaribi/shared';
import { config } from './config.ts';
import { openDb, type Db } from './db.ts';
import { Session } from './game/session.ts';
import { applyEquip, applyLevelUp, applyShop, applyStash } from './game/sheetops.ts';
import { createGm, type Gm } from './gm/gm.ts';
import { cleanName, guestOwnerId, identify, sha256, validToken, type Identity } from './identity.ts';
import { createLimiter } from './limit.ts';
import { chatJsonText, llmAvailable, type ChatJsonText } from './llm/ollama.ts';
import { LlmQueue } from './llm/queue.ts';
import { noExternal, type ExternalLookup } from './plugin.ts';
import type { Socket } from './room/room.ts';
import { createRooms } from './room/rooms.ts';
import { generateScenario } from './scenario/generate.ts';
import { library } from './scenario/library.ts';

export interface AppOptions {
  logger?: boolean;
  /** テストでは ':memory:' */
  dbFile?: string;
  /** テストでは偽の GM・LLM・外のログインを差しこむ */
  gm?: Gm;
  chat?: ChatJsonText;
  llmAvailable?: () => Promise<boolean>;
  external?: ExternalLookup;
  /** だれが入れるか（既定は設定どおり） */
  accessMode?: 'open' | 'invite';
  graceMs?: number;
  sessionDelays?: { declareMs: number; rollMs: number; turnMs: number; enemyMs: number };
}

/** 長くさわられていないセーブは凍結し、PC を踊る大鍋亭へ帰す */
export function freezeStale(db: Db, days = 90): number {
  const ids = db.staleSaves(days);
  for (const id of ids) {
    const save = db.save(id);
    if (!save) continue;
    for (const p of Object.values(save.pcs)) {
      if (p.companion) continue;
      const back: Sheet = { ...(save.committed[p.sheet.id] ?? p.sheet), status: p.dead ? 'dead' : 'home', saveId: null };
      back.items = back.items.filter((s) => s.itemId !== STORY_ITEM);
      db.saveCharacter(back);
    }
    save.status = 'frozen';
    db.putSave(save);
  }
  return ids.length;
}

/** その日の番号（日本時間で日付が変わると献立が替わる） */
const today = () => Math.floor((Date.now() + 9 * 3600_000) / 86_400_000);

export function buildApp(opts: AppOptions = {}) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 64 * 1024, trustProxy: config.trustProxy ? 'loopback' : false });
  const mode = opts.accessMode ?? config.accessMode;
  const available = opts.llmAvailable ?? llmAvailable;
  const lookupExternal = opts.external ?? noExternal;
  const db = openDb(opts.dbFile ?? config.dbFile);
  // LLM に同時に投げるのは 1 本。GM の語りもシナリオの生成も、同じ列に並ぶ
  const queue = new LlmQueue(config.llmConcurrency);
  const chat = opts.chat ?? chatJsonText;
  const gm = opts.gm ?? createGm({ chat, queue, available });
  const rooms = createRooms({
    db, gm,
    generate: (o) => generateScenario({ chat, queue }, o),
    graceMs: opts.graceMs,
    sessionDelays: opts.sessionDelays,
  });
  freezeStale(db);

  app.register(fastifyWebsocket, { options: { maxPayload: 64 * 1024 } });
  app.addHook('onClose', async () => {
    rooms.closeAll('サーバを止めます。続きは「続きから」で遊べます。');
    db.close();
  });

  class HttpError extends Error {
    constructor(
      readonly statusCode: number,
      message: string,
    ) {
      super(message);
    }
  }
  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 400;
    reply.status(status).send({ error: err.message });
  });

  const idDeps = { mode, lookupExternal, db };
  const who = (req: FastifyRequest) => identify(idDeps, req.headers.cookie, req.headers[LOCAL_TOKEN_HEADER], req.headers[LOCAL_NAME_HEADER]);

  // よそのサイトのページから、入っている人になりすまして呼ばれないようにする。
  // ブラウザは Origin を付けるので、画面と同じ出どころ（か、許した相手）だけを通す
  const sameOrigin = (req: FastifyRequest): boolean => {
    const origin = req.headers.origin;
    if (!origin) return true;
    if (config.allowedOrigins.includes(origin)) return true;
    try {
      return new URL(origin).host === req.headers.host;
    } catch {
      return false;
    }
  };
  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    // 招待制では、よそのページに埋めこませない
    if (mode === 'invite') reply.header('content-security-policy', "frame-ancestors 'none'");
    const writes = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
    if ((writes || req.url.startsWith('/ws')) && !sameOrigin(req)) return reply.status(403).send({ error: 'この出どころからは使えません' });
  });

  // 回数の制限。合言葉の総当たりと、卓の立てすぎを止める
  const badCodes = createLimiter(20, 10 * 60_000);
  const badInvites = createLimiter(10, 10 * 60_000);
  const newRooms = createLimiter(6, 10 * 60_000);
  const MAX_ROOMS = 30;
  async function need(req: FastifyRequest): Promise<Identity> {
    const me = await who(req);
    if (!me) throw new HttpError(401, '名前を決めてから入ってください');
    return me;
  }
  /** 自分の冒険者を取り出す。踊る大鍋亭にいる（home）ときだけ変えられる */
  function myChar(me: Identity, id: string, mustBeHome = true): Sheet {
    const sheet = db.character(id);
    if (!sheet || sheet.ownerId !== me.id) throw new HttpError(404, 'その冒険者はいません');
    if (mustBeHome && sheet.status !== 'home') throw new HttpError(400, sheet.status === 'dead' ? 'その冒険者は墓地に眠っています' : 'その冒険者は冒険に出ていて留守です');
    return sheet;
  }
  const change = (sheet: Sheet, err: string | null): Sheet => {
    if (err) throw new HttpError(400, err);
    tidyItems(sheet.items);
    if (sheet.stash) tidyItems(sheet.stash);
    db.saveCharacter(sheet);
    return sheet;
  };
  const id = (req: FastifyRequest) => (req.params as { id: string }).id;

  app.get('/api/me', async (req): Promise<Me> => {
    const me = await who(req);
    return { id: me?.id ?? null, name: me?.name ?? '', kind: me?.kind ?? 'none', access: mode, llm: await available(), model: config.llmModel };
  });

  // 招待の文を使って、このブラウザを結びつける（招待制のときだけ）
  app.post('/api/join', async (req): Promise<{ ok: boolean }> => {
    if (mode !== 'invite') throw new HttpError(404, 'not found');
    if (badInvites.blocked(req.ip)) throw new HttpError(429, '試した回数が多すぎます。しばらく待ってください');
    const body = (req.body ?? {}) as { invite?: unknown; name?: unknown };
    const token = req.headers[LOCAL_TOKEN_HEADER];
    const invite = typeof body.invite === 'string' ? body.invite.trim() : '';
    if (!validToken(token) || invite.length < 16 || invite.length > 128) {
      badInvites.hit(req.ip);
      throw new HttpError(400, 'その招待は使えません');
    }
    const g = db.redeemInvite(sha256(invite), sha256(token.trim()), cleanName(body.name));
    if (!g) {
      badInvites.hit(req.ip);
      throw new HttpError(400, 'その入口は使えません（作りなおされたか、止められています）');
    }
    return { ok: true };
  });

  // ===== 冒険者 =====

  app.get('/api/characters', async (req): Promise<Sheet[]> => db.charactersOf((await need(req)).id));

  app.post('/api/characters', async (req): Promise<Sheet> => {
    const me = await need(req);
    const draft = req.body as CharacterDraft;
    const err = !draft || typeof draft !== 'object' ? '入力が正しくありません' : validateDraft(draft);
    if (err) throw new HttpError(400, err);
    if (db.charactersOf(me.id).filter((c) => c.status !== 'dead').length >= MAX_CHARACTERS) throw new HttpError(400, `冒険者は ${MAX_CHARACTERS} 人までです`);
    const sheet = newSheet(crypto.randomBytes(8).toString('base64url'), me.id, me.name, draft);
    db.saveCharacter(sheet);
    return sheet;
  });

  app.delete('/api/characters/:id', async (req) => {
    const me = await need(req);
    const sheet = myChar(me, id(req), false);
    if (sheet.status === 'away') throw new HttpError(400, '冒険に出ている冒険者とは別れられません。先に冒険をおりてください');
    db.deleteCharacter(sheet.id);
    return { ok: true };
  });

  app.post('/api/characters/:id/levelup', async (req) => {
    const sheet = myChar(await need(req), id(req));
    return change(sheet, applyLevelUp(sheet, req.body as LevelUpChoice));
  });
  app.post('/api/characters/:id/equip', async (req) => {
    const sheet = myChar(await need(req), id(req));
    return change(sheet, applyEquip(sheet, req.body as EquipOp));
  });
  // 肖像の掛けかえ。宿にいるあいだは、いつでも・何度でも
  app.post('/api/characters/:id/portrait', async (req) => {
    const sheet = myChar(await need(req), id(req));
    const n = Number((req.body as { portrait?: unknown } | null)?.portrait);
    if (!Number.isInteger(n) || n < 0 || n >= PORTRAITS_PER_CLASS) throw new HttpError(400, 'その肖像はありません');
    sheet.portrait = n;
    return change(sheet, null);
  });
  // 預かり棚（冒険者ごと）。宿にいるあいだだけ出し入れできる
  app.post('/api/characters/:id/stash', async (req) => {
    const sheet = myChar(await need(req), id(req));
    return change(sheet, applyStash(sheet, req.body as StashOp));
  });
  app.post('/api/characters/:id/shop', async (req) => {
    const sheet = myChar(await need(req), id(req));
    return change(sheet, applyShop(sheet, req.body as ShopOp));
  });
  app.post('/api/characters/:id/meal', async (req) => {
    const sheet = myChar(await need(req), id(req));
    const meal = mealsOfDay(today()).find((m) => m.id === (req.body as { mealId?: string } | null)?.mealId);
    if (!meal) throw new HttpError(400, 'その品は、今日の献立にありません');
    if (sheet.meal === meal.id) throw new HttpError(400, 'もう平らげました');
    if (sheet.gold < meal.price) throw new HttpError(400, '金貨が足りません');
    sheet.gold -= meal.price;
    sheet.meal = meal.id;
    return change(sheet, null);
  });
  // 形見: 墓地に眠る自分の冒険者の持ち物を 1 つだけ、別の冒険者にゆずる
  app.post('/api/characters/:id/heirloom', async (req) => {
    const me = await need(req);
    const sheet = myChar(me, id(req));
    const body = (req.body ?? {}) as { fromId?: string; index?: number };
    const dead = db.character(String(body.fromId));
    if (!dead || dead.ownerId !== me.id || dead.status !== 'dead') throw new HttpError(400, '形見を残した冒険者が見つかりません');
    if (dead.heirloomGiven) throw new HttpError(400, 'この冒険者の形見は、もう譲られています');
    const stack = dead.items[Number(body.index)];
    if (!stack || !ITEMS[stack.itemId]) throw new HttpError(400, 'その品は形見にできません');
    if (!stack.name && bagRoom(sheet.items, stack.itemId) < 1) throw new HttpError(400, bagLimitText(stack.itemId));
    if (!addItem(sheet.items, stack.itemId, 1, stack.name, stack.note)) throw new HttpError(400, '持ち物がいっぱいです');
    stack.qty--;
    if (stack.qty <= 0) dead.items.splice(Number(body.index), 1);
    dead.heirloomGiven = true;
    db.saveCharacter(dead);
    return change(sheet, null);
  });

  app.get('/api/inn', async (): Promise<InnInfo> => ({ meals: mealsOfDay(today()) }));

  // ===== セーブ =====

  app.get('/api/saves', async (req): Promise<SaveSummary[]> => {
    const me = await need(req);
    return db.savesOf([me.id], me.id);
  });

  /** 自分の PC が読めるログ（別行動中のほかの組のログは入らない） */
  app.get('/api/saves/:id/log', async (req): Promise<LogEntry[]> => {
    const me = await need(req);
    const save = rooms.bySave(id(req))?.session?.save ?? db.save(id(req));
    if (!save) throw new HttpError(404, 'そのセーブはありません');
    const mine = Object.values(save.pcs).filter((p) => p.sheet.ownerId === me.id);
    if (mine.length === 0) throw new HttpError(403, 'このセーブには参加していません');
    const channels = new Set(mine.flatMap((p) => p.channels));
    return db.logs(save.id).filter((e) => e.groupId === 'all' || channels.has(e.groupId));
  });

  // 冒険をおりる: PC は、章の報酬を受け取った時点の姿で踊る大鍋亭に戻る
  app.post('/api/saves/:id/leave', async (req) => {
    const me = await need(req);
    const charId = String((req.body as { charId?: string } | null)?.charId ?? '');
    const open = rooms.bySave(id(req))?.session;
    const save = open?.save ?? db.save(id(req));
    const pc = save?.pcs[charId];
    if (!save || !pc || pc.sheet.ownerId !== me.id) throw new HttpError(404, 'その冒険者は、このセーブにいません');
    // 卓が開いていなければ、その場かぎりの Session を作って同じ処理を通す
    const session = open ?? new Session(save, db.logs(save.id), { db, gm, onChange: () => {} });
    const back = session.removePc(charId);
    if (!open) session.stop();
    if (back) {
      back.items = back.items.filter((s) => s.itemId !== STORY_ITEM);
      db.saveCharacter(back);
    }
    return { ok: true };
  });

  // ===== 卓 =====

  app.post('/api/rooms', async (req) => {
    const me = await need(req);
    if (newRooms.blocked(me.id) || newRooms.blocked(req.ip)) throw new HttpError(429, '卓を立てすぎです。しばらく待ってください');
    if (rooms.size >= MAX_ROOMS) throw new HttpError(429, 'いまは卓がいっぱいです。空くのを待ってください');
    newRooms.hit(me.id);
    // 棚（content/scenarios）を読み直す。足したシナリオは、次に立てた卓から並ぶ
    library.reload();
    const room = rooms.create();
    // 招待制なら、入れるのは宿主が招いた人だけなので、はじめから宿の一覧に載せる。そうでなければ、卓主が載せると決めたときだけ
    room.listed = mode === 'invite';
    return { code: room.code };
  });
  // 宿の一覧に載っている卓（卓主が「載せる」とした卓だけ）
  app.get('/api/rooms', async (req): Promise<{ rooms: RoomListing[] }> => {
    await need(req);
    return { rooms: rooms.list().map((r) => r.listing()).filter((x): x is RoomListing => x !== null).slice(0, MAX_ROOMS) };
  });
  app.get('/api/rooms/:code', async (req) => {
    await need(req);
    if (badCodes.blocked(req.ip)) throw new HttpError(429, '試した回数が多すぎます。しばらく待ってください');
    const room = rooms.get((req.params as { code: string }).code);
    if (!room) {
      badCodes.hit(req.ip);
      throw new HttpError(404, 'その卓は見つかりません');
    }
    return { code: room.code };
  });

  // 「遊んでいる人がいるか」を返す。外の仕組みが、無人のサーバを止めるのに使える。
  // セーブは 1 手ごとに書いているので、止まっても続きから遊べる
  app.get(config.activityPath, async () => ({ active: rooms.active() }));

  app.register(async (scope) => {
    scope.get('/ws', { websocket: true }, (ws, req) => {
      const q = req.query as Record<string, string | undefined>;
      const socket: Socket = {
        send: (msg) => {
          if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
        },
        close: () => ws.close(),
      };
      // つないだら、まず hello（ブラウザの合い言葉）を受け取る。本人確認が済むまでに届いたものは、ためておく
      const early: ClientMessage[] = [];
      let deliver: ((msg: ClientMessage) => void) | null = null;
      let gone = false;
      let greeted = false;
      let onGone: (() => void) | null = null;
      const refuse = (reason: string) => {
        socket.send({ t: 'closed', reason });
        ws.close();
      };
      const greet = (token: unknown, name: unknown) => {
        greeted = true;
        clearTimeout(waitHello);
        void identify(idDeps, req.headers.cookie, token, name).then((me) => {
          if (gone) return;
          if (!me) return refuse(mode === 'invite' ? '招待された人だけが入れます' : '名前を決めてから入ってください');
          if (badCodes.blocked(req.ip)) return refuse('試した回数が多すぎます。しばらく待ってください');
          const room = rooms.get(q.code ?? '');
          if (!room) {
            badCodes.hit(req.ip);
            return refuse('その卓は見つかりません。踊る大鍋亭から立てなおしてください');
          }
          const err = room.attach(me.id, me.name, socket);
          if (err) return refuse(err);
          if (mode === 'invite') db.touchGuest(me.id.slice(2));
          onGone = () => room.detach(me.id, socket);
          deliver = (msg) => room.handle(me.id, msg);
          for (const msg of early) deliver(msg);
        });
      };
      const waitHello = setTimeout(() => {
        if (!greeted) refuse('あいさつが届きませんでした。読みこみなおしてください');
      }, 5000);
      ws.on('message', (data) => {
        let msg: ClientMessage | HelloMessage;
        try {
          msg = JSON.parse(String(data)) as ClientMessage | HelloMessage;
        } catch {
          return;
        }
        if (!msg || typeof msg !== 'object' || typeof (msg as { t?: unknown }).t !== 'string') return;
        if (msg.t === 'hello') {
          if (!greeted) greet(msg.token, msg.name);
          return;
        }
        if (deliver) deliver(msg);
        else if (early.length < 20) early.push(msg);
      });
      ws.on('close', () => {
        gone = true;
        clearTimeout(waitHello);
        onGone?.();
      });
    });
  });

  // 絵は content/img から配る。ファイルを同じ名前で置きかえれば、ビルドしなおさずに差しかわる
  const IMG_TYPES: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
  const sendImage = (reply: FastifyReply, file: string, maxAge: number) => {
    const type = IMG_TYPES[path.extname(file).toLowerCase()];
    if (!type || !fs.existsSync(file)) return reply.status(404).send({ error: 'not found' });
    return reply.header('cache-control', `public, max-age=${maxAge}`).type(type).send(fs.createReadStream(file));
  };
  app.get('/img/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    if (!/^[a-z0-9][a-z0-9._-]{0,60}$/i.test(name)) return reply.status(404).send({ error: 'not found' });
    return sendImage(reply, path.join(config.imgDir, name), 300);
  });
  app.get('/api/scenarios/:id/cover', async (req, reply) => {
    const cover = library.cover((req.params as { id: string }).id);
    if (!cover) return reply.status(404).send({ error: 'not found' });
    return sendImage(reply, cover, 86_400);
  });

  // ビルドずみの画面を配る（開発中は Vite が配るので無くてもよい）
  if (fs.existsSync(config.clientDist)) {
    app.register(fastifyStatic, { root: config.clientDist });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api') || req.url.startsWith('/ws')) return reply.status(404).send({ error: 'not found' });
      return reply.sendFile('index.html');
    });
  }

  return { app, db, rooms, mode, llmAvailable: available, meals: MEALS };
}
