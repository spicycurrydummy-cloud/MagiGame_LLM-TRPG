// 卓のロビー。シナリオ・危険度・連れていく冒険者を決める。卓主だけが変えられる項目は、ほかの人には読むだけ。
import { useState } from 'react';
import {
  CLASSES, COMPANION_KINDS, DANGERS, HARD_MAX_PLAYERS, LENGTHS, MAX_COMPANIONS, ORIGINS, TEXT_MAX, dangerOf,
  type ClientMessage, type CompanionKind, type Danger, type Length, type RoomView, type ScenarioCard,
} from '@trpg-kagaribi/shared';
import { Confirm, Portrait, Term } from './ui.tsx';

function ScenarioCardView({ s, on, onPick }: { s: ScenarioCard; on: boolean; onPick?: () => void }) {
  const len = LENGTHS[s.length];
  return (
    <button className={`scenario-card ${on ? 'on' : ''}`} onClick={onPick} disabled={!onPick}>
      {/* 定番の筋書きには表紙がある。書き下ろしは探索の絵を使う */}
      <img className="cover" src={s.cover ?? '/img/bg-explore.jpg'} alt="" loading="lazy" />
      <div className="sc-head">
        <h3>{s.title}</h3>
        <span className="badge">{s.premade ? '定番' : '書き下ろし'}</span>
      </div>
      <p className="stage">{s.stage}</p>
      <p className="blurb">{s.blurb}</p>
      <p className="meta">
        {len.name}（{len.sessions}・{len.scenes} 場面ほど）／推奨 {dangerOf(s.danger).name}
      </p>
      <p className="meta">
        報酬の目安: 冒険点 {len.xp}・金貨 {len.gold}・{len.treasure}
      </p>
    </button>
  );
}

