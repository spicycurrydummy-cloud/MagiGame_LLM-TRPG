// 冒険の画面。まんなかに物語、左に組と仲間、右に自分の冒険者。狭い画面ではタブで切りかえる。
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CLASSES, ITEMS, RECIPES, SPELLS, TEXT_MAX, dangerOf, findRecipe, itemName,
  type ClientMessage, type GroupView, type LogEntry, type PcView, type PlayView, type RollInfo, type RoomView,
  INTENTS, INTENT_LIST,
} from '@trpg-kagaribi/shared';
import { setMood, sfx } from './audio.ts';
import { Combat } from './Combat.tsx';
import { LogLine } from './Log.tsx';
import { SheetView } from './Sheet.tsx';
import { AudioControls, Conds, Confirm, HpBar, Modal, Portrait, Term, useCountdown } from './ui.tsx';

const GROUP_STATUS: Record<GroupView['status'], string> = { idle: '待機', declaring: '相談中', gm: 'GM の語り待ち', rolling: '判定中', combat: '交戦中' };


function useLogEffects(play: PlayView): RollInfo | null {
  const last = useRef<number | null>(null);
  const [dice, setDice] = useState<RollInfo | null>(null);
  // 賽を片づけるタイマー。ログが続けて届いても取り消さない（取り消すと賽が出たままになる）
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  useEffect(() => {
    const maxId = play.log.reduce((n, e) => Math.max(n, e.id), 0);
    if (last.current === null) {
      // 入ってきたときに、過去のログの音をまとめて鳴らさない
      last.current = maxId;
      return;
    }
    const fresh = play.log.filter((e) => e.id > last.current!);
    last.current = maxId;
    if (fresh.length === 0) return;
    const kinds = new Set(fresh.map((e) => e.kind));
    const rolls = fresh.filter((e) => e.roll);
    if (rolls.length > 0) {
      const r = rolls[rolls.length - 1]!.roll!;
      sfx('dice');
      setDice(r);
      timers.current.forEach(clearTimeout);
      timers.current = [
        setTimeout(() => {
          if (r.success === true || r.crit) sfx('success');
          else if (r.success === false || r.fumble) sfx('fail');
        }, 650),
        setTimeout(() => setDice(null), 1700),
      ];
      return;
    }
    if (kinds.has('scene')) sfx('page');
    else if (kinds.has('combat')) sfx(fresh.some((e) => /呪文|唱え|魔法/.test(e.text)) ? 'spell' : 'sword');
    else if (kinds.has('reward')) sfx('coin');
    else if (kinds.has('gm')) sfx('page');
    return;
  }, [play.log]);
  return dice;
}

function DiceOverlay({ roll }: { roll: RollInfo }) {
  const [n, setN] = useState(1);
  const [done, setDone] = useState(false);
  useEffect(() => {
    setDone(false);
    const spin = setInterval(() => setN(1 + Math.floor(Math.random() * 20)), 60);
    const stop = setTimeout(() => {
      clearInterval(spin);
      setN(roll.die);
      setDone(true);
    }, 600);
    return () => {
      clearInterval(spin);
      clearTimeout(stop);
    };
  }, [roll]);
  const tone = !done ? '' : roll.crit ? 'crit' : roll.fumble ? 'fumble' : roll.success ? 'ok' : roll.success === false ? 'ng' : '';
  return (
    <div className="dice-overlay" aria-hidden>
      <div className={`big-die ${done ? 'done' : 'spin'} ${tone}`}>
        <svg viewBox="0 0 48 48">
          <path d="M24 3 L43 14 V34 L24 45 L5 34 V14 Z" />
          <path d="M24 3 L10 30 H38 Z M5 14 L10 30 L24 45 L38 30 L43 14" className="facet" />
        </svg>
        <b>{n}</b>
      </div>
      {done && <span className={`dice-verdict ${tone}`}>{roll.crit ? '大成功' : roll.fumble ? '大失敗' : roll.success ? '成功' : roll.success === false ? '失敗' : `${roll.total}`}</span>}
    </div>
  );
}

