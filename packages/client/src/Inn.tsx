// 踊る大鍋亭（入口）。冒険者の一覧、冒険の記録、卓、献立、店、墓地。
import { useCallback, useEffect, useState } from 'react';
import {
  BAG_SLOTS, CLASSES, ITEMS, LENGTHS, MAX_CHARACTERS, MEALS, ORIGINS, SHOP_ITEMS, STASH_SLOTS, dangerOf, itemName, sellPrice,
  type InnInfo, type ItemKind, type LogEntry, type Me, type RoomListing, type SaveSummary, type Sheet,
} from '@trpg-kagaribi/shared';
import { api } from './api.ts';
import { setMood, sfx } from './audio.ts';
import { CreateModal } from './Create.tsx';
import { GlossaryModal } from './Glossary.tsx';
import { LogLine } from './Log.tsx';
import { ItemLabel, SheetView, mealBuff } from './Sheet.tsx';
import { AudioControls, Confirm, KindIcon, Modal, Portrait, PortraitPicker, Term, attempt } from './ui.tsx';

type Tab = 'heroes' | 'saves' | 'meals' | 'shop' | 'stash' | 'grave';

const STATUS_LABEL: Record<SaveSummary['status'], string> = { active: '冒険中', done: '完結', failed: '潰走', frozen: '凍結' };
const KIND_LABEL: Record<ItemKind, string> = { weapon: '武器', armor: '鎧', shield: '盾', consumable: '薬・投げ物', tool: '道具', magic: '魔法の品', food: '携帯食', ingredient: '食材' };

