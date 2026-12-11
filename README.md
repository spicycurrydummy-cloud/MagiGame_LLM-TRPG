# 冒険酒場 踊る大鍋亭

ローカル LLM がゲームマスター（GM）をつとめる、中世ファンタジーの TRPG。冒険者の宿「踊る大鍋亭」で卓を囲み、やりたいことを自由な文章で宣言すると、GM が判定を求め、賽の結果から物語を語る。仕様は [docs/game-design.md](docs/game-design.md)。

- **語りは AI、数字はサーバ**: GM は宣言を技能と難易度（容易〜無謀の 5 段）に当てはめ、結果を語るだけ。賽・HP・持ち物・金貨はサーバが持つ
- **冒険者はアカウントのもの**: レベル・金貨・装備をシナリオをまたいで引きつぐ。冒険中はそのセーブに入り、ほかの卓では「留守」になる
- **続きから**: セーブは 1 手ごとに自動。続きを始めるときは、参加者がそろっているかを確かめる（いない者は留守番にもできる）
- **別行動**: 組に分かれると、ログ・手がかり・判定が組ごとに別になる
- **危険度**: 探索行（死なない）／冒険行（重傷）／決死行（死亡あり）
- **筋書き**: 用意の 3 本か、GM の書き下ろし（短編・中編・長編）
- 宿の献立と野営の料理、店、預かり所、用語集（カーソルを合わせると説明）、合成の効果音と BGM

## 動かす

Node.js 22 以上と、[Ollama](https://ollama.com/)（GM をつとめるローカル LLM）が要る。

```bash
ollama pull gemma4:12b              # ほかのモデルを使うなら .env の LLM_MODEL に書く
npm install
npm run host                        # 画面をビルドして起動。http://127.0.0.1:8793
```

設定は `.env`（見本は [.env.example](.env.example)）。セーブや冒険者は、すべて `data/` フォルダの中に書かれる。フォルダごと写せば引っこしでき、消せばまっさらに戻る。

- **絵を差しかえる・シナリオを足す**: [docs/content.md](docs/content.md)（`content/` フォルダに置くだけ。ビルドしなおさない）
- **自分の PC で友人と遊ぶ**: [docs/hosting.md](docs/hosting.md)（招待制。宿主の管理画面で、招待・出入り禁止・卓の片づけができる。`npm run share` なら、友人はブラウザだけで入れる。支度は `./setup.sh` がまとめて案内する）
- **裏で動かしておく**（Linux・macOS）: `./server.sh start`（ログは `data/server-8793.log`）。`stop`・`restart`・`status`・`log`
- **開発**: `npm run dev`（画面 :5180、サーバ :8793、保存すると自動で反映）

## 確認

```bash
npm test
npm run typecheck
```

## 構成

- `packages/shared` — サーバと画面の両方で使う型と、決まりのデータ（`rules/`: クラス・呪文・品物・料理・敵の図鑑、`character.ts`: シートの計算、`glossary.ts`: 用語集）
- `packages/server` — API と WebSocket。進行はサーバが持つ
  - `game/` — セッション（宣言 → 判定 → 語り）、戦闘、セーブの中身
  - `gm/` — GM への頼み方（プロンプトと JSON スキーマ）
  - `scenario/` — シナリオの棚の読みこみと、書き下ろし
  - `room/` — 卓（部屋）と接続、`db.ts` — SQLite（`data/kagaribi.sqlite`）
- `packages/client` — 画面（React）。効果音と BGM は `audio.ts` で合成

Ollama が止まっていても、冒険者の登録・店・献立・用語集・記録を読むところまでは使える。冒険を始めるときに「GM が留守です」と出る。

## 入りかたと守り

- `ACCESS_MODE=open`（既定）: 名前を入れればだれでも入れる。信頼できる LAN の中むけ
- `ACCESS_MODE=invite`: 宿主が招待した人だけ。管理画面が、この PC の中だけに開く（[docs/hosting.md](docs/hosting.md)）
- どちらでも: よそのサイトからの呼び出しは通さない、合言葉の総当たりは回数で止める、ブラウザの合い言葉は URL に載せない（ログに残さない）
- LLM の返事は、決まった型と決まりの範囲でしか受けつけない。プレイヤーが文章で GM をだましても、賽や HP や金貨は書きかえられない
- ほかの仕組みのログインを引きつぎたいときは、差しこみ部品を書く（`packages/server/src/plugin.ts`、`.env` の `AUTH_PLUGIN`）
