// 卓の WebSocket。切れたら数秒おきにつなぎ直す。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage, RoomView, ServerMessage } from '@trpg-kagaribi/shared';
import { hello, wsUrl } from './api.ts';

export interface RoomConn {
  room: RoomView | null;
  /** room を受け取った時刻（残り時間を数えるのに使う） */
  stamp: number;
  connected: boolean;
  closed: string | null;
  error: string | null;
  clearError: () => void;
  send: (msg: ClientMessage) => void;
}

export function useRoom(code: string): RoomConn {
  const [room, setRoom] = useState<RoomView | null>(null);
  const [stamp, setStamp] = useState(0);
  const [connected, setConnected] = useState(false);
  const [closed, setClosed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let stop = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let fails = 0;
    let got = false;
    const connect = () => {
      if (stop) return;
      const ws = new WebSocket(wsUrl(code));
      wsRef.current = ws;
      ws.onopen = () => {
        ws.send(JSON.stringify(hello()));
        fails = 0;
        setConnected(true);
      };
      ws.onmessage = (ev) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(ev.data)) as ServerMessage;
        } catch {
          return;
        }
        if (msg.t === 'room') {
          got = true;
          setRoom(msg.room);
          setStamp(Date.now());
        } else if (msg.t === 'error') {
          setError(msg.message);
        } else if (msg.t === 'closed') {
          stop = true;
          setClosed(msg.reason);
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (stop) return;
        fails++;
        // 一度もつながらないまま何度も切れるなら、卓がないとみなす
        if (fails >= 4 && !got) {
          setClosed((c) => c ?? '卓につながらない。合言葉が違うか、卓がもう畳まれている。');
          stop = true;
          return;
        }
        retry = setTimeout(connect, 2500);
      };
    };
    connect();
    return () => {
      stop = true;
      if (retry) clearTimeout(retry);
      wsRef.current?.close();
    };
    // eslint-disable-next-line
  }, [code]);

  const send = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    else setError('卓との糸が切れている。つなぎ直すまで、しばし待たれよ');
  }, []);

  return { room, stamp, connected, closed, error, clearError: useCallback(() => setError(null), []), send };
}
