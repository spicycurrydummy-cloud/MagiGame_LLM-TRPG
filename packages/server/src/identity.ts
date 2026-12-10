// だれが来たのかを決める。
// - open: 外のログイン（plugin.ts）を引きついでいればその uid、なければ、ブラウザに覚えさせた合い言葉（同じブラウザなら同じ人）
// - invite: 宿主が招待して、招待の文でブラウザを結びつけた人だけ
import crypto from 'node:crypto';
import { NAME_MAX, type Me } from '@trpg-kagaribi/shared';
import type { Db } from './db.ts';
import type { ExternalLookup } from './plugin.ts';

export interface Identity {
  id: string;
  name: string;
  kind: Exclude<Me['kind'], 'none'>;
}

export function cleanName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim() : '';
  return [...s].slice(0, NAME_MAX).join('');
}

function decode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** ブラウザの合い言葉として受けつける形か */
export function validToken(token: unknown): token is string {
  return typeof token === 'string' && token.trim().length >= 16 && token.trim().length <= 128;
}

/** 招待した人の、冒険者の持ち主としての id */
export const guestOwnerId = (guestId: string) => `m:${guestId}`;

export interface IdentifyDeps {
  mode: 'open' | 'invite';
  lookupExternal: ExternalLookup;
  db: Pick<Db, 'guestByToken' | 'touchGuest'>;
}

export async function identify(deps: IdentifyDeps, cookie: string | undefined, token: unknown, name: unknown): Promise<Identity | null> {
  if (deps.mode === 'invite') {
    if (!validToken(token)) return null;
    const g = deps.db.guestByToken(sha256(token.trim()));
    if (!g || g.status !== 'active') return null;
    return { id: guestOwnerId(g.id), name: g.name, kind: 'local' };
  }
  const u = await deps.lookupExternal(cookie);
  if (u) return { id: `p:${u.uid}`, name: cleanName(u.name) || '冒険者', kind: u.kind };
  const n = cleanName(decode(name));
  // 合い言葉は 8 文字から受けつける（前の版のブラウザが覚えているものを、そのまま使えるように）
  if (typeof token !== 'string' || token.trim().length < 8 || token.trim().length > 128 || !n) return null;
  return { id: `l:${sha256(token.trim()).slice(0, 20)}`, name: n, kind: 'local' };
}
