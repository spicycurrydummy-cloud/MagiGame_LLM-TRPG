// 戦闘の盤面。行動順の帯、前衛・後衛、敵の様子、自分の番の行動。
import { useEffect, useState } from 'react';
import {
  ITEMS, SPELLS, TEXT_MAX, derive, hasSpecial, itemName, signed,
  type ClientMessage, type CombatAction, type CombatFx, type CombatantView, type PlayView, type Zone,
} from '@trpg-kagaribi/shared';
import { Conds, HpBar, Term, useCountdown } from './ui.tsx';

/** 対象をえらんでいる途中の行動 */
interface Picking {
  label: string;
  side: 'enemy' | 'party';
  /** 自分をえらべるか */
  self: boolean;
  make: (target: string) => CombatAction;
}

function Card({ c, play, turn, pickable, onPick, isMe, fx }: { c: CombatantView; play: PlayView; turn: boolean; pickable: boolean; onPick: () => void; isMe: boolean; fx: CombatFx | null }) {
  const hit = fx?.hits.find((h) => h.id === c.id);
  const known = c.monsterId && play.bestiary.includes(c.monsterId);
  const out = c.hpState === 'down' || c.hpState === 'gone';
  return (
    // 無効なボタンの中では用語の説明が出ないので、div で作る
    <div
      className={`combatant ${c.side} ${turn ? 'turn' : ''} ${pickable ? 'pickable' : ''} ${out ? 'out' : ''} ${isMe ? 'me' : ''}`}
      role={pickable ? 'button' : undefined}
      tabIndex={pickable ? 0 : undefined}
      onClick={pickable ? onPick : undefined}
      onKeyDown={(e) => pickable && e.key === 'Enter' && onPick()}
    >
      <span className="c-name">{known ? <Term k={`monster:${c.monsterId}`}>{c.name}</Term> : c.name}</span>
      <HpBar hp={c.hp} max={c.maxHp} state={c.hpState} />
      <Conds conds={c.conds} />
      {c.guardedBy && <span className="guarded">{c.guardedBy} が庇っている</span>}
      {/* 演出。key を区切りの番号にして、区切りごとに 1 度だけ動かす */}
      {fx && fx.actor === c.id && <span key={`a${fx.seq}`} className="fx-flash act" />}
      {fx && hit && <span key={`h${fx.seq}`} className={`fx-flash ${hit.delta < 0 ? 'dmg' : 'heal'}`} />}
      {fx && hit && <span key={`n${fx.seq}`} className={`fx-num ${hit.delta < 0 ? 'dmg' : 'heal'}`}>{hit.delta < 0 ? hit.delta : `+${hit.delta}`}</span>}
    </div>
  );
}

