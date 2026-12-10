// 外のログインを引きつぐための差しこみ口。
// ゲームを、ほかの仕組み（入口になるサイトなど）のログインとつなげたいときだけ使う。ふつうは要らない。
//
// .env の AUTH_PLUGIN に、次の関数を持つファイルの場所を書く:
//   export async function lookup(cookieHeader: string | undefined): Promise<{ uid, name, kind: 'user' | 'guest' } | null>
// null を返したら「入っていない人」として、名前を入れて遊ぶ流れになる。
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface ExternalUser {
  /** 外の仕組みでの、変わらない ID */
  uid: string;
  name: string;
  kind: 'user' | 'guest';
}
export type ExternalLookup = (cookieHeader: string | undefined) => Promise<ExternalUser | null>;

export const noExternal: ExternalLookup = async () => null;

export async function loadAuthPlugin(file: string, root: string): Promise<ExternalLookup> {
  if (!file) return noExternal;
  const mod = (await import(pathToFileURL(path.resolve(root, file)).href)) as { lookup?: unknown };
  if (typeof mod.lookup !== 'function') throw new Error(`AUTH_PLUGIN（${file}）に lookup 関数がありません`);
  const lookup = mod.lookup as ExternalLookup;
  // 部品がこけても、ゲームは止めない
  return async (cookie) => {
    try {
      const u = await lookup(cookie);
      return u && typeof u.uid === 'string' && typeof u.name === 'string' && (u.kind === 'user' || u.kind === 'guest') ? u : null;
    } catch {
      return null;
    }
  };
}
