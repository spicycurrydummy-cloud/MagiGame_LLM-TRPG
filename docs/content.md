# 中身を差しかえる・足す

絵とシナリオは、プログラムとは別に `content/` フォルダへまとめてある。ファイルを置きかえる・フォルダを足すだけでよく、ビルドのやりなおしは要らない。

```
content/
  img/                    画面の絵（背景・肖像・おとも・料理）
  scenarios/
    01-sewer/
      scenario.json       シナリオの本文
      cover.jpg           表紙の絵（なくてもよい）
    02-feast/ …
```

置き場所を変えたいときは、`.env` の `CONTENT_DIR` にフォルダを書く（自分の中身を、リポジトリの外で持てる）。

## 絵を差しかえる

`content/img/` のファイルを、**同じ名前**で置きかえる。ブラウザを読みこみなおせば変わる（5 分ほど前の絵が残ることがある）。

| 名前 | 何の絵か | 縦横 |
| --- | --- | --- |
| `bg-inn.jpg`・`bg-explore.jpg`・`bg-battle.jpg` | 背景（宿・探索・戦闘） | 横長 |
| `p-<クラス>-<0〜7>.jpg` | 冒険者の肖像。クラスは `fighter`・`rogue`・`ranger`・`cleric`・`mage`・`bard` | 正方形 |
| `c-<クラス>.jpg` | おともの肖像（`fighter`・`ranger`・`cleric`・`mage`） | 正方形 |
| `meal-<料理>.jpg` | 宿の料理 | 横長 |

使えるのは jpg・png・webp だが、名前（拡張子も）は元のままにする。

## シナリオを足す

`content/scenarios/` に、フォルダを 1 つ足す。中に `scenario.json` を置く（表紙にしたい絵があれば `cover.jpg`）。**卓を立てるときに読み直される**ので、サーバは止めなくてよい。招待制なら、管理画面の「シナリオの棚」で読めたかどうかが分かる（読めなかったフォルダは、わけが出る）。

- 並ぶ順は、フォルダ名の順
- 名前が `_` で始まるフォルダは読まない（下書き置き場に使える）
- 人からもらうときは、フォルダごと受けとって置くだけ。渡すときも、フォルダを zip にして送ればよい
- もう始まっている冒険は、始めたときの本文を記録に持っている。あとからファイルを書きかえても消しても、続きは変わらない

### scenario.json の書きかた

いちばん分かりやすい見本は `content/scenarios/01-sewer/scenario.json`。

```json
{
  "title": "地下水路の影喰い",
  "stage": "港町カナリエの倉庫街と地下水路",
  "blurb": "卓に見せるあらすじ。真相は書かない。",
  "length": "short",
  "danger": 1,
  "truth": "GM だけが知る真相。だれが・なぜ・どうやって。戦わずに済む道があれば、それも書く。",
  "success": "うまくいったときの結末。",
  "failure": "しくじったときの結末。",
  "npcs": [
    { "name": "マルタ", "alias": "インクの染みた指の女", "role": "商人組合の書記。依頼人", "want": "何を望んでいるか", "knows": "何を知っているか" }
  ],
  "scenes": [
    {
      "title": "炉ばたの依頼",
      "place": "踊る大鍋亭の大広間",
      "goal": "この場面で果たすこと（道すじは決めない）",
      "exits": "次の場面へ進むきっかけ",
      "opening": "場面の始まりに GM が語る材料。目に見えるもの・匂い・音。",
      "enemies": [],
      "clues": ["見つかる手がかり"],
      "chapter": 1,
      "boss": false,
      "safe": false
    }
  ]
}
```