function PartyPanel({ play, send }: { play: PlayView; send: (m: ClientMessage) => void }) {
  const [askSplit, setAskSplit] = useState(false);
  const pcs = new Map(play.party.map((p) => [p.charId, p]));
  const row = (p: PcView) => (
    <div key={p.charId} className={`pc-row ${p.charId === play.me?.charId ? 'me' : ''} ${p.dead ? 'dead' : ''}`}>
      <Portrait cls={p.cls} portrait={p.portrait} size={36} dim={p.dead || p.absent} companion={p.companion} />
      <div>
        <b>
          {p.name}
          {p.companion && <span className="badge">おとも</span>}
          {p.absent && <Term k="basic:absent" className="badge off">留守番</Term>}
          {p.serious && <Term k="basic:serious" className="badge bad">重傷</Term>}
          {p.dead && <span className="badge bad">死亡</span>}
        </b>
        <span className="sub">
          {CLASSES[p.cls].name} Lv{p.level}
          {!p.companion && `・${p.ownerName}`}
        </span>
        <HpBar hp={p.hp} max={p.maxHp} state={p.hpState} />
        {p.maxMp ? <span className="mp">MP {p.mp} / {p.maxMp}</span> : null}
        <Conds conds={p.conds} />
      </div>
    </div>
  );
  return (
    <div className="party">
      {play.mergeRequests.map((r) => (
        <div key={r.groupId} className="merge-req">
          <span>{r.groupName}（{r.byName}）が合流を求めている。</span>
          <button className="mini primary" onClick={() => send({ t: 'merge_accept', groupId: r.groupId })}>受け入れる</button>
        </div>
      ))}
      {play.groups.map((g) => (
        <section key={g.id} className={`group ${g.mine ? 'mine' : ''}`}>
          <header>
            <h4>
              <Term k="basic:group">{g.name}</Term>
              {g.mine && <span className="badge up">自分の組</span>}
            </h4>
            <span className={`g-status s-${g.status}`}>{GROUP_STATUS[g.status]}</span>
          </header>
          {g.memberIds.map((id) => pcs.get(id)).filter((p): p is PcView => !!p).map(row)}
          {g.mine && play.me && g.memberIds.length > 1 && !play.combat && (
            <button className="mini" onClick={() => setAskSplit(true)}>別行動を取る</button>
          )}
          {!g.mine && play.me && !play.combat && (
            <button className="mini" onClick={() => send({ t: 'merge_request', groupId: g.id })}>合流を申し入れる</button>
          )}
        </section>
      ))}
      <p className="muted small">別の組で起きたことは、こちらには聞こえない。合流してから口で伝えること。</p>
      {askSplit && (
        <Confirm title="別行動を取る" yes="一行を離れる" onNo={() => setAskSplit(false)} onYes={() => { setAskSplit(false); send({ t: 'split' }); }}>
          <p>いまの組を離れ、ひとりの組を作る。以後、物語も相談も組ごとに分かれ、もとの組の様子は分からなくなる。</p>
          <p>戻るには、相手の組に合流を申し入れ、受け入れてもらう。</p>
        </Confirm>
      )}
    </div>
  );
}

