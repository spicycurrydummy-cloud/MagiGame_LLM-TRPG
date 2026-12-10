import { useCallback, useEffect, useState } from 'react';
import { NAME_MAX, type Me } from '@trpg-kagaribi/shared';
import { api, localIdentity, saveLocalIdentity } from './api.ts';
import { setMood } from './audio.ts';
import { GlossaryModal } from './Glossary.tsx';
import { Inn } from './Inn.tsx';
import { Lobby } from './Lobby.tsx';
import { Play } from './Play.tsx';
import { AudioControls, TipLayer } from './ui.tsx';
import { useRoom } from './useRoom.ts';

/** URL の ?room=CODE（または #CODE）から卓の合言葉を読む */
function roomFromUrl(): string | null {
  const q = new URLSearchParams(location.search).get('room') ?? location.hash.replace(/^#\/?(room=)?/, '');
  const code = q.trim().toUpperCase();
  return /^[A-Z0-9]{3,8}$/.test(code) ? code : null;
}

function NameEntry({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const submit = () => {
    const n = name.trim();
    if (!n) return;
    saveLocalIdentity(n);
    onDone();
  };
  return (
    <div className="gate">
      <div className="gate-card">
        <h1><span className="eyebrow">冒険酒場</span>踊る大鍋亭</h1>
        <p className="tagline">扉を押すと、炉の火と煮込みの匂い。帳場の主人が顔を上げる。</p>
        <p>「見ない顔だね。宿帳に名を」</p>
        <input value={name} maxLength={NAME_MAX} placeholder="あなたの名" autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && submit()} />
        <button className="primary big" disabled={!name.trim()} onClick={submit}>宿帳に記す</button>
        <p className="muted small">ここで記した名と冒険者は、このブラウザが覚えている。</p>
      </div>
    </div>
  );
}

/** URL の #invite=… から招待の文を読む（# より後ろはサーバに送られないので、ログに残らない） */
function inviteFromUrl(): string {
  return new URLSearchParams(location.hash.slice(1)).get('invite')?.trim() ?? '';
}

/** 招待制の宿: 宿主からもらった入口の文で、このブラウザを宿帳に結びつける。入口の URL を開いたなら、何も入れずに通す */
function InviteEntry({ onDone }: { onDone: () => void }) {
  const [invite, setInvite] = useState(inviteFromUrl);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(() => !!inviteFromUrl());
  // 入口の URL を丸ごと貼られても、文だけを取り出す
  const code = (invite.split('invite=').pop() ?? '').trim();
  const submit = async (c: string) => {
    if (!c) return;
    setBusy(true);
    setError('');
    // 名は宿主が宿帳に記したものを使う。ここでは、このブラウザの合い言葉だけを作る
    saveLocalIdentity(localIdentity()?.name ?? '客人');
    try {
      await api.join(c, '');
      // 入口の文を URL から消す（卓の指定 ?room= は残す）
      history.replaceState(null, '', location.pathname + location.search);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  useEffect(() => {
    const c = inviteFromUrl();
    if (c) void submit(c);
    // 開いたときに 1 度だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (busy && !error) return <div className="gate"><p className="thinking">帳場の主人が、宿帳を確かめている…</p></div>;
  return (
    <div className="gate">
      <div className="gate-card">
        <h1><span className="eyebrow">冒険酒場</span>踊る大鍋亭</h1>
        <p className="tagline">扉には「招かれた者のみ」の札。帳場の主人が、こちらを値踏みしている。</p>
        <p>「入口の文を拝見」</p>
        <input value={invite} maxLength={400} placeholder="宿主からもらった入口の URL" autoFocus onChange={(e) => setInvite(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void submit(code)} />
        {error && <p className="error">{error}</p>}
        <button className="primary big" disabled={!code || busy} onClick={() => void submit(code)}>扉を叩く</button>
        <p className="muted small">宿主からもらった入口の URL を開けば、そのまま入れる。入口が変わったときや、別の端末で入るときも、同じようにもらった URL を開く。</p>
      </div>
    </div>
  );
}

function RoomScreen({ code, onExit, invite }: { code: string; onExit: () => void; invite: boolean }) {
  const conn = useRoom(code);
  const [glossary, setGlossary] = useState(false);
  const { room } = conn;

  useEffect(() => {
    if (room?.phase === 'lobby') setMood('inn');
  }, [room?.phase]);

  if (conn.closed) {
    return (
      <div className="gate">
        <div className="gate-card">
          <h2>卓は畳まれた</h2>
          <p>{conn.closed}</p>
          <button className="primary" onClick={onExit}>踊る大鍋亭へ戻る</button>
        </div>
      </div>
    );
  }
  if (!room) {
    return (
      <div className="gate">
        <div className="gate-card">
          <p className="thinking">卓「{code}」へ向かっている…</p>
          <button className="ghost" onClick={onExit}>引き返す</button>
        </div>
      </div>
    );
  }
  return (
    <>
      {!conn.connected && <div className="banner">卓との糸が切れた。つなぎ直している…</div>}
      {conn.error && <div className="banner error" onClick={conn.clearError}>{conn.error}<small>（押して閉じる）</small></div>}
      {room.phase === 'play' && room.play ? (
        <Play room={room} send={conn.send} stamp={conn.stamp} onExit={onExit} onGlossary={() => setGlossary(true)} />
      ) : room.lobby ? (
        <div className="lobby-wrap">
          <header className="inn-head">
            <div>
              <h1>卓のロビー</h1>
              <p className="tagline">地図を広げ、杯を置き、行く先を決める。</p>
            </div>
            <div className="row">
              <span className="who">{room.you.name}</span>
              <button className="ghost" onClick={() => setGlossary(true)}>用語集</button>
              <AudioControls />
              <button className="ghost" onClick={() => { conn.send({ t: 'leave' }); onExit(); }}>宿へ戻る</button>
            </div>
          </header>
          <Lobby room={room} send={conn.send} invite={invite} />
        </div>
      ) : null}
      {glossary && <GlossaryModal onClose={() => setGlossary(false)} bestiary={room.play?.bestiary} recipes={room.play?.recipes} />}
    </>
  );
}

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [failed, setFailed] = useState('');
  const [code, setCode] = useState<string | null>(roomFromUrl);

  const load = useCallback(() => {
    setFailed('');
    api.me().then(setMe, (e: unknown) => setFailed(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(load, [load]);
  // もう入っているブラウザで入口の URL を開いたら、文だけを URL から消す
  useEffect(() => {
    if (me?.id && inviteFromUrl()) history.replaceState(null, '', location.pathname + location.search);
  }, [me]);

  useEffect(() => {
    const onPop = () => setCode(roomFromUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const enter = (c: string) => {
    history.pushState(null, '', `/?room=${c}`);
    setCode(c);
  };
  const exit = () => {
    history.pushState(null, '', '/');
    setCode(null);
    load();
  };

  let body;
  if (failed) {
    body = (
      <div className="gate">
        <div className="gate-card">
          <h2>宿の扉が開かない</h2>
          <p>{failed}</p>
          <button className="primary" onClick={load}>もう一度叩く</button>
        </div>
      </div>
    );
  } else if (!me) {
    body = <div className="gate"><p className="thinking">扉を押している…</p></div>;
  } else if (me.id === null) {
    body = me.access === 'invite' ? <InviteEntry onDone={load} /> : <NameEntry onDone={load} />;
  } else if (code) {
    body = <RoomScreen key={code} code={code} onExit={exit} invite={me.access === 'invite'} />;
  } else {
    body = <Inn me={me} onEnterRoom={enter} />;
  }
  return (
    <>
      {body}
      <TipLayer />
    </>
  );
}
