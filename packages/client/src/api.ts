import {
  LOCAL_NAME_HEADER, LOCAL_TOKEN_HEADER,
  type CharacterDraft, type EquipOp, type HelloMessage, type InnInfo, type LevelUpChoice, type LogEntry, type Me, type RoomListing, type SaveSummary, type Sheet, type ShopOp, type StashOp,
} from '@trpg-kagaribi/shared';

const TOKEN_KEY = 'kg-token';
const NAME_KEY = 'kg-name';

/** このブラウザが覚えておく合い言葉と名前（外のログインを引きついでいない人むけ） */
export function localIdentity(): { token: string; name: string } | null {
  const token = localStorage.getItem(TOKEN_KEY);
  const name = localStorage.getItem(NAME_KEY);
  return token && name ? { token, name } : null;
}

export function saveLocalIdentity(name: string): void {
  if (!localStorage.getItem(TOKEN_KEY)) {
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    localStorage.setItem(TOKEN_KEY, [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(''));
  }
  localStorage.setItem(NAME_KEY, name);
}

async function request<T>(method: string, path: string, body?: object): Promise<T> {
  const headers: Record<string, string> = {};
  if (body) headers['content-type'] = 'application/json';
  const local = localIdentity();
  if (local) {
    headers[LOCAL_TOKEN_HEADER] = local.token;
    headers[LOCAL_NAME_HEADER] = encodeURIComponent(local.name);
  }
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error('宿に声が届かない。しばし待って、もう一度試されたし');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `不測の事態が起きた (${res.status})`);
  return data as T;
}

const ch = (id: string) => `/api/characters/${encodeURIComponent(id)}`;

export const api = {
  me: () => request<Me>('GET', '/api/me'),
  join: (invite: string, name: string) => request<{ ok: boolean }>('POST', '/api/join', { invite, name }),
  characters: () => request<Sheet[]>('GET', '/api/characters'),
  createCharacter: (d: CharacterDraft) => request<Sheet>('POST', '/api/characters', d),
  deleteCharacter: (id: string) => request<{ ok: boolean }>('DELETE', ch(id)),
  levelUp: (id: string, c: LevelUpChoice) => request<Sheet>('POST', `${ch(id)}/levelup`, c),
  equip: (id: string, op: EquipOp) => request<Sheet>('POST', `${ch(id)}/equip`, op),
  portrait: (id: string, portrait: number) => request<Sheet>('POST', `${ch(id)}/portrait`, { portrait }),
  stash: (id: string, op: StashOp) => request<Sheet>('POST', `${ch(id)}/stash`, op),
  shop: (id: string, op: ShopOp) => request<Sheet>('POST', `${ch(id)}/shop`, op),
  meal: (id: string, mealId: string) => request<Sheet>('POST', `${ch(id)}/meal`, { mealId }),
  heirloom: (id: string, fromId: string, index: number) => request<Sheet>('POST', `${ch(id)}/heirloom`, { fromId, index }),
  inn: () => request<InnInfo>('GET', '/api/inn'),
  saves: () => request<SaveSummary[]>('GET', '/api/saves'),
  leaveSave: (id: string, charId: string) => request<{ ok: boolean }>('POST', `/api/saves/${encodeURIComponent(id)}/leave`, { charId }),
  saveLog: (id: string) => request<LogEntry[]>('GET', `/api/saves/${encodeURIComponent(id)}/log`),
  listRooms: () => request<{ rooms: RoomListing[] }>('GET', '/api/rooms'),
  createRoom: () => request<{ code: string }>('POST', '/api/rooms', {}),
  findRoom: (code: string) => request<{ code: string }>('GET', `/api/rooms/${encodeURIComponent(code)}`),
};

/** 卓の WebSocket の URL。合い言葉は載せない（つないだあとの hello で送る） */
export function wsUrl(code: string): string {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?${new URLSearchParams({ code }).toString()}`;
}

/** つないだら最初に送るあいさつ */
export function hello(): HelloMessage {
  const local = localIdentity();
  return { t: 'hello', token: local?.token, name: local?.name };
}