function CookModal({ play, send, onClose }: { play: PlayView; send: (m: ClientMessage) => void; onClose: () => void }) {
  const items = play.me?.sheet.items ?? [];
  const have = [...new Set(items.filter((s) => ITEMS[s.itemId]?.kind === 'ingredient' && !s.name).map((s) => s.itemId))];
  const count = (id: string) => items.filter((s) => s.itemId === id && !s.name).reduce((n, s) => n + s.qty, 0);
  const [a, setA] = useState<string | null>(null);
  const [b, setB] = useState<string | null>(null);
  const toggle = (id: string) => {
    if (a === id && b === null) setA(null);
    else if (a === null) setA(id);
    else if (b === null && (id !== a || count(id) >= 2)) setB(id);
    else {
      setA(id);
      setB(null);
    }
  };
  const recipe = a && b ? findRecipe(a, b) : null;
  const known = recipe && play.recipes.includes(recipe.id);
  return (
    <Modal title="野営の料理" onClose={onClose}>
      <p>食材をふたつ選び、焚き火にかける。〈野外〉か〈手当て〉で標準の判定。うまくいけば、組の全員に次の大休憩まで効き目がある。</p>
      {have.length === 0 && <p className="muted">食材がない。獣を仕留めるか、野で探すか、市で買うか。</p>}
      <div className="chips">
        {have.map((id) => (
          <button key={id} className={`chip-btn ${a === id || b === id ? 'on' : ''}`} onClick={() => toggle(id)}>
            <Term k={`item:${id}`}>{ITEMS[id]!.name}</Term> ×{count(id)}
          </button>
        ))}
      </div>
      {a && b && (
        <p className="recipe-preview">
          {recipe ? (known ? <><b>{recipe.name}</b> — {recipe.effect}</> : 'まだ試したことのない組み合わせだ。何ができるかは、鍋のみぞ知る。') : 'この取り合わせでは、料理にならなそうだ。'}
        </p>
      )}
      {play.recipes.length > 0 && (
        <p className="muted small">覚えた料理: {play.recipes.map((id) => RECIPES.find((r) => r.id === id)?.name).filter(Boolean).join('、')}</p>
      )}
      <div className="row end">
        <button className="ghost" onClick={onClose}>やめておく</button>
        <button className="primary" disabled={!a || !b || !recipe} onClick={() => { if (a && b) send({ t: 'cook', a, b }); onClose(); }}>鍋にかける</button>
      </div>
    </Modal>
  );
}

function TurnPanel({ play, send, stamp, onCook }: { play: PlayView; send: (m: ClientMessage) => void; stamp: number; onCook: () => void }) {
  const turn = play.turn;
  const left = useCountdown(turn.deadlineMs, stamp);
  const me = play.me;
  const queue = turn.queue > 0 ? `（前に ${turn.queue} 件）` : '';

  if (turn.gmError) {
    return (
      <div className="turn-panel error-panel">
        <p>GM が言葉に詰まった: {turn.gmError}</p>
        <button onClick={() => send({ t: 'retry_gm' })}>もう一度うながす</button>
      </div>
    );
  }
  if (turn.phase === 'judging' || turn.phase === 'narrating') {
    return (
      <div className="turn-panel">
        <p className="thinking">
          <span className="quill" aria-hidden>✒</span>
          {turn.phase === 'judging' ? 'GM が宣言を吟味している…' : 'GM が物語を紡いでいる…'}
          {queue}
        </p>
        {turn.queued.length > 0 && (
          <div className="decl-list">
            <span className="muted small">次の手</span>
            {turn.queued.map((d) => <span key={d.charId} className="decl done" title={d.text}>◆ {d.name}<small>{tag(d.intent)}{d.text}</small></span>)}
          </div>
        )}
      </div>
    );
  }
  if (turn.phase === 'rolling') {
    const mine = turn.rolls.filter((r) => r.charId === me?.charId && !r.done);
    const others = turn.rolls.filter((r) => r.charId !== me?.charId && !r.done);
    return (
      <div className="turn-panel rolling">
        {mine.map((r) => (
          <div key={r.id} className="roll-ask">
            <div>
              <b>{r.skill ? <Term k={`skill:${r.skill}`}>{r.label}</Term> : r.label}</b>
              {r.edge !== 'none' && <Term k={r.edge === 'adv' ? 'basic:adv' : 'basic:dis'} className={`edge ${r.edge}`}>{r.edge === 'adv' ? '有利' : '不利'}</Term>}
              <p className="muted small">{r.reason}</p>
            </div>
            <button className="primary big" onClick={() => send({ t: 'roll', rollId: r.id })}>賽を振る</button>
          </div>
        ))}
        {others.length > 0 && <p className="muted small">{others.map((r) => r.name).join('、')} の判定を待っている…</p>}
        {mine.length === 0 && others.length === 0 && <p className="thinking">出目を数えている…</p>}
      </div>
    );
  }
  if (turn.phase !== 'free') return null;
  const waiting = turn.declarations.filter((d) => d.text === null && !d.passed);
  return (
    <div className="turn-panel">
      <div className="decl-list">
        {turn.declarations.map((d) => (
          <span key={d.charId} className={`decl ${d.text !== null ? 'done' : d.passed ? 'pass' : ''}`} title={d.text ?? ''}>
            {d.text !== null ? '◆' : d.passed ? '―' : '◇'} {d.name}
            {d.text !== null && <small>{tag(d.intent)}{d.text}</small>}
            {d.passed && <small>見送り</small>}
          </span>
        ))}
      </div>
      <div className="row between wrap">
        <span className="muted small">
          {turn.declarations.length === 0 ? '' : waiting.length === 0 ? '宣言が出そろった。' : `${waiting.map((d) => d.name).join('、')} の宣言を少し待つ（間に合わなければ次の手になる）。`}
          {left !== null && <span className={`timer ${left <= 8 ? 'hot' : ''}`}>締め切りまで {left} 秒</span>}
        </span>
        {me && (
          <span className="row">
            <button className="mini" disabled={play.scene.shortRestUsed} onClick={() => send({ t: 'rest', kind: 'short' })}>
              <Term k="basic:short_rest">小休憩</Term>
            </button>
            <button className="mini" disabled={!play.scene.safe} title={play.scene.safe ? '' : '安全な場所でなければ休めない'} onClick={() => send({ t: 'rest', kind: 'long' })}>
              <Term k="basic:long_rest">大休憩</Term>
            </button>
            {play.scene.canCook && <button className="mini" onClick={onCook}>野営の料理</button>}
          </span>
        )}
      </div>
    </div>
  );
}