export function Lobby({ room, send, invite = false }: { room: RoomView; send: (m: ClientMessage) => void; invite?: boolean }) {
  const lobby = room.lobby!;
  const isHost = room.hostId === room.you.playerId;
  const mine = room.members.find((m) => m.playerId === room.you.playerId);
  const [length, setLength] = useState<Length>('short');
  const [hint, setHint] = useState('');
  const [askAbsent, setAskAbsent] = useState(false);
  const [copied, setCopied] = useState(false);

  const danger = dangerOf(lobby.danger);
  const pickable = lobby.myChars.filter((c) => (lobby.mode === 'continue' ? !!lobby.save && c.saveId === lobby.save.id : c.status === 'home'));
  const absent = lobby.save?.required.filter((r) => !r.present) ?? [];
  const needConsent = lobby.danger === 3;
  const allConsent = !needConsent || room.members.filter((m) => m.char).every((m) => m.consent);
  const anyChar = room.members.some((m) => m.char);
  const canStartNew = !!lobby.scenario && anyChar && allConsent && !lobby.generating && room.llm;
  const canStartCont = !!lobby.save && allConsent && room.llm;

  const toggleCompanion = (k: CompanionKind) => {
    const has = lobby.companions.includes(k);
    const next = has ? lobby.companions.filter((x) => x !== k) : [...lobby.companions, k].slice(0, MAX_COMPANIONS);
    send({ t: 'set_options', companions: next });
  };
  const copyLink = () => {
    void navigator.clipboard?.writeText(`${location.origin}/?room=${room.code}`).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="lobby">
      <section className="panel">
        <div className="row between wrap">
          <div>
            <h2>卓の合言葉</h2>
            <div className="row">
              <span className="room-code">{room.code}</span>
              <button className="mini" onClick={copyLink}>{copied ? '写した' : invite ? '卓の URL を写す' : '招きの文を写す'}</button>
            </div>
            {invite && <p className="muted small">この URL は、もう宿に入っている人むけ。まだの人には、宿主が帳場（管理画面）から「入口」を送る（卓へまっすぐ着く）。</p>}
          </div>
          {!room.llm && <p className="notice">GM が席を外している。戻るまで冒険は始められない。</p>}
        </div>
        <h4>卓についた者（{room.members.length} / {lobby.maxPlayers}）</h4>
        <div className="member-list">
          {room.members.map((m) => (
            <div key={m.playerId} className={`member ${m.connected ? '' : 'off'}`}>
              {m.char ? <Portrait cls={m.char.cls} portrait={m.char.portrait} size={40} /> : <span className="no-pc">？</span>}
              <div>
                <b>
                  {m.name}
                  {m.playerId === room.hostId && <span className="badge">卓主</span>}
                  {!m.connected && <span className="badge off">離席</span>}
                </b>
                <span>{m.char ? `${m.char.name}（${ORIGINS[m.char.origin].name}の${CLASSES[m.char.cls].name} Lv${m.char.level}）` : '冒険者を選んでいる…'}</span>
                {needConsent && m.char && <span className={m.consent ? 'ok' : 'wait'}>{m.consent ? '決死行に同意' : '同意待ち'}</span>}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="tabs">
          <button className={lobby.mode === 'new' ? 'on' : ''} disabled={!isHost} onClick={() => send({ t: 'set_mode', mode: 'new' })}>新たな冒険</button>
          <button className={lobby.mode === 'continue' ? 'on' : ''} disabled={!isHost} onClick={() => send({ t: 'set_mode', mode: 'continue' })}>前回の続き</button>
        </div>

        {lobby.mode === 'new' && (
          <>
            <h2>シナリオ</h2>
            <p className="muted small">書かれているのは大まかな筋だけ。真相を知るのは GM のみ。</p>
            <div className="card-grid scenarios">
              {lobby.scenarios.map((s) => (
                <ScenarioCardView key={s.id} s={s} on={lobby.scenario?.id === s.id} onPick={isHost ? () => send({ t: 'set_scenario', scenarioId: s.id }) : undefined} />
              ))}
            </div>
            {lobby.scenario && !lobby.scenarios.some((s) => s.id === lobby.scenario!.id) && (
              <div className="card-grid scenarios"><ScenarioCardView s={lobby.scenario} on /></div>
            )}

            <div className="generate">
              <h3>GM に書き下ろしてもらう</h3>
              {isHost ? (
                <div className="row wrap">
                  <select value={length} onChange={(e) => setLength(e.target.value as Length)} disabled={lobby.generating}>
                    {(Object.keys(LENGTHS) as Length[]).map((l) => (
                      <option key={l} value={l}>{LENGTHS[l].name}（{LENGTHS[l].sessions}）</option>
                    ))}
                  </select>
                  <input className="grow" value={hint} maxLength={TEXT_MAX} placeholder="望みがあればひとこと（例: 幽霊船と消えた積荷）" onChange={(e) => setHint(e.target.value)} disabled={lobby.generating} />
                  <button onClick={() => send({ t: 'generate', length, hint })} disabled={lobby.generating || !room.llm}>筋書きを頼む</button>
                </div>
              ) : (
                <p className="muted small">卓主が頼める。</p>
              )}
              {lobby.generating && <p className="thinking">GM が筆を走らせている… {lobby.genStep}<span className="muted small">（1〜2 分かかる。そのあいだに冒険者を選んでおける）</span></p>}
              {lobby.genError && <p className="error">{lobby.genError}</p>}
            </div>

            <h2>危険度</h2>
            <div className="pick-list three">
              {DANGERS.map((d) => (
                <button key={d.id} className={`pick danger-${d.id} ${lobby.danger === d.id ? 'on' : ''}`} disabled={!isHost} onClick={() => send({ t: 'set_options', danger: d.id as Danger })}>
                  <b>{d.name}<small>{d.tag}</small></b>
                  <span>{d.desc}</span>
                  <span className="meta">敵の強さ ×{d.budget}・冒険点 ×{d.xp}</span>
                </button>
              ))}
            </div>

            <h2>おとも</h2>
            <p className="muted small">人数が少ないときの助っ人（{MAX_COMPANIONS} 人まで）。戦いでは自ら動き、物語ではときおりひとこと添える。</p>
            <div className="pick-list two">
              {(Object.keys(COMPANION_KINDS) as CompanionKind[]).map((k) => (
                <button key={k} className={`pick ${lobby.companions.includes(k) ? 'on' : ''}`} disabled={!isHost || (!lobby.companions.includes(k) && lobby.companions.length >= MAX_COMPANIONS)} onClick={() => toggleCompanion(k)}>
                  <Portrait cls={COMPANION_KINDS[k].cls} portrait={0} size={44} companion />
                  <span className="pick-text">
                    <b>{COMPANION_KINDS[k].name}</b>
                    <span>{COMPANION_KINDS[k].desc}</span>
                  </span>
                </button>
              ))}
            </div>

            <div className="row">
              <label>
                卓の席数{' '}
                <input type="number" min={1} max={HARD_MAX_PLAYERS} value={lobby.maxPlayers} disabled={!isHost} onChange={(e) => send({ t: 'set_options', maxPlayers: Number(e.target.value) })} />
              </label>
              <span className="muted small">最大 {HARD_MAX_PLAYERS} 席。大所帯なら、道中で組を分けるとよい。</span>
            </div>
            <div className="row">
              <label className="toggle">
                <input type="checkbox" checked={lobby.listed} disabled={!isHost} onChange={(e) => send({ t: 'set_options', listed: e.target.checked })} /> 宿の一覧に載せる
              </label>
              <span className="muted small">{lobby.listed ? '宿にいる人は、一覧からこの卓につける。' : '合言葉か卓の URL を知っている人だけが、この卓につける。'}</span>
            </div>
          </>
        )}

        {lobby.mode === 'continue' && (
          <>
            <h2>続きを選ぶ</h2>
            {lobby.saves.length === 0 && <p className="muted">この卓の顔ぶれが加わっている、進行中の冒険はない。</p>}
            <div className="card-grid scenarios">
              {lobby.saves.map((s) => (
                <button key={s.id} className={`scenario-card ${lobby.save?.id === s.id ? 'on' : ''}`} disabled={!isHost} onClick={() => send({ t: 'load_save', saveId: s.id })}>
                  <div className="sc-head"><h3>{s.title}</h3><span className="badge">第 {s.chapter} 章 / {s.chapters}</span></div>
                  <p className="meta">{LENGTHS[s.length].name}・{dangerOf(s.danger).name}・{s.updatedAt.slice(0, 10)}</p>
                  {s.summary && <p className="blurb">{s.summary}</p>}
                  <p className="meta">{s.members.map((m) => m.name).join('、')}</p>
                </button>
              ))}
            </div>
            {lobby.save && (
              <div className="roster">
                <h3>顔ぶれの確認</h3>
                <p className="muted small">この冒険に名を連ねた者が、みな卓についているか。</p>
                {lobby.save.required.map((r) => (
                  <div key={r.charId} className={`roster-row ${r.present ? 'ok' : 'ng'}`}>
                    <span>{r.present ? '◆' : '◇'} {r.charName}</span>
                    <span>{r.ownerName}</span>
                    <b>{r.present ? '着席' : '不在'}</b>
                  </div>
                ))}
                {lobby.save.allPresent ? <p className="ok">全員そろった。いつでも発てる。</p> : <p className="wait">まだ {absent.length} 名が来ていない。そろうまで待つか、卓主の判断で<Term k="basic:absent">留守番</Term>にして発つこともできる。</p>}
              </div>
            )}
          </>
        )}
      </section>

      <section className="panel">
        <h2>連れていく冒険者</h2>
        {lobby.mode === 'continue' && !lobby.save && <p className="muted">まず続きを選ぶ。</p>}
        {pickable.length === 0 && (lobby.mode === 'new' || lobby.save) && (
          <p className="muted">{lobby.mode === 'new' ? '宿にいる冒険者がいない。踊る大鍋亭に戻って登録するか、留守の者を連れ戻す。' : 'この冒険に、あなたの冒険者は加わっていない。見守ることはできる。'}</p>
        )}
        <div className="card-grid">
          {pickable.map((c) => (
            <button key={c.id} className={`hero-card ${mine?.char?.id === c.id ? 'on' : ''}`} onClick={() => send({ t: 'pick_pc', charId: mine?.char?.id === c.id ? null : c.id })}>
              <Portrait cls={c.cls} portrait={c.portrait} size={60} />
              <div>
                <h3>{c.name}</h3>
                <p>{ORIGINS[c.origin].name}の{CLASSES[c.cls].name}　Lv {c.level}</p>
                {mine?.char?.id === c.id && <span className="badge up">この者で行く</span>}
              </div>
            </button>
          ))}
        </div>
        {lobby.mode === 'new' && lobby.myChars.some((c) => c.status === 'away') && (
          <p className="muted small"><Term k="basic:away">留守</Term>の者: {lobby.myChars.filter((c) => c.status === 'away').map((c) => c.name).join('、')}</p>
        )}

        {needConsent && mine?.char && (
          <label className="consent">
            <input type="checkbox" checked={mine.consent} onChange={(e) => send({ t: 'consent', ok: e.target.checked })} />
            <span><b>{danger.name}</b>に挑む。{danger.desc} それを承知のうえで、{mine.char.name} を連れていく。</span>
          </label>
        )}
      </section>

      <section className="panel start-panel">
        {isHost ? (
          lobby.mode === 'new' ? (
            <>
              <button className="primary big" disabled={!canStartNew} onClick={() => send({ t: 'start' })}>冒険を始める</button>
              <p className="muted small">
                {!lobby.scenario ? 'シナリオを選ぶ。' : !anyChar ? '冒険者を選ぶ。' : !allConsent ? '全員の同意を待っている。' : !room.llm ? 'GM が戻るのを待っている。' : `「${lobby.scenario.title}」— ${danger.name}。始めると記録が作られ、冒険者はこの冒険に出る。`}
              </p>
            </>
          ) : (
            <>
              <div className="row wrap center">
                <button className="primary big" disabled={!canStartCont || !lobby.save?.allPresent} onClick={() => send({ t: 'start' })}>続きから始める</button>
                {lobby.save && !lobby.save.allPresent && (
                  <button disabled={!canStartCont} onClick={() => setAskAbsent(true)}>いない者は留守番で始める</button>
                )}
              </div>
              <p className="muted small">{!lobby.save ? '続きを選ぶ。' : !room.llm ? 'GM が戻るのを待っている。' : lobby.save.allPresent ? '全員そろっている。' : '全員がそろうまで、通常の開始はできない。'}</p>
            </>
          )
        ) : (
          <p className="muted">卓主が出立を告げるのを待っている…</p>
        )}
      </section>

      {askAbsent && lobby.save && (
        <Confirm title="不在の者を留守番にする" yes="留守番にして発つ" onNo={() => setAskAbsent(false)} onYes={() => { setAskAbsent(false); send({ t: 'start', allowAbsent: true }); }}>
          <p>次の冒険者は、持ち主が卓にいないまま出立する。</p>
          <ul>
            {absent.map((r) => (
              <li key={r.charId}><b>{r.charName}</b>（{r.ownerName}）</li>
            ))}
          </ul>
          <p>留守番の者は一行についていくが、行動せず、狙われず、傷つかない。報酬は同じだけ受け取る。持ち主が後から来れば、次の場面の切れ目から復帰する。</p>
        </Confirm>
      )}
    </div>
  );
}
