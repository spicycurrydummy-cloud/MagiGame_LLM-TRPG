#!/usr/bin/env bash
# 冒険酒場 踊る大鍋亭 を、自分の PC で立てて友人と遊ぶための支度をする（宿主の PC でだけ動かす）。
#
#   ./setup.sh           足りないものを調べ、入れてよいか 1 つずつ聞きながら支度する
#   ./setup.sh --check   調べるだけ（何も入れない・何も変えない）
#   ./setup.sh --yes     聞かずに全部「はい」で進める（GM のモデルは 8 GB ほど落とす）
#   ./setup.sh --start   支度のあと、そのまま「npm run share」で立てる
#
# 調べるもの: Node.js 22 以上 / このゲームの部品（npm install）/ Ollama と GM のモデル / cloudflared
# 友人の側には何も要らない（ブラウザだけ）。くわしい説明は docs/hosting.md。
# Windows では Git Bash か WSL で動かす（PowerShell だけで進めるなら docs/hosting.md の手順を手で）。
set -uo pipefail
cd "$(dirname "$0")"

MODE=ask
START=0
for arg in "$@"; do
  case "$arg" in
    --check) MODE=check ;;
    --yes | -y) MODE=yes ;;
    --start) START=1 ;;
    -h | --help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "分からない指定です: $arg（--help で使い方）" >&2; exit 2 ;;
  esac
done

if [[ -t 1 ]]; then B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; N=$'\e[0m'; else B=; G=; Y=; R=; N=; fi
ok() { echo "  ${G}✓${N} $*"; }
warn() { echo "  ${Y}!${N} $*"; TODO=$((TODO + 1)); }
bad() { echo "  ${R}✗${N} $*"; BLOCK=$((BLOCK + 1)); }
note() { echo "      $*"; }
section() { echo; echo "${B}$*${N}"; }
TODO=0
BLOCK=0

# 「はい」なら 0。--check では聞かずに「いいえ」、--yes では聞かずに「はい」
confirm() {
  [[ $MODE == check ]] && return 1
  [[ $MODE == yes ]] && return 0
  [[ -t 0 ]] || return 1
  local a
  read -r -p "      $* [y/N] " a
  [[ $a == y || $a == Y || $a == yes ]]
}

case "$(uname -s)" in
  Linux*) OS=linux ;;
  Darwin*) OS=mac ;;
  MINGW* | MSYS* | CYGWIN*) OS=windows ;;
  *) OS=other ;;
esac
case "$(uname -m)" in
  x86_64 | amd64) ARCH=amd64 ;;
  aarch64 | arm64) ARCH=arm64 ;;
  *) ARCH=other ;;
esac

# .env に書いてあれば、その値を使う（書いてなければ既定）
envval() {
  local v=""
  [[ -f .env ]] && v="$(grep -E "^$1=" .env | tail -n 1 | cut -d= -f2- | tr -d '\r')"
  echo "${v:-$2}"
}
PORT="$(envval PORT 8793)"
MODEL="$(envval LLM_MODEL gemma4:12b)"
OLLAMA_URL="$(envval OLLAMA_URL http://127.0.0.1:11434)"

echo "${B}冒険酒場 踊る大鍋亭 ── 宿主の支度${N}"

# ---- 1. Node.js ----
section "1. Node.js（22 以上）"
if command -v node > /dev/null 2>&1 && command -v npm > /dev/null 2>&1; then
  NODE_V="$(node -v)"
  NODE_MAJOR="${NODE_V#v}"; NODE_MAJOR="${NODE_MAJOR%%.*}"
  if ((NODE_MAJOR >= 22)); then ok "Node.js $NODE_V"; else
    bad "Node.js $NODE_V は古すぎます。22 以上を入れてください"
    note "https://nodejs.org/ から LTS 版を入れなおす"
  fi
