// 管理画面の URL（鍵つき）を表示する。「npm run admin」で呼ぶ。
import fs from 'node:fs';
import { config } from '../config.ts';
import { loadAdminKey } from './admin.ts';

// 「npm run share」は .env に書かずに招待制で立てるので、鍵があれば出す
if (config.accessMode !== 'invite' && !fs.existsSync(config.adminKeyFile)) {
  console.log('管理画面は、招待制（「npm run share」か、.env に ACCESS_MODE=invite）のときだけ開きます。');
} else {
  console.log(`http://127.0.0.1:${config.adminPort}/#key=${loadAdminKey(config.adminKeyFile)}`);
}