export function Inn({ me, onEnterRoom }: { me: Me; onEnterRoom: (code: string) => void }) {
  const [chars, setChars] = useState<Sheet[]>([]);
  const [saves, setSaves] = useState<SaveSummary[]>([]);
  const [inn, setInn] = useState<InnInfo | null>(null);
  const [tab, setTab] = useState<Tab>('heroes');
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [glossary, setGlossary] = useState(false);
  const [code, setCode] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; body: string; yes: string; run: () => void } | null>(null);
  const [logOf, setLogOf] = useState<{ title: string; log: LogEntry[] } | null>(null);

  const reload = useCallback(async () => {
    const [c, s] = await Promise.all([attempt(api.characters, setError), attempt(api.saves, setError)]);
    if (c) setChars(c);
    if (s) setSaves(s);
  }, []);

  useEffect(() => {
    setMood('inn');
    void reload();
    void attempt(api.inn, setError).then((i) => i && setInn(i));
  }, [reload]);

  const living = chars.filter((c) => c.status !== 'dead');
  const home = chars.filter((c) => c.status === 'home');
  const dead = chars.filter((c) => c.status === 'dead');
  const active = home.find((c) => c.id === activeId) ?? home[0] ?? null;
  const opened = chars.find((c) => c.id === openId) ?? null;
  const replace = (s: Sheet | null) => {
    if (s) setChars((prev) => prev.map((c) => (c.id === s.id ? s : c)));
  };

  // 宿の一覧に載っている卓。開いているあいだ、ときどき見なおす
  const [tables, setTables] = useState<RoomListing[]>([]);
  useEffect(() => {
    let alive = true;
    const pull = () => void api.listRooms().then((r) => alive && setTables(r.rooms), () => {});
    pull();
    const timer = setInterval(pull, 8000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const createRoom = async () => {
    const r = await attempt(api.createRoom, setError);
    if (r) onEnterRoom(r.code);
  };
  const joinRoom = async () => {
    const c = code.trim().toUpperCase();
    if (!c) return;
    const r = await attempt(() => api.findRoom(c), setError);
    if (r) onEnterRoom(r.code);
  };

  const heroPicker = (
    <div className="hero-picker">
      <span className="muted">だれが:</span>
      {home.length === 0 && <span className="muted">宿にいる冒険者がいない。</span>}
      {home.map((c) => (
        <button key={c.id} className={active?.id === c.id ? 'on' : ''} onClick={() => setActiveId(c.id)}>
          <Portrait cls={c.cls} portrait={c.portrait} size={28} />
          {c.name}
          <small>金貨 {c.gold}</small>
        </button>
      ))}
    </div>
  );

  return (
    <div className="inn">
      <header className="inn-head">
        <div>
          <h1><span className="eyebrow">冒険酒場</span>踊る大鍋亭</h1>
          <p className="tagline">港町のはずれ、大鍋の湯気が絶えたことのない冒険者の宿。</p>
        </div>
        <div className="row">
          <span className="who">{me.name}</span>
          <span className={`gm-state ${me.llm ? 'ok' : 'ng'}`} title={me.model}>{me.llm ? 'GM 在席' : 'GM 不在'}</span>
          <button className="ghost" onClick={() => setGlossary(true)}>用語集</button>
          <AudioControls />
        </div>
      </header>

      {!me.llm && <p className="notice">GM（語り手）が席を外している。冒険者の登録、買い物、記録の閲覧はできるが、冒険には出られない。</p>}
      {error && <p className="error" onClick={() => setError('')}>{error}</p>}

      <section className="panel table-panel">
        <h2>卓を囲む</h2>
        <div className="row wrap">
          <button className="primary big" onClick={createRoom}>新たに卓を立てる</button>
          <span className="or">あるいは</span>
          <input className="code" placeholder="卓の合言葉" value={code} maxLength={6} onChange={(e) => setCode(e.target.value.toUpperCase())} onKeyDown={(e) => e.key === 'Enter' && joinRoom()} />
          <button onClick={joinRoom} disabled={!code.trim()}>卓に加わる</button>
        </div>
        <p className="muted small">新しい冒険も、前回の続きも、卓を立ててから選ぶ。</p>
        <h4>立っている卓</h4>
        {tables.length === 0 && <p className="muted small">いま、宿の一覧に載っている卓はない。</p>}
        {tables.map((t) => (
          <div key={t.code} className="bag-row">
            <span>
              <b>{t.code}</b>　卓主 {t.hostName}　{t.phase === 'play' ? `冒険中${t.title ? `「${t.title}」` : ''}` : `支度中${t.title ? `「${t.title}」` : ''}`}
              <span className="muted small">　{t.members} / {t.maxPlayers} 人</span>
            </span>
            <button className="mini" disabled={t.members >= t.maxPlayers} onClick={() => onEnterRoom(t.code)}>{t.members >= t.maxPlayers ? '満席' : '卓につく'}</button>
          </div>
        ))}
      </section>

      <nav className="tabs">
        {([['heroes', '冒険者'], ['saves', '冒険の記録'], ['meals', '今日の献立'], ['shop', '店'], ['stash', '預かり所'], ['grave', '墓地']] as Array<[Tab, string]>).map(([t, label]) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => { setTab(t); sfx('page'); }}>
            {label}
            {t === 'saves' && saves.filter((s) => s.status === 'active').length > 0 ? `（${saves.filter((s) => s.status === 'active').length}）` : ''}
          </button>
        ))}
      </nav>

      {tab === 'heroes' && (
        <section className="panel">
          <div className="card-grid">
            {living.map((c) => (
              <button key={c.id} className={`hero-card ${c.status}`} onClick={() => setOpenId(c.id)}>
                <Portrait cls={c.cls} portrait={c.portrait} size={72} />
                <div>
                  <h3>{c.name}</h3>
                  <p>{ORIGINS[c.origin].name}の{CLASSES[c.cls].name}　Lv {c.level}</p>
                  <p className="muted">金貨 {c.gold}{c.meal ? `・${MEALS.find((m) => m.id === c.meal)?.name ?? ''}` : ''}</p>
                  {c.status === 'away' && <span className="badge away">冒険中（留守）</span>}
                  {c.pending.feats + c.pending.abilities + c.pending.spells > 0 && <span className="badge up">成長の刻</span>}
                </div>
              </button>
            ))}
            {living.length < MAX_CHARACTERS && (
              <button className="hero-card new" onClick={() => setCreating(true)}>
                <span className="plus">＋</span>
                <div>
                  <h3>冒険者を登録する</h3>
                  <p className="muted">{living.length} / {MAX_CHARACTERS} 人</p>
                </div>
              </button>
            )}
          </div>
        </section>
      )}

      {tab === 'saves' && (
        <section className="panel">
          {saves.length === 0 && <p className="muted">まだ記された冒険はない。卓を立て、最初の一頁を。</p>}
          {saves.map((s) => (
            <article key={s.id} className={`save-card st-${s.status}`}>
              <header>
                <h3>{s.title}</h3>
                <span className={`badge st-${s.status}`}>{STATUS_LABEL[s.status]}</span>
              </header>
              <p className="meta">
                {LENGTHS[s.length].name}・<Term k={`danger:${s.danger}`}>{dangerOf(s.danger).name}</Term>・第 {s.chapter} 章 / 全 {s.chapters} 章・最後の記録 {s.updatedAt.slice(0, 16).replace('T', ' ')}
              </p>
              {s.summary && <p className="summary">{s.summary}</p>}
              <div className="members">
                {s.members.map((m) => (
                  <span key={m.charId} className={m.mine ? 'mine' : ''}>
                    {m.name}（{CLASSES[m.cls].name} Lv{m.level}・{m.ownerName}）
                  </span>
                ))}
              </div>
              <div className="row end wrap">
                <button className="mini" onClick={async () => { const log = await attempt(() => api.saveLog(s.id), setError); if (log) setLogOf({ title: s.title, log }); }}>記録を読む</button>
                {s.status === 'active' && s.members.filter((m) => m.mine).map((m) => (
                  <button key={m.charId} className="mini danger" onClick={() => setConfirm({
                    title: '冒険を降りる',
                    body: `${m.name} をこの冒険から連れ戻す。この冒険で手に入れた品と経験は置いていくことになる（すでに終えた章の報酬は残る）。`,
                    yes: '降りる',
                    run: async () => { await attempt(() => api.leaveSave(s.id, m.charId), setError); await reload(); },
                  })}>
                    {m.name} を降ろす
                  </button>
                ))}
              </div>
            </article>
          ))}
          <p className="muted small">続きを遊ぶには、卓を立てて「前回の続き」からこの冒険を選ぶ。</p>
        </section>
      )}

      {tab === 'meals' && (
        <section className="panel">
          <p className="lead">出立の前に一品。効き目は、その冒険の最初の<Term k="basic:long_rest">大休憩</Term>まで続く。</p>
          {heroPicker}
          <div className="card-grid meals">
            {(inn?.meals ?? []).map((m) => (
              <article key={m.id} className={`meal-card ${active?.meal === m.id ? 'eaten' : ''}`}>
                <img className="cover" src={`/img/meal-${m.id}.jpg`} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                <h3><KindIcon kind="food" />{m.name}</h3>
                <p className="flavor">{m.flavor}</p>
                <p className="effect">{m.effect}</p>
                <div className="row end">
                  <span className="gold">金貨 {m.price}</span>
                  <button disabled={!active || active.gold < m.price || active.meal === m.id} onClick={async () => {
                    if (!active) return;
                    const s = await attempt(() => api.meal(active.id, m.id), setError);
                    if (s) { replace(s); sfx('coin'); }
                  }}>
                    {active?.meal === m.id ? '腹に収めた' : '注文する'}
                  </button>
                </div>
              </article>
            ))}
          </div>
          {active?.meal && <p className="muted small">{active.name} はすでに {MEALS.find((m) => m.id === active.meal)?.name} を食べている。別の品を頼めば、効き目はそちらに替わる。</p>}
        </section>
      )}

      {tab === 'stash' && (
        <section className="panel">
          <p className="lead">荷袋に入りきらない品は、帳場の奥の棚で預かる。薬や食材のように重なる品は、荷袋には 1 束までしか入らない。棚は冒険者ごとに {STASH_SLOTS} 枠。預けた品は冒険には持っていけない。</p>
          {heroPicker}
          {active && (
            <div className="shop">
              <div>
                <h3>{active.name} の荷袋<span className="muted small">{active.items.length} / {BAG_SLOTS}</span></h3>
                {active.items.length === 0 && <p className="muted">荷袋は空だ。</p>}
                {active.items.map((st, idx) => (
                  <div key={idx} className="bag-row">
                    <ItemLabel stack={st} />
                    {st.qty > 1 && <button className="mini" disabled={active.status !== 'home'} onClick={async () => replace(await attempt(() => api.stash(active.id, { op: 'put', index: idx, qty: 1 }), setError))}>1 つ預ける</button>}
                    <button className="mini" disabled={active.status !== 'home'} onClick={async () => replace(await attempt(() => api.stash(active.id, { op: 'put', index: idx }), setError))}>{st.qty > 1 ? `${st.qty} つとも預ける` : '預ける'}</button>
                  </div>
                ))}
              </div>
              <div>
                <h3>預かり棚<span className="muted small">{(active.stash ?? []).length} / {STASH_SLOTS}</span></h3>
                {(active.stash ?? []).length === 0 && <p className="muted">棚には何もない。</p>}
                {(active.stash ?? []).map((st, idx) => (
                  <div key={idx} className="bag-row">
                    <ItemLabel stack={st} />
                    {st.qty > 1 && <button className="mini" disabled={active.status !== 'home'} onClick={async () => replace(await attempt(() => api.stash(active.id, { op: 'take', index: idx, qty: 1 }), setError))}>1 つ引きだす</button>}
                    <button className="mini" disabled={active.status !== 'home'} onClick={async () => replace(await attempt(() => api.stash(active.id, { op: 'take', index: idx }), setError))}>{st.qty > 1 ? `${st.qty} つとも引きだす` : '引きだす'}</button>
                  </div>
                ))}
              </div>
            </div>
          )}
          {active && active.status !== 'home' && <p className="muted small">冒険に出ているあいだは、出し入れできない。</p>}
        </section>
      )}

      {tab === 'shop' && (
        <section className="panel">
          <p className="lead">武具に薬、旅の糧。売り値は買い値の半分。魔法の品は、冒険の中でしか手に入らない。</p>
          {heroPicker}
          {active && (
            <div className="shop">
              <div>
                <h3>棚の品</h3>
                {(Object.keys(KIND_LABEL) as ItemKind[]).filter((k) => SHOP_ITEMS.some((i) => i.kind === k)).map((k) => (
                  <div key={k}>
                    <h4>{KIND_LABEL[k]}</h4>
                    {SHOP_ITEMS.filter((i) => i.kind === k).map((i) => (
                      <div key={i.id} className="bag-row">
                        <span className="item-label"><KindIcon kind={i.kind} /><Term k={`item:${i.id}`}>{i.name}</Term></span>
                        <span className="row">
                          <span className="gold">{i.price}</span>
                          <button className="mini" disabled={active.gold < i.price} onClick={async () => {
                            const s = await attempt(() => api.shop(active.id, { op: 'buy', itemId: i.id, qty: 1 }), setError);
                            if (s) { replace(s); sfx('coin'); }
                          }}>買う</button>
                        </span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              <div>
                <h3>{active.name} の荷袋<span className="gold">金貨 {active.gold}</span></h3>
                {active.items.length === 0 && <p className="muted">荷袋は空だ。</p>}
                {active.items.map((st, idx) => {
                  const def = ITEMS[st.itemId];
                  return (
                    <div key={idx} className="bag-row">
                      <ItemLabel stack={st} />
                      {def && (
                        <span className="row">
                          <span className="gold">{sellPrice(def)}</span>
                          <button className="mini" onClick={async () => {
                            const s = await attempt(() => api.shop(active.id, { op: 'sell', index: idx, qty: 1 }), setError);
                            if (s) { replace(s); sfx('coin'); }
                          }}>売る</button>
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {tab === 'grave' && (
        <section className="panel">
          {dead.length === 0 && <p className="muted">丘の墓地に、まだあなたの仲間の名はない。願わくは、このままで。</p>}
          {dead.map((c) => (
            <article key={c.id} className="grave-card">
              <Portrait cls={c.cls} portrait={c.portrait} size={64} dim />
              <div>
                <h3>{c.name}</h3>
                <p>{ORIGINS[c.origin].name}の{CLASSES[c.cls].name}　Lv {c.level}</p>
                {c.epitaph && <p className="epitaph">「{c.epitaph}」</p>}
                {c.items.length > 0 && home.length > 0 && (
                  <div>
                    <p className="muted small">遺品をひとつだけ、形見として譲れる。</p>
                    {c.items.map((st, idx) => (
                      <div key={idx} className="bag-row">
                        <ItemLabel stack={st} />
                        <span className="row">
                          {home.map((h) => (
                            <button key={h.id} className="mini" onClick={() => setConfirm({
                              title: '形見を譲る',
                              body: `${c.name} の「${itemName(st)}」を ${h.name} に託す。形見にできるのは、ひとりにつき一品のみ。`,
                              yes: '託す',
                              run: async () => { await attempt(() => api.heirloom(h.id, c.id, idx), setError); await reload(); },
                            })}>{h.name} へ</button>
                          ))}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </article>
          ))}
        </section>
      )}

      {creating && <CreateModal onClose={() => setCreating(false)} onCreated={(s) => { setChars((p) => [...p, s]); setCreating(false); setOpenId(s.id); }} />}
      {opened && (
        <Modal title={opened.status === 'dead' ? `${opened.name}（故人）` : opened.name} onClose={() => setOpenId(null)} wide>
          {opened.status === 'away' && <p className="notice">冒険に出ている。装備の変更や成長は、冒険の卓の上で行う。</p>}
          <SheetView
            sheet={opened}
            buff={mealBuff(opened)}
            onEquip={opened.status === 'home' ? async (op) => replace(await attempt(() => api.equip(opened.id, op), setError)) : undefined}
            onLevelUp={opened.status === 'home' ? async (c) => { const s = await attempt(() => api.levelUp(opened.id, c), setError); if (s) { replace(s); sfx('success'); } } : undefined}
          />
          {opened.status === 'home' && (
            <details className="portrait-change">
              <summary>肖像を掛けかえる</summary>
              <PortraitPicker cls={opened.cls} value={opened.portrait} size={72} onPick={async (n) => replace(await attempt(() => api.portrait(opened.id, n), setError))} />
              <p className="muted small">下の段は顔の見えない姿。宿にいるあいだは、何度でも替えられる。</p>
            </details>
          )}
          {opened.status === 'home' && (
            <div className="row end">
              <button className="mini danger" onClick={() => setConfirm({
                title: '冒険者の登録を消す',
                body: `${opened.name} の登録を抹消する。持ち物も記録も戻らない。`,
                yes: '抹消する',
                run: async () => { const r = await attempt(() => api.deleteCharacter(opened.id), setError); if (r) { setOpenId(null); await reload(); } },
              })}>登録を消す</button>
            </div>
          )}
        </Modal>
      )}
      {glossary && <GlossaryModal onClose={() => setGlossary(false)} />}
      {logOf && (
        <Modal title={`${logOf.title} の記録`} onClose={() => setLogOf(null)} wide>
          <div className="log static">
            {logOf.log.length === 0 && <p className="muted">まだ何も記されていない。</p>}
            {logOf.log.map((e) => <LogLine key={e.id} e={e} />)}
          </div>
        </Modal>
      )}
      {confirm && (
        <Confirm title={confirm.title} yes={confirm.yes} danger onNo={() => setConfirm(null)} onYes={() => { const run = confirm.run; setConfirm(null); run(); }}>
          <p>{confirm.body}</p>
        </Confirm>
      )}
    </div>
  );
}
