#!/bin/bash
# 冒険酒場 踊る大鍋亭 のゲームサーバを、ターミナルを閉じても動き続けるように起動・停止する。
#
#   ./server.sh start     画面をビルドしてから、裏で起動する（ログは data/server-8793.log）
#   ./server.sh stop      止める
#   ./server.sh restart   止めてから起動しなおす（コードを変えたあとに）
#   ./server.sh status    動いているかどうか
#   ./server.sh log       ログを流し見する（Ctrl+C で抜ける。サーバは止まらない）
#
# PORT・GAME_DATA_DIR などの環境変数は、そのまま引き継ぐ（例: PORT=8790 ./server.sh start）。.env に書いてもよい。
# 起動時のビルドを飛ばすときは NO_BUILD=1。
set -euo pipefail

cd "$(dirname "$0")"
PORT="${PORT:-8793}"
DATA_DIR="${GAME_DATA_DIR:-$PWD/data}"
PID_FILE="$DATA_DIR/server-$PORT.pid"
LOG_FILE="$DATA_DIR/server-$PORT.log"
mkdir -p "$DATA_DIR"

running() {
  [[ -f "$PID_FILE" ]] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null
}

listening() {
  ss -ltn "sport = :$PORT" 2>/dev/null | grep -q LISTEN
}

start() {
  if running; then
    echo "もう動いています（pid $(cat "$PID_FILE")、ポート $PORT）"
    return 0
  fi
  if listening; then
    echo "ポート $PORT は、ほかのプロセスが使っています（このスクリプトで起動したものではありません）" >&2
    return 1
  fi
  if [[ -z "${NO_BUILD:-}" ]]; then
    echo "画面をビルドしています…"
    npm run build > "$LOG_FILE.build" 2>&1 || { echo "ビルドに失敗しました（$LOG_FILE.build）" >&2; return 1; }
  fi
  # setsid で新しいプロセスグループにして、npm → tsx → node をまとめて止められるようにする
  PORT="$PORT" setsid nohup npm start >> "$LOG_FILE" 2>&1 < /dev/null &
  echo $! > "$PID_FILE"
  for _ in $(seq 1 30); do
    if listening; then
      echo "起動しました: http://$(hostname -I | awk '{print $1}'):$PORT （pid $(cat "$PID_FILE")、ログ $LOG_FILE）"
      return 0
    fi
    if ! running; then
      echo "起動に失敗しました。ログの最後:" >&2
      tail -n 20 "$LOG_FILE" >&2
      rm -f "$PID_FILE"
      return 1
    fi
    sleep 1
  done
  echo "30 秒たってもポート $PORT が開きません。ログを見てください: $LOG_FILE" >&2
  return 1
}

stop() {
  if ! running; then
    rm -f "$PID_FILE"
    echo "動いていません（ポート $PORT）"
    return 0
  fi
  local pid
  pid="$(cat "$PID_FILE")"
  # プロセスグループごと止める（まずやさしく、10 秒で止まらなければ強制）
  kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
  for _ in $(seq 1 10); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 1
  done
  if kill -0 "$pid" 2>/dev/null; then
    kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null || true
  fi
  rm -f "$PID_FILE"
  echo "止めました（ポート $PORT）"
}

status() {
  if running; then
    echo "動いています（pid $(cat "$PID_FILE")、ポート $PORT、ログ $LOG_FILE）"
  elif listening; then
    echo "ポート $PORT は開いていますが、このスクリプトで起動したものではありません"
  else
    echo "止まっています（ポート $PORT）"
  fi
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  restart) stop; start ;;
  status) status ;;
  log) tail -n 50 -f "$LOG_FILE" ;;
  *)
    echo "使い方: $0 {start|stop|restart|status|log}" >&2
    exit 2
    ;;
esac