else
  bad "Node.js が見つかりません"
  case $OS in
    windows) note "winget install OpenJS.NodeJS.LTS  （または https://nodejs.org/ ）" ;;
    mac) note "brew install node  （または https://nodejs.org/ ）" ;;
    *) note "https://nodejs.org/ の LTS 版、または nvm（https://github.com/nvm-sh/nvm）で 22 以上を入れる" ;;
  esac
  note "入れたら、端末を開きなおして、もう一度 ./setup.sh"
fi

# ---- 2. ゲームの部品 ----
section "2. このゲームの部品（npm install）"
if ((BLOCK > 0)); then
  warn "Node.js を入れてから、もう一度 ./setup.sh"
elif [[ -d node_modules && node_modules -nt package-lock.json ]]; then
  ok "入っています"
elif confirm "部品を入れますか（npm install。数分かかることがあります）"; then
  if npm install; then ok "入れました"; else bad "npm install に失敗しました。上の出力を見てください"; fi
else
  warn "まだ入っていません。入れるには: npm install"
fi

# ---- 3. Ollama と GM のモデル ----
section "3. GM（Ollama と $MODEL）"
# 動いているかどうかを先に見る（Docker などで動かしていて、ollama コマンドがない PC もある）
if curl -fsS -m 5 "$OLLAMA_URL/api/tags" > /dev/null 2>&1; then
  ok "Ollama が動いています（$OLLAMA_URL）"
  if curl -fsS -m 5 "$OLLAMA_URL/api/tags" | grep -q "\"$MODEL\""; then
    ok "GM のモデル $MODEL があります"
  else
    echo "  ${Y}!${N} GM のモデル $MODEL がまだありません（8 GB ほど。グラフィックボードのメモリは 10 GB ほど要ります）"
    note "足りない PC では、小さいモデルを .env の LLM_MODEL に書いてから ./setup.sh をやりなおす"
    if command -v ollama > /dev/null 2>&1 && confirm "いま落としますか（ollama pull $MODEL。回線によっては数十分）"; then
      if ollama pull "$MODEL"; then ok "落としました"; else bad "ollama pull に失敗しました"; fi
    else
      TODO=$((TODO + 1))
      note "あとで落とすには: ollama pull $MODEL"
    fi
  fi
elif command -v ollama > /dev/null 2>&1; then
  warn "Ollama は入っていますが、動いていません（$OLLAMA_URL に届きません）"
  note "Ollama のアプリを開くか、別の端末で: ollama serve"
  note "動かしたら、もう一度 ./setup.sh"
else
  warn "Ollama が見つかりません。GM を動かすのに要ります（これは手で入れてください）"
  case $OS in
    linux) note "curl -fsSL https://ollama.com/install.sh | sh" ;;
    mac) note "https://ollama.com/download  （または brew install ollama）" ;;
    windows) note "winget install Ollama.Ollama  （または https://ollama.com/download ）" ;;
    *) note "https://ollama.com/download" ;;
  esac
  note "入れたら、もう一度 ./setup.sh（GM のモデルを落とします）"
fi

# ---- 4. cloudflared ----
section "4. cloudflared（友人に何も入れさせずに、外から入れるようにする道具）"
note "登録もアカウントも要りません。ルータの設定も変えません。"
CF_LOCAL="tools/cloudflared"
[[ $OS == windows ]] && CF_LOCAL="tools/cloudflared.exe"
CF_ENV="$(envval CLOUDFLARED "")"
if [[ -n $CF_ENV && -x $CF_ENV ]]; then
  ok "あります（.env の CLOUDFLARED: $CF_ENV）"
elif command -v cloudflared > /dev/null 2>&1; then
  ok "あります（$(command -v cloudflared)）"
elif [[ -x $CF_LOCAL ]]; then
  ok "あります（このフォルダの $CF_LOCAL）"