export function Combat({ play, send, stamp }: { play: PlayView; send: (m: ClientMessage) => void; stamp: number }) {
  const combat = play.combat!;
  const me = play.me;
  const [pick, setPick] = useState<Picking | null>(null);
  const [menu, setMenu] = useState<'spell' | 'item' | 'free' | null>(null);
  const [power, setPower] = useState(false);
  const [freeText, setFreeText] = useState('');
  const left = useCountdown(combat.deadlineMs, stamp);

  const mine = combat.mine;
  const myC = me ? combat.order.find((c) => c.charId === me.charId) : undefined;
  const current = combat.order.find((c) => c.id === combat.turnId);

  // 番が移ったら、えらびかけの行動は捨てる
  useEffect(() => {
    setPick(null);
    setMenu(null);
  }, [combat.turnId, combat.round]);

  const act = (action: CombatAction) => {
    send({ t: 'combat', action });
    setPick(null);
    setMenu(null);
  };
  const begin = (p: Picking) => {
    setMenu(null);
    setPick(p);
  };

  const row = (side: 'enemy' | 'party', zone: Zone) => {
    const list = combat.order.filter((c) => c.side === side && c.zone === zone);
    return (
      <div className={`lane ${side} ${zone}`}>
        <span className="lane-label">{zone === 'front' ? '前衛' : '後衛'}</span>
        <div className="lane-cards">
          {list.length === 0 && <span className="muted small">—</span>}
          {list.map((c) => {
            const alive = c.hpState !== 'gone' && (c.hpState !== 'down' || side === 'party');
            const pickable = !!pick && pick.side === side && alive && (pick.self || c.id !== myC?.id);
            return <Card key={c.id} c={c} play={play} turn={c.id === combat.turnId} pickable={pickable} onPick={() => pick && act(pick.make(c.id))} isMe={c.id === myC?.id} fx={combat.fx} />;
          })}
        </div>
      </div>
    );
  };

  const sheet = me?.sheet;
  const d = sheet ? derive(sheet, me?.buff ?? null) : null;
  const main = !!mine?.main;

  return (
    <div className="combat">
      <div className="combat-head">
        <b>戦闘　第 {combat.round} ラウンド</b>
        <span>
          {combat.result ? '決着' : current ? `${current.name} の番` : '…'}
          {left !== null && <span className={`timer ${left <= 10 ? 'hot' : ''}`}>残り {left} 秒</span>}
        </span>
      </div>
      <div className="order-strip">
        {combat.order.map((c) => (
          <span key={c.id} className={`order-chip ${c.side} ${c.id === combat.turnId ? 'turn' : ''} ${c.hpState === 'down' || c.hpState === 'gone' ? 'out' : ''}`}>
            {c.name}
          </span>
        ))}
      </div>

      <div className="field">
        {row('enemy', 'back')}
        {row('enemy', 'front')}
        <div className="field-mid">⚔</div>
        {row('party', 'front')}
        {row('party', 'back')}
        {combat.result && (
          <div className={`fx-result ${combat.result}`}>
            <b>{combat.result === 'victory' ? '勝利' : combat.result === 'defeat' ? '敗北' : '離脱'}</b>
            <span>{combat.result === 'victory' ? '戦いは決した。' : combat.result === 'defeat' ? '一行は力尽きた……。' : '一行は戦いから逃れた。'}</span>
          </div>
        )}
      </div>
      {/* いま起きたこと。記録を追わなくても、盤面のそばで読める */}
      <div className="fx-caption" aria-live="polite">
        {combat.fx ? <div key={combat.fx.seq} className="fx-lines">{combat.fx.lines.map((l, i) => <p key={i}>{l}</p>)}</div> : <p className="muted">戦いが始まる。</p>}
      </div>

      {pick && (
        <div className="picking">
          <b>{pick.label}</b>: 対象を選ぶ
          <button className="mini" onClick={() => setPick(null)}>取り消す</button>
        </div>
      )}

      {mine && sheet && d && !pick && (
        <div className="actions">
          {mine.freePending ? (
            <p className="thinking">GM が裁定を下している…</p>
          ) : (
            <>
              <div className="action-row">
                <button className="primary" disabled={!main} onClick={() => begin({ label: power ? '渾身の一撃' : '攻撃', side: 'enemy', self: false, make: (target) => ({ a: 'attack', target, ...(power ? { power: true } : {}) }) })}>
                  <Term k="combat:attack">攻撃</Term>
                  <small>{d.attack.name} {signed(d.attack.bonus)}／{d.attack.die}{d.attack.dmg ? signed(d.attack.dmg) : ''}</small>
                </button>
                {hasSpecial(sheet, 'power') && (
                  <label className="toggle">
                    <input type="checkbox" checked={power} onChange={(e) => setPower(e.target.checked)} />
                    <Term k="feat:power_attack">渾身</Term>
                  </label>
                )}
                {sheet.spells.some((s) => SPELLS[s] && !SPELLS[s]!.utility) && (
                  <button disabled={!main} className={menu === 'spell' ? 'on' : ''} onClick={() => setMenu(menu === 'spell' ? null : 'spell')}>
                    呪文<small>MP {me!.mp}</small>
                  </button>
                )}
                {hasSpecial(sheet, 'guard') && (
                  <button disabled={!main} onClick={() => begin({ label: '庇う', side: 'party', self: false, make: (target) => ({ a: 'guard', target }) })}>
                    <Term k="combat:guard">庇う</Term>
                  </button>
                )}
                <button disabled={!main} onClick={() => act({ a: 'defend' })}><Term k="combat:defend">防御</Term></button>
                <button disabled={!main} onClick={() => begin({ label: '手助け', side: 'party', self: false, make: (target) => ({ a: 'help', target }) })}>
                  <Term k="act:help">手助け</Term>
                </button>
                <button disabled={!main} onClick={() => act({ a: 'hide' })}><Term k="combat:hide">隠れる</Term></button>
                <button disabled={!main} onClick={() => begin({ label: '組みつく', side: 'enemy', self: false, make: (target) => ({ a: 'grapple', target }) })}>
                  <Term k="combat:grapple">組みつく</Term>
                </button>
                <button disabled={!main} onClick={() => begin({ label: '突き倒す', side: 'enemy', self: false, make: (target) => ({ a: 'shove', target }) })}>
                  <Term k="combat:shove">突き倒す</Term>
                </button>
                <button disabled={!main && !mine.minor} className={menu === 'item' ? 'on' : ''} onClick={() => setMenu(menu === 'item' ? null : 'item')}>道具</button>
                <button disabled={!main} className={menu === 'free' ? 'on' : ''} onClick={() => setMenu(menu === 'free' ? null : 'free')}>
                  <Term k="act:free">自由行動</Term>
                </button>
              </div>
              <div className="action-row">
                <button disabled={!mine.move} onClick={() => act({ a: 'move' })}>
                  <Term k="combat:zone">{myC?.zone === 'front' ? '後衛へ下がる' : '前衛へ出る'}</Term>
                </button>
                <button disabled={!main} onClick={() => act({ a: 'flee' })}><Term k="combat:flee">逃げる</Term></button>
                <button className="ghost" onClick={() => act({ a: 'end' })}>番を終える</button>
                <span className="muted small">
                  主行動 {mine.main ? '◆' : '◇'}　移動 {mine.move ? '◆' : '◇'}　小行動 {mine.minor ? '◆' : '◇'}
                </span>
              </div>

              {menu === 'spell' && (
                <div className="submenu">
                  {sheet.spells.map((id) => {
                    const sp = SPELLS[id];
                    if (!sp || sp.utility) return null;
                    const lack = me!.mp < sp.mp;
                    const go = () => {
                      if (sp.target === 'enemy') begin({ label: sp.name, side: 'enemy', self: false, make: (target) => ({ a: 'spell', spellId: id, target }) });
                      else if (sp.target === 'ally') begin({ label: sp.name, side: 'party', self: true, make: (target) => ({ a: 'spell', spellId: id, target }) });
                      else act({ a: 'spell', spellId: id });
                    };
                    return (
                      <button key={id} disabled={lack} onClick={go}>
                        <Term k={`spell:${id}`}>{sp.name}</Term>
                        <small>MP {sp.mp}</small>
                      </button>
                    );
                  })}
                </div>
              )}
              {menu === 'item' && (
                <div className="submenu">
                  {sheet.items.map((st, index) => {
                    const use = ITEMS[st.itemId]?.use;
                    if (!use || (!use.heal && !use.mp && !use.cure && !use.damage && !use.cond)) return null;
                    const hostile = !!use.damage || (!!use.cond && !use.heal);
                    return (
                      <button key={index} onClick={() => begin({ label: itemName(st), side: hostile ? 'enemy' : 'party', self: !hostile, make: (target) => ({ a: 'item', index, target }) })}>
                        <Term k={`item:${st.itemId}`}>{itemName(st)}</Term>
                        <small>×{st.qty}</small>
                      </button>
                    );
                  })}
                  <span className="muted small">自分で薬を飲むのは小行動。仲間に使う・投げるのは主行動。</span>
                </div>
              )}
              {menu === 'free' && (
                <div className="submenu free">
                  <input value={freeText} maxLength={TEXT_MAX} placeholder="何をするか（例: 吊り燭台の鎖を斬って敵の頭上に落とす／深手の相手に降参を迫る）" onChange={(e) => setFreeText(e.target.value)} />
                  <button disabled={!freeText.trim()} onClick={() => { act({ a: 'free', text: freeText.trim() }); setFreeText(''); }}>GM に委ねる</button>
                  <button disabled={!freeText.trim()} onClick={() => { const text = freeText.trim(); begin({ label: '自由行動', side: 'enemy', self: false, make: (target) => ({ a: 'free', text, target }) }); setFreeText(''); }}>
                    敵を指して委ねる
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {!mine && !combat.result && (
        <p className="muted small center">
          {myC ? (myC.hpState === 'down' ? '倒れている。仲間の手当てを待つほかない。' : '己の番を待つ。') : 'この戦いには加わっていない。'}
        </p>
      )}
    </div>
  );
}