const tag = (intent: string) => (intent !== 'free' && INTENTS[intent] ? `〔${INTENTS[intent]!.name}〕` : '');

function InputBar({ play, send }: { play: PlayView; send: (m: ClientMessage) => void }) {
  const [mode, setMode] = useState<'say' | 'declare'>('declare');
  const [text, setText] = useState('');
  // 行動の指針。free は「指針なし」（型にはまらない動き・いくつかの動きをまとめるとき）
  const [intent, setIntent] = useState('free');
  const chosen = INTENTS[intent] ?? INTENT_LIST[0]!;
  const ref = useRef<HTMLTextAreaElement>(null);
  const turn = play.turn;
  // GM が裁いている・語っているあいだは「次の手」として預けられる
  const queueing = !play.combat && (turn.phase === 'judging' || turn.phase === 'rolling' || turn.phase === 'narrating');
  const canDeclare = turn.phase === 'free' || queueing;
  const myQueued = turn.queued.find((d) => d.charId === play.me?.charId);
  const myDecl = queueing ? (myQueued ? { ...myQueued, passed: false } : undefined) : turn.declarations.find((d) => d.charId === play.me?.charId);
  const effective = canDeclare ? mode : 'say';

  // 預けた「次の手」が、戦いの始まりや場面の移りで流れたら、書いた文を入力欄に戻す（書いた文をなくさない）
  const lastQueued = useRef<{ text: string; intent: string } | null>(null);
  const cancelled = useRef(false);
  useEffect(() => {
    const prev = lastQueued.current;
    lastQueued.current = myQueued ? { text: myQueued.text, intent: myQueued.intent } : null;
    if (!prev || myQueued) return;
    const became = turn.declarations.some((d) => d.charId === play.me?.charId && d.text === prev.text);
    const judged = turn.phase === 'judging' || turn.phase === 'rolling' || turn.phase === 'narrating';
    if (!became && !judged && !cancelled.current) {
      setText((cur) => cur || prev.text);
      setMode('declare');
    }
    cancelled.current = false;
  }, [myQueued?.text, myQueued?.intent, turn.phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // 右の欄の「宣言に添える」から文を受け取る
  useEffect(() => {
    const onInsert = (e: Event) => {
      const t = (e as CustomEvent<string>).detail;
      setMode('declare');
      setText((prev) => (prev ? `${prev} ${t}` : t));
      ref.current?.focus();
    };
    window.addEventListener('kg-insert', onInsert);
    return () => window.removeEventListener('kg-insert', onInsert);
  }, []);

  const submit = () => {
    const t = text.trim();
    // 指針をえらんでいれば、文を書かなくても宣言できる
    if (!t && !(effective === 'declare' && intent !== 'free')) return;
    send(effective === 'declare' ? { t: 'declare', text: t, intent } : { t: 'say', text: t });
    setText('');
    if (effective === 'declare') setIntent('free');
  };
  if (!play.me) return <p className="muted center">冒険者を連れていないので、見守るのみ。</p>;
  return (
    <div className="input-bar">
      <div className="row between wrap">
        <div className="tabs small">
          <button className={effective === 'say' ? 'on' : ''} onClick={() => setMode('say')}><Term k="act:say">セリフ・相談</Term></button>
          <button className={effective === 'declare' ? 'on' : ''} disabled={!canDeclare} onClick={() => setMode('declare')}><Term k="act:declare">行動の宣言</Term></button>
        </div>
        {queueing && (
          <span className="row">
            <span className="muted small">{myQueued ? '次の手を預けてある。GM の語りが済んだら宣言になる。' : '待たずに次の手を書いておける。'}</span>
            {myQueued && <button className="mini" onClick={() => { cancelled.current = true; send({ t: 'undeclare' }); }}>次の手を取り消す</button>}
          </span>
        )}
        {canDeclare && !queueing && (
          <span className="row">
            {(myDecl?.text != null || myDecl?.passed) && <button className="mini" onClick={() => send({ t: 'undeclare' })}>{myDecl.passed ? '見送りを取り消す' : '宣言を取り消す'}</button>}
            <button className="mini" disabled={myDecl?.passed} onClick={() => send({ t: 'pass' })}>見送る</button>
            <button className="mini" disabled={!turn.declarations.some((d) => d.text !== null)} onClick={() => send({ t: 'go' })}>GM、進めてくれ</button>
          </span>
        )}
      </div>
      {effective === 'declare' && (
        <div className="intents">
          <div className="hints" role="radiogroup" aria-label="行動の指針">
            <span className="muted small">行動の指針</span>
            {INTENT_LIST.map((i) => (
              <button key={i.id} role="radio" aria-checked={intent === i.id} className={`hint ${intent === i.id ? 'on' : ''}`} title={`${i.desc}\n判定: ${i.checks}`} onClick={() => { setIntent(i.id); ref.current?.focus(); }}>{i.name}</button>
            ))}
          </div>
          <p className="intent-note small"><b>{chosen.name}</b> ── {chosen.desc} <span className="muted">判定: {chosen.checks}</span></p>
        </div>
      )}
      <div className="row">
        <textarea
          ref={ref}
          rows={2}
          value={text}
          maxLength={TEXT_MAX}
          placeholder={effective === 'declare' ? (myDecl?.text ? `${queueing ? '預けた次の手' : 'いまの宣言'}: ${tag(myDecl.intent)}${myDecl.text}（書き直せる）` : intent === 'free' ? `${play.me.sheet.name} は何をする？ 思うままに。` : chosen.ask) : '仲間に語りかける…'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <button className="primary" disabled={!text.trim() && !(effective === 'declare' && intent !== 'free')} onClick={submit}>{effective === 'declare' ? (queueing ? '次の手に預ける' : '宣言する') : '話す'}</button>
      </div>
    </div>
  );
}

function MePanel({ play, send }: { play: PlayView; send: (m: ClientMessage) => void }) {
  const [tab, setTab] = useState<'stats' | 'items' | 'spells' | 'notes'>('stats');
  const me = play.me;
  const mates = useMemo(() => (me ? play.party.filter((p) => p.groupId === me.groupId && !p.dead) : []), [play.party, me]);
  const [target, setTarget] = useState<string>('');
  const tgt = mates.find((p) => p.charId === target)?.charId ?? me?.charId ?? '';
  const inCombat = !!play.combat;
  const insert = (t: string) => window.dispatchEvent(new CustomEvent('kg-insert', { detail: t }));
  const pending = me ? me.sheet.pending.feats + me.sheet.pending.abilities + me.sheet.pending.spells : 0;

  return (
    <div className="me-panel">
      <div className="tabs small">
        <button className={tab === 'stats' ? 'on' : ''} onClick={() => setTab('stats')}>冒険者{pending > 0 ? ' ◆' : ''}</button>
        <button className={tab === 'items' ? 'on' : ''} onClick={() => setTab('items')}>持ち物</button>
        <button className={tab === 'spells' ? 'on' : ''} onClick={() => setTab('spells')}>呪文</button>
        <button className={tab === 'notes' ? 'on' : ''} onClick={() => setTab('notes')}>手帳</button>
      </div>
      {!me && tab !== 'notes' && <p className="muted">冒険者を連れていない。</p>}
      {me && (tab === 'items' || tab === 'spells') && !inCombat && mates.length > 1 && (
        <label className="target-pick">
          対象:{' '}
          <select value={tgt} onChange={(e) => setTarget(e.target.value)}>
            {mates.map((p) => (
              <option key={p.charId} value={p.charId}>{p.name}{p.charId === me.charId ? '（自分）' : ''}</option>
            ))}
          </select>
        </label>
      )}
      {me && tab !== 'notes' && (
        <SheetView
          sheet={me.sheet}
          buff={me.buff}
          hp={me.hp}
          mp={me.mp}
          conds={me.conds}
          death={me.death}
          only={tab}
          onEquip={inCombat ? undefined : (op) => send({ t: 'equip', op })}
          onLevelUp={(choice) => { send({ t: 'levelup', choice }); sfx('success'); }}
          itemActions={inCombat ? undefined : (stack, index) => {
            const use = ITEMS[stack.itemId]?.use;
            const usable = !!use && (!!use.heal || !!use.mp || !!use.cure);
            return (
              <>
                {usable && <button className="mini" onClick={() => send({ t: 'use_item', index, target: tgt })}>使う</button>}
                {tgt !== me.charId && <button className="mini" onClick={() => send({ t: 'give', index, to: tgt })}>渡す</button>}
                <button className="mini" title="宣言に添える" onClick={() => insert(`${itemName(stack)}を使って、`)}>添える</button>
              </>
            );
          }}
          spellActions={inCombat ? undefined : (sp) => {
            const friendly = sp.target === 'ally' || sp.target === 'allies' || sp.target === 'self';
            return (
              <>
                {friendly && !sp.utility && (
                  <button className="mini" disabled={me.mp < sp.mp} onClick={() => { send({ t: 'cast', spellId: sp.id, ...(sp.target === 'ally' ? { target: tgt } : {}) }); sfx('spell'); }}>唱える</button>
                )}
                <button className="mini" title="宣言に添える" disabled={me.mp < sp.mp} onClick={() => insert(`《${sp.name}》を唱え、`)}>添える</button>
              </>
            );
          }}
        />
      )}
      {tab === 'notes' && (
        <div className="notes">
          <h4>手がかり</h4>
          {play.clues.length === 0 ? <p className="muted">まだ何も掴んでいない。</p> : <ul>{play.clues.map((c, i) => <li key={i}>{c}</li>)}</ul>}
          <h4>出会った者</h4>
          {play.npcs.length === 0 ? <p className="muted">まだ誰とも言葉を交わしていない。</p> : (
            <dl>{play.npcs.map((n, i) => <div key={i}><dt>{n.name}</dt><dd>{n.note}</dd></div>)}</dl>
          )}
          <h4>覚えた料理</h4>
          {play.recipes.length === 0 ? <p className="muted">まだない。</p> : (
            <div className="chips">{play.recipes.map((id) => <Term key={id} k={`recipe:${id}`} className="chip" />)}</div>
          )}
          <h4>相まみえた敵</h4>
          {play.bestiary.length === 0 ? <p className="muted">まだない。</p> : (
            <div className="chips">{play.bestiary.map((id) => <Term key={id} k={`monster:${id}`} className="chip" />)}</div>
          )}
        </div>
      )}
    </div>
  );
}

/** 冒険が終わったあと、入力欄のかわりに出す。結末の窓は、ここから開く（物語のログを先に読めるように） */
function EndedBar({ play, onOpen, onExit, onLobby }: { play: PlayView; onOpen: () => void; onExit: () => void; onLobby: (() => void) | null }) {
  const ended = play.ended!;
  useEffect(() => {
    sfx(ended.result === 'success' ? 'success' : 'fail');
  }, [ended.result]);
  return (
    <div className="turn-panel ended-bar">
      <b>{ended.result === 'success' ? '冒険は成し遂げられた' : '冒険は潰えた'}</b>
      {ended.writing ? <span className="muted">GM が顛末を綴っている…</span> : <span className="muted">物語を読み終えたら、結末へ。</span>}
      <span className="grow" />
      <button className="primary" onClick={onOpen}>結末と報酬を見る</button>
      {onLobby && <button disabled={ended.writing} onClick={onLobby}>卓のロビーへ戻る</button>}
      <button className="ghost" onClick={onExit}>踊る大鍋亭へ帰る</button>
    </div>
  );
}

function Ended({ play, onClose, onExit, onLobby }: { play: PlayView; onClose: () => void; onExit: () => void; onLobby: (() => void) | null }) {
  const ended = play.ended!;
  return (
    <Modal title={ended.result === 'success' ? '冒険の結末 — 凱旋' : '冒険の結末 — 潰走'} onClose={onClose} wide>
      <h4>顛末</h4>
      {ended.writing
        ? <p className="muted center">GM が顛末を綴っている…</p>
        : <div className="log-gm ending">{(ended.text || '').split(/\n+/).map((p, i) => <p key={i}>{p}</p>)}</div>}
      {ended.truth && (
        <details className="truth">
          <summary>事の真相を読む</summary>
          <p>{ended.truth}</p>
        </details>
      )}
      <h4>報酬</h4>
      <table className="rewards">
        <thead><tr><th>冒険者</th><th>冒険点</th><th>金貨</th><th>戦利品</th></tr></thead>
        <tbody>
          {ended.rewards.map((r) => (
            <tr key={r.charId} className={r.charId === play.me?.charId ? 'me' : ''}>
              <td>{r.name}{r.levelUps > 0 && <span className="badge up">位階 +{r.levelUps}</span>}</td>
              <td>+{r.xp}</td>
              <td>+{r.gold}</td>
              <td>{r.items.join('、') || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row end">
        <span className="muted small grow">{onLobby ? 'ロビーへ戻ると、同じ卓・同じ顔ぶれで次の冒険をえらべる。' : '卓主がロビーへ戻すと、同じ顔ぶれで次の冒険をえらべる。'}</span>
        <button className="ghost" onClick={onClose}>物語を読み返す</button>
        <button className="ghost" onClick={onExit}>踊る大鍋亭へ帰る</button>
        {onLobby && <button className="primary" disabled={ended.writing} onClick={onLobby}>卓のロビーへ戻る</button>}
      </div>
    </Modal>
  );
}

export function Play({ room, send, stamp, onExit, onGlossary }: { room: RoomView; send: (m: ClientMessage) => void; stamp: number; onExit: () => void; onGlossary: () => void }) {
  const play = room.play!;
  const isHost = room.hostId === room.you.playerId;
  const [tab, setTab] = useState<'story' | 'party' | 'me'>('story');
  const [cook, setCook] = useState(false);
  const [askEnd, setAskEnd] = useState(false);
  const [showEnd, setShowEnd] = useState(false);
  const [askLeave, setAskLeave] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const dice = useLogEffects(play);

  const inCombat = !!play.combat;
  useEffect(() => {
    setMood(inCombat ? 'battle' : 'explore');
  }, [inCombat]);

  // 自分の出番を音で知らせる
  const myTurn = !!play.combat?.mine;
  const myRoll = play.turn.rolls.some((r) => r.charId === play.me?.charId && !r.done);
  useEffect(() => {
    if (myTurn || myRoll) sfx('turn');
  }, [myTurn, myRoll]);

  // 新しいログが来たら下まで送る（さかのぼって読んでいるときは動かさない）
  const lastId = play.log[play.log.length - 1]?.id ?? 0;
  useEffect(() => {
    const el = logRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lastId, play.turn.phase, tab]);

  const visible: LogEntry[] = play.log;
  const danger = dangerOf(play.danger);

  return (
    <div className="play">
      <header className="play-head">
        <div className="title-block">
          <h1>{play.title}</h1>
          <span className="meta">
            第 {play.chapter} 章 / {play.chapters}・場面 {play.scene.index} / {play.scene.total}・<Term k={`danger:${play.danger}`}>{danger.name}</Term>
          </span>
        </div>
        <div className="scene-block">
          <b>{play.scene.title}</b>
          <span>{play.scene.place}{play.scene.safe ? '（安全）' : ''}</span>
        </div>
        <div className="row">
          <span className="room-code small" title="卓の合言葉">{room.code}</span>
          {!room.llm && <span className="gm-state ng">GM 不在</span>}
          <button className="ghost" onClick={onGlossary}>用語集</button>
          <AudioControls />
          {isHost && !play.ended && <button className="ghost" onClick={() => setAskEnd(true)}>今日はここまで</button>}
          <button className="ghost" onClick={() => setAskLeave(true)}>席を立つ</button>
        </div>
      </header>

      <nav className="play-tabs">
        <button className={tab === 'story' ? 'on' : ''} onClick={() => setTab('story')}>物語</button>
        <button className={tab === 'party' ? 'on' : ''} onClick={() => setTab('party')}>仲間{play.mergeRequests.length > 0 ? ' ◆' : ''}</button>
        <button className={tab === 'me' ? 'on' : ''} onClick={() => setTab('me')}>冒険者</button>
      </nav>

      <div className="play-body" data-tab={tab}>
        <aside className="col-party"><PartyPanel play={play} send={send} /></aside>
        <main className="col-story">
          <div className="log" ref={logRef} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
            {visible.length === 0 && <p className="muted center">物語はこれから始まる。</p>}
            {visible.map((e) => <LogLine key={e.id} e={e} />)}
          </div>
          {play.ended ? <EndedBar play={play} onOpen={() => setShowEnd(true)} onExit={onExit} onLobby={isHost ? () => send({ t: 'to_lobby' }) : null} /> : inCombat ? <Combat play={play} send={send} stamp={stamp} /> : <TurnPanel play={play} send={send} stamp={stamp} onCook={() => setCook(true)} />}
          {play.turn.gmError && inCombat && (
            <div className="turn-panel error-panel">
              <p>GM が言葉に詰まった: {play.turn.gmError}</p>
              <button onClick={() => send({ t: 'retry_gm' })}>もう一度うながす</button>
            </div>
          )}
          {!play.ended && <InputBar play={play} send={send} />}
        </main>
        <aside className="col-me"><MePanel play={play} send={send} /></aside>
      </div>

      {dice && <DiceOverlay roll={dice} />}
      {cook && <CookModal play={play} send={send} onClose={() => setCook(false)} />}
      {play.ended && showEnd && <Ended play={play} onClose={() => setShowEnd(false)} onExit={onExit} onLobby={isHost ? () => send({ t: 'to_lobby' }) : null} />}
      {askEnd && (
        <Confirm title="今日はここまで" yes="栞を挟む" onNo={() => setAskEnd(false)} onYes={() => { setAskEnd(false); send({ t: 'end_session' }); }}>
          <p>ここで冒険を中断する。GM がこれまでのあらすじをまとめ、記録は宿に預けられる。続きは、卓を立てて「前回の続き」から。</p>
        </Confirm>
      )}
      {askLeave && (
        <Confirm title="席を立つ" yes="宿へ戻る" onNo={() => setAskLeave(false)} onYes={() => { setAskLeave(false); send({ t: 'leave' }); onExit(); }}>
          <p>卓を離れて踊る大鍋亭へ戻る。冒険者はこの冒険に残り、あなたが戻るまで留守番になる。</p>
        </Confirm>
      )}
    </div>
  );
}
