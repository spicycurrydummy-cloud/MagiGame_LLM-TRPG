import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// 手もとの設定（.env）。git には入れない。もう決まっている環境変数は上書きしない
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

/**
 * だれが入れるか。
 * - open: 名前を入れた人ならだれでも（信頼できる LAN の中むけ）
 * - invite: 宿主が招待した人だけ（自分の PC で友人と遊ぶとき）。管理画面が別のポートで開く
 */
const accessMode: 'open' | 'invite' = process.env.ACCESS_MODE === 'invite' ? 'invite' : 'open';
const port = Number(process.env.PORT ?? 8793);

export const config = {
  accessMode,
  port,
  // 招待制のときは、まず自分の PC の中だけで待ち受ける（外へはトンネルごしに出す）
  host: process.env.HOST ?? (accessMode === 'invite' ? '127.0.0.1' : '0.0.0.0'),
  /** 管理画面（招待制のときだけ）。この PC の中からしか開けない */
  adminPort: Number(process.env.ADMIN_PORT ?? port + 100),
  /** 友人に伝える入口の URL（招待の文に使う）。例: https://my-pc.example.ts.net */
  publicUrl: (process.env.PUBLIC_URL ?? '').replace(/\/+$/, ''),
  /** 画面とは別の出どころから API・WebSocket を呼ぶのを許す相手（カンマ区切り。ふつうは空） */
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  /** 手まえにトンネルなどの中継があるとき 1。この PC の中から来た接続にかぎり、中継が伝える送り主の IP を回数の制限に使う */
  trustProxy: process.env.TRUST_PROXY === '1',
  dataDir: process.env.GAME_DATA_DIR ?? path.join(root, 'data'),
  get dbFile() {
    return path.join(this.dataDir, 'kagaribi.sqlite');
  },
  get adminKeyFile() {
    return path.join(this.dataDir, 'admin-key');
  },
  /** 差しかえられる中身（絵とシナリオ）。書きかたは docs/content.md */
  contentDir: process.env.CONTENT_DIR ?? path.join(root, 'content'),
  get imgDir() {
    return path.join(this.contentDir, 'img');
  },
  get scenarioDir() {
    return path.join(this.contentDir, 'scenarios');
  },
  clientDist: path.join(root, 'packages/client/dist'),
  ollamaUrl: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434',
  // Ollama をほかの用途と共有しているときは、モデルや num_ctx を変えると読みこみ直しになるので注意
  llmModel: process.env.LLM_MODEL ?? 'gemma4:12b',
  llmContext: Number(process.env.LLM_CONTEXT ?? 8192),
  // LLM に同時に投げる本数
  llmConcurrency: Number(process.env.LLM_CONCURRENCY ?? 1),
  llmTimeoutMs: Number(process.env.LLM_TIMEOUT_MS ?? 60_000),
  // シナリオの自動生成は 1 回の応答が長いので、待ち時間を長く取る
  llmLongTimeoutMs: Number(process.env.LLM_LONG_TIMEOUT_MS ?? 180_000),
  root,
  /** 外のログインを引きつぐ差しこみ部品（plugin.ts）。ふつうは空。招待制では使わない */
  authPlugin: accessMode === 'invite' ? '' : (process.env.AUTH_PLUGIN ?? ''),
  /** 「いま遊んでいる人がいるか」を返す口。外の仕組みが、無人のサーバを止めるのに使える */
  activityPath: process.env.ACTIVITY_PATH ?? '/api/activity',
};
