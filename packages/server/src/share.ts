// 友人に何も入れてもらわずに遊ぶための起動口。「npm run share」で呼ぶ。
// cloudflared の「その場かぎりのトンネル」でゲームのポートだけを外へつなぎ、
// もらった https の URL を入口にして、招待制でサーバを立てる。管理画面は外へ出さない。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const port = Number(process.env.PORT ?? 8793);
// setup.sh が落とした cloudflared（tools/）があれば、それを使う
const local = path.join(root, 'tools', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
const bin = process.env.CLOUDFLARED || (fs.existsSync(local) ? local : 'cloudflared');
const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

const HOW_TO_INSTALL = `
  cloudflared が見つかりません。宿主の PC にだけ入れてください（友人の側には何も要りません）。
    ./setup.sh を動かすと、調べて入れるところまで案内します。手で入れるなら:
    Windows: winget install --id Cloudflare.cloudflared
    macOS:   brew install cloudflared
    Linux:   https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
  入れた場所が PATH にないときは、.env の CLOUDFLARED に実行ファイルの場所を書きます。
`;

const tunnel = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
process.on('exit', () => tunnel.kill());

const publicUrl = await new Promise<string>((resolve, reject) => {
  let seen = '';
  const onData = (chunk: Buffer) => {
    seen = (seen + chunk.toString()).slice(-8192);
    const m = URL_RE.exec(seen);
    if (m) resolve(m[0]);
  };
  tunnel.stdout.on('data', onData);
  tunnel.stderr.on('data', onData);
  tunnel.on('error', (err: NodeJS.ErrnoException) => reject(new Error(err.code === 'ENOENT' ? HOW_TO_INSTALL : `cloudflared を起動できません: ${err.message}`)));
  tunnel.on('exit', (code) => reject(new Error(`cloudflared が止まりました（終了コード ${code}）。\n${seen.slice(-800)}`)));
  setTimeout(() => reject(new Error('トンネルの URL を 40 秒待っても受けとれませんでした。ネットワークを確かめてください。')), 40_000).unref();
}).catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});

// 外へ出すときは、かならず招待制。待ち受けはこの PC の中だけにして、外からはトンネルだけを通す
process.env.ACCESS_MODE = 'invite';
process.env.HOST = '127.0.0.1';
process.env.PUBLIC_URL = publicUrl;
process.env.TRUST_PROXY = '1';

await import('./index.ts');

tunnel.removeAllListeners('exit');
tunnel.on('exit', () => {
  console.error('\n  トンネルが切れました。友人は入れなくなっています。止めて「npm run share」をやりなおしてください。\n');
});
console.error(`  この入口は、止めるまでのあいだだけ使えます（立てるたびに変わります）。\n  まえに招いた人には、管理画面の「入口を写す」で今回の URL を写して送ってください。\n`);