else
  REL="https://github.com/cloudflare/cloudflared/releases/latest/download"
  case "$OS-$ARCH" in
    linux-amd64 | linux-arm64) CF_URL="$REL/cloudflared-linux-$ARCH" ;;
    mac-amd64 | mac-arm64) CF_URL="$REL/cloudflared-darwin-$ARCH.tgz" ;;
    windows-amd64) CF_URL="$REL/cloudflared-windows-amd64.exe" ;;
    *) CF_URL="" ;;
  esac
  echo "  ${Y}!${N} cloudflared が見つかりません"
  if [[ -n $CF_URL ]] && confirm "このフォルダの $CF_LOCAL に落としますか（Cloudflare の公式の配布物。PC のほかの場所は触りません）"; then
    mkdir -p tools
    if [[ $CF_URL == *.tgz ]]; then
      curl -fL --progress-bar "$CF_URL" | tar -xz -C tools cloudflared
    else
      curl -fL --progress-bar -o "$CF_LOCAL" "$CF_URL"
    fi
    chmod +x "$CF_LOCAL" 2> /dev/null
    if "$CF_LOCAL" --version > /dev/null 2>&1; then
      ok "入れました（$("$CF_LOCAL" --version | head -n 1)）"
    else
      rm -f "$CF_LOCAL"
      bad "落とせませんでした。下のやりかたで手で入れてください"
      CF_URL=""
    fi
  else
    TODO=$((TODO + 1))
  fi
  if [[ ! -x $CF_LOCAL ]]; then
    case $OS in
      windows) note "手で入れるなら: winget install --id Cloudflare.cloudflared" ;;
      mac) note "手で入れるなら: brew install cloudflared" ;;
      *) note "手で入れるなら: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/" ;;
    esac
    note "入れた場所が PATH にないときは、.env の CLOUDFLARED に実行ファイルの場所を書く"
  fi
fi

# ---- 5. ポート ----
section "5. ポート（$PORT と $((PORT + 100))）"
port_busy() {
  if command -v ss > /dev/null 2>&1; then ss -ltn 2> /dev/null | grep -qE "[:.]$1[[:space:]]"
  elif command -v lsof > /dev/null 2>&1; then lsof -iTCP:"$1" -sTCP:LISTEN > /dev/null 2>&1
  else return 1; fi
}
if port_busy "$PORT"; then
  warn "ポート $PORT は、もう使われています（このゲームがすでに動いているなら、そのままで構いません）"
  note "ほかのソフトが使っているなら、.env に PORT=（空いている番号）を書く"
else
  ok "空いています"
fi

# ---- まとめ ----
section "立てかた"
if ((BLOCK > 0)); then
  echo "  ${R}まだ立てられません。${N}上の ✗ を直してから、もう一度 ./setup.sh を動かしてください。"
  exit 1
fi
if ((TODO > 0)); then
  echo "  ${Y}! が $TODO つ残っています。${N}上の案内のとおりに済ませてから、もう一度 ./setup.sh を動かすと確かめられます。"
else
  echo "  ${G}支度はできています。${N}"
fi
cat << EOF

  1) 立てる（この端末は開いたままにする。止めるときは Ctrl+C）
       npm run share
  2) 端末に出る「宿主の帳場（管理画面）」の URL を、この PC のブラウザで開く
  3) 管理画面で、自分のぶんと友人のぶんの「入口」を作り、URL を本人にだけ送る
     友人は、その URL を開くだけで入れる（何も入れなくてよい）
  4) 次に遊ぶ日は、また npm run share。URL が変わるので、
     管理画面の「入口を写す」で、その日の URL を写して送る（作りなおしは要らない）

  冒険者と記録は data/ フォルダに残る。入口の URL は鍵と同じなので、人に見える場所には貼らない。
  くわしくは docs/hosting.md。
EOF

if ((START == 1)); then
  if ((TODO > 0)); then
    echo; echo "  ! が残っているので、--start は取りやめました。"
    exit 1
  fi
  echo
  exec npm run share
fi