| 項目 | 要るか | 中身 |
| --- | --- | --- |
| `title` | 要る | 題。24 文字まで |
| `stage` | 要る | 舞台をひとことで。30 文字まで |
| `blurb` | 要る | 卓に見せるあらすじ。260 文字まで |
| `length` | 要る | `short`（場面 4 つほど・1 章）／`medium`（7 つほど・2 章）／`long`（13 ほど・4 章）。報酬の大きさが決まる |
| `danger` | | おすすめの危険度 1〜3。書かなければ 2 |
| `truth` | 要る | 真相。プレイヤーには見えない。800 文字まで |
| `success`・`failure` | 要る | 結末。300 文字まで |
| `npcs` | | 登場人物。6 人まで。`name` は肩書きを付けず名前だけ。`alias` は、その人の名をまだ知らない者から見た呼び名（見た目か肩書き。正体は書かない） |
| `scenes` | 要る | 場面を、進む順に。16 まで |
| `id` | | 書かなければフォルダ名から決まる（半角の英小文字・数字・ハイフン） |

場面（`scenes`）の項目:

| 項目 | 要るか | 中身 |
| --- | --- | --- |
| `title`・`place`・`goal`・`exits`・`opening` | 要る | 上の見本のとおり。`opening` は 300 文字、`goal`・`exits` は 160 文字まで |
| `enemies` | | 出てくるかもしれない敵。下の表の id で書く。数と強さは、一行の人数とレベルに合わせて決まりのほうが決める |
| `clues` | | 手がかり。4 つまで |
| `chapter` | | 第何章か。書かなければ 1。章が変わるところで報酬と成長がある |
| `boss` | | 山場なら `true`（敵が手強くなる） |
| `safe` | | 大休憩ができる場面なら `true` |

人物の名前は、一行が物語の中で知る（語りやセリフに名前が出る）まで、手帳の手がかり・場面の名前・戦闘の表示では `alias` に置きかえて見せる。あらすじ（`blurb`）や題に書いた名前は、はじめから知っているものとして扱う。場面の `title` には、まだ出ていない人物の名前を書いても隠れるが、`alias` が入ると不自然になることがあるので、名前を入れないほうがよい。

文章を長くしすぎないこと。GM（ローカルの LLM）が 1 度に読める量にはかぎりがあるので、上の文字数を超えると読みこまない。

### 使える敵

| id | 名 | 強さ | 種類 |
| --- | --- | --- | --- |
| `giant_rat` | 大鼠 | 0.25 | beast |
| `bat_swarm` | 吸血蝙蝠の群れ | 0.5 | beast |
| `goblin` | ゴブリン | 0.5 | humanoid |
| `goblin_archer` | ゴブリンの射手 | 0.5 | humanoid |
| `bandit` | 野盗 | 0.5 | humanoid |
| `skeleton` | 骸骨兵 | 0.5 | undead |
| `wolf` | 森狼 | 0.5 | beast |
| `boar` | 牙猪 | 0.5 | beast |
| `giant_spider` | 大蜘蛛 | 1 | beast |
| `zombie` | 動く屍 | 0.5 | undead |
| `cultist` | 邪教の徒 | 0.5 | humanoid |
| `slime` | 粘液塊 | 1 | monster |
| `orc` | オーク | 1 | humanoid |
| `bandit_captain` | 野盗の頭 | 2 | humanoid |
| `dark_acolyte` | 闇の祭司 | 2 | humanoid |
| `ghoul` | 食屍鬼 | 1 | undead |
| `harpy` | ハーピー | 1 | monster |
| `giant_toad` | 大蝦蟇 | 1 | beast |
| `river_pike` | 人喰い大魚 | 1 | beast |
| `ogre` | オーガ | 2 | monster |
| `living_armor` | 動く鎧 | 2 | construct |
| `wight` | 塚人 | 3 | undead |
| `minotaur` | ミノタウロス | 3 | monster |
| `owlbear` | 梟熊 | 3 | beast |
| `gargoyle` | ガーゴイル | 2 | construct |
| `basilisk` | バジリスク | 3 | monster |
| `necromancer` | 死霊術師 | 4 | humanoid |
| `troll` | トロル | 5 | monster |
| `wyvern` | ワイバーン | 6 | dragon |
| `young_dragon` | 若き赤竜 | 10 | dragon |

種類が `undead`・`construct` の敵は心がなく、降参も逃走もしない。数字（HP や攻撃）は決まりのほうにあり、シナリオからは変えられない。

## 冒険者について

冒険者（キャラクターシート）は、遊ぶ人ごとの記録として `data/` の中に保存していて、`content/` には入らない。
