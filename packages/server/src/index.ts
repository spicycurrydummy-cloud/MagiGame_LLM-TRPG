import { buildAdmin, loadAdminKey } from './admin/admin.ts';
import { buildApp } from './app.ts';
import { config } from './config.ts';
import { loadAuthPlugin } from './plugin.ts';

const built = buildApp({ logger: true, external: await loadAuthPlugin(config.authPlugin, config.root) });
const { app } = built;
// 取りこぼした例外で、遊んでいる途中でサーバが落ちないようにする
process.on('unhandledRejection', (err) => app.log.error({ err }, 'unhandled rejection'));

await app.listen({ port: config.port, host: config.host });

// 招待制のときは、宿主の管理画面をこの PC の中だけに開く
const adminKey = config.accessMode === 'invite' ? loadAdminKey(config.adminKeyFile) : '';
const admin = adminKey ? buildAdmin(built, { key: adminKey, port: config.adminPort, publicUrl: config.publicUrl }) : null;
if (admin) {
  await admin.listen({ port: config.adminPort, host: '127.0.0.1' });
  // 鍵つきの URL は、ログのファイルには書かない（端末で動かしているときだけ出す）
  const url = process.stderr.isTTY ? `http://127.0.0.1:${config.adminPort}/#key=${adminKey}` : '「npm run admin」で URL を表示';
  console.error(`\n  宿主の帳場（管理画面）: ${url}\n  友人に伝える入口: ${config.publicUrl || '未設定（.env の PUBLIC_URL）'}\n`);
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void Promise.allSettled([admin?.close(), app.close()]).finally(() => process.exit(0));
  });
}
