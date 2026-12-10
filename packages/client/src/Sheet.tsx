// 冒険者のシート。踊る大鍋亭（REST）でも冒険中（WebSocket）でも同じ部品を使い、操作は呼び出し側にまかせる。
import type { ReactNode } from 'react';
import {
  ABILITIES, ABILITY_INFO, ABILITY_MAX, BAG_SLOTS, CLASSES, FEATS, ITEMS, MAX_LEVEL, MEALS, ORIGINS, SKILLS, SKILL_IDS, SPELLS, STORY_ITEM,
  availableFeats, availableSpells, derive, itemName, signed, xpToNext,
  type Buff, type CondInst, type EquipOp, type ItemStack, type LevelUpChoice, type Sheet, type SpellDef,
} from '@trpg-kagaribi/shared';
import { Conds, KindIcon, Portrait, Term } from './ui.tsx';

export interface SheetProps {
  sheet: Sheet;
  buff?: Buff | null;
  hp?: number;
  mp?: number;
  conds?: CondInst[];
  death?: { s: number; f: number };
  onEquip?: (op: EquipOp) => void;
  onLevelUp?: (c: LevelUpChoice) => void;
  /** 持ち物の 1 枠ごとに足すボタン */
  itemActions?: (stack: ItemStack, index: number) => ReactNode;
  spellActions?: (spell: SpellDef) => ReactNode;
  /** 見せる節をしぼる（冒険中の右の欄でタブに分ける） */
  only?: 'stats' | 'items' | 'spells';
}

/** 宿で食べた献立を、効果として読みかえる */
export function mealBuff(sheet: Sheet): Buff | null {
  const m = sheet.meal ? MEALS.find((x) => x.id === sheet.meal) : undefined;
  return m ? { name: m.name, desc: m.effect, mods: m.mods } : null;
}

export function ItemLabel({ stack }: { stack: ItemStack }) {
  const def = ITEMS[stack.itemId];
  const story = stack.itemId === STORY_ITEM || !def;
  return (
    <span className="item-label">
      <KindIcon kind={story ? 'story' : def.kind} />
      {story ? (
        <Term title={itemName(stack)} text={stack.note ?? '物語の品。数字の効果はない。'}>
          {itemName(stack)}
        </Term>
      ) : (
        <Term title={stack.name ? `${stack.name}（${def.name}）` : def.name} text={def.desc}>
          {itemName(stack)}
        </Term>
      )}
      {stack.qty > 1 && <span className="qty">×{stack.qty}</span>}
    </span>
  );
}

function EquipName({ id }: { id: string }) {
  const def = ITEMS[id];
  return def ? <Term k={`item:${id}`} /> : <span>{id}</span>;
}

export function SheetView({ sheet, buff = null, hp, mp, conds, death, onEquip, onLevelUp, itemActions, spellActions, only }: SheetProps) {
  const d = derive(sheet, buff);
  const cls = CLASSES[sheet.cls];
  const show = (part: NonNullable<SheetProps['only']>) => !only || only === part;
  const pending = sheet.pending.feats + sheet.pending.abilities + sheet.pending.spells;

  return (
    <div className="sheet">
      {show('stats') && (
        <>
          <div className="sheet-head">
            <Portrait cls={sheet.cls} portrait={sheet.portrait} size={64} dim={sheet.status === 'dead'} />
            <div>
              <h3>{sheet.name}</h3>
              <div className="sub">
                <Term k={`origin:${sheet.origin}`}>{ORIGINS[sheet.origin].name}</Term>の<Term k={`class:${sheet.cls}`}>{cls.name}</Term>　Lv {sheet.level}
              </div>
              {sheet.level < MAX_LEVEL ? (
                <div className="sub">
                  <Term k="basic:xp">冒険点</Term> {sheet.xp} / {xpToNext(sheet.level)}
                </div>
              ) : (
                <div className="sub">位階の極み</div>
              )}
              {sheet.titles.length > 0 && <div className="titles">称号: {sheet.titles.join('、')}</div>}
            </div>
          </div>

          <div className="vitals">
            <div>
              <Term k="basic:hp">HP</Term>
              <b>{hp !== undefined ? `${hp} / ${d.maxHp}` : d.maxHp}</b>
            </div>
            {cls.casting && (
              <div>
                <Term k="basic:mp">MP</Term>
                <b>{mp !== undefined ? `${mp} / ${d.maxMp}` : d.maxMp}</b>
              </div>
            )}
            <div>
              <Term k="basic:def">防御値</Term>
              <b>{d.def}</b>
            </div>
            <div>
              <Term k="combat:order">行動順</Term>
              <b>
                {signed(d.initiative)}
                {d.initiativeAdv ? '（有利）' : ''}
              </b>
            </div>
            <div className="wide">
              <Term k="combat:attack">攻撃</Term>
              <b>
                {d.attack.name} {signed(d.attack.bonus)}／{d.attack.die}
                {d.attack.dmg ? signed(d.attack.dmg) : ''}
              </b>
            </div>
            {cls.casting && (
              <div className="wide">
                呪文
                <b>
                  命中 {signed(d.spellAttack)}／抵抗の難易度 {d.spellDc}
                </b>
              </div>
            )}
          </div>

          {(conds?.length ?? 0) > 0 && (
            <div className="sheet-line">
              状態: <Conds conds={conds} />
            </div>
          )}
          {death && (death.s > 0 || death.f > 0) && (
            <div className="sheet-line">
              <Term k="basic:death">死亡判定</Term>: 成功 {'●'.repeat(death.s)}
              {'○'.repeat(Math.max(0, 3 - death.s))}　失敗 {'●'.repeat(death.f)}
              {'○'.repeat(Math.max(0, 3 - death.f))}
            </div>
          )}
          {buff && (
            <div className="sheet-line buff">
              <Term k="basic:meal">食事</Term>: {buff.name}（{buff.desc}）
            </div>
          )}

          {onLevelUp && pending > 0 && <LevelUp sheet={sheet} onLevelUp={onLevelUp} />}

          <h4>能力値</h4>
          <div className="abilities">
            {ABILITIES.map((a) => (
              <div key={a}>
                <Term k={`ability:${a}`}>{ABILITY_INFO[a].name}</Term>
                <b>{signed(sheet.abilities[a])}</b>
              </div>
            ))}
          </div>

          <h4>
            <span>技能（<Term k="basic:prof">習熟</Term> {signed(d.prof)}）</span>
          </h4>
          <div className="skills">
            {SKILL_IDS.map((s) => {
              const v = d.skills[s];
              return (
                <div key={s} className={v.proficient ? 'prof' : ''}>
                  <span>
                    {v.proficient ? '◆' : '◇'} <Term k={`skill:${s}`}>{SKILLS[s].name}</Term>
                  </span>
                  <b>
                    {signed(v.bonus)}
                    {v.adv && !v.dis ? ' 有利' : ''}
                    {v.dis && !v.adv ? ' 不利' : ''}
                  </b>
                </div>
              );
            })}
          </div>

          <h4>特技</h4>
          <div className="chips">
            {ORIGINS[sheet.origin].trait && (
              <Term className="chip" title={ORIGINS[sheet.origin].trait} text={ORIGINS[sheet.origin].desc}>
                {ORIGINS[sheet.origin].trait}
              </Term>
            )}
            {sheet.feats.map((f) => (
              <Term key={f} k={`feat:${f}`} className="chip">
                {FEATS[f]?.name ?? f}
              </Term>
            ))}
          </div>
        </>
      )}

      {show('spells') && sheet.spells.length > 0 && (
        <>
          <h4>呪文</h4>
          <div className="spell-list">
            {sheet.spells.map((id) => {
              const sp = SPELLS[id];
              if (!sp) return null;
              return (
                <div key={id} className="spell-row">
                  <span>
                    <Term k={`spell:${id}`}>{sp.name}</Term>
                    <span className="qty">MP {sp.mp}</span>
                  </span>
                  {spellActions?.(sp)}
                </div>
              );
            })}
          </div>
        </>
      )}
      {only === 'spells' && sheet.spells.length === 0 && <p className="muted">呪文の心得はない。</p>}

      {show('items') && (
        <>
          <h4>装備</h4>
          <div className="equip">
            <div>
              <span>武器</span>
              {sheet.equip.weapon ? <EquipName id={sheet.equip.weapon} /> : <i>素手</i>}
              {onEquip && sheet.equip.weapon && (
                <button className="mini" onClick={() => onEquip({ op: 'unequip', slot: 'weapon' })}>
                  外す
                </button>
              )}
            </div>
            <div>
              <span>鎧</span>
              {sheet.equip.armor ? <EquipName id={sheet.equip.armor} /> : <i>なし</i>}
              {onEquip && sheet.equip.armor && (
                <button className="mini" onClick={() => onEquip({ op: 'unequip', slot: 'armor' })}>
                  外す
                </button>
              )}
            </div>
            <div>
              <span>盾</span>
              {sheet.equip.shield ? <EquipName id="shield" /> : <i>なし</i>}
              {onEquip && sheet.equip.shield && (
                <button className="mini" onClick={() => onEquip({ op: 'unequip', slot: 'shield' })}>
                  外す
                </button>
              )}
            </div>
            {sheet.equip.acc.map((id, i) => (
              <div key={`${id}-${i}`}>
                <span>装飾</span>
                <EquipName id={id} />
                {onEquip && (
                  <button className="mini" onClick={() => onEquip({ op: 'unequip', slot: 'acc', itemId: id })}>
                    外す
                  </button>
                )}
              </div>
            ))}
          </div>

          <h4>
            持ち物（{sheet.items.length} / {BAG_SLOTS}）<span className="gold">金貨 {sheet.gold}</span>
          </h4>
          <div className="bag">
            {sheet.items.length === 0 && <p className="muted">荷袋は空だ。</p>}
            {sheet.items.map((s, i) => {
              const def = ITEMS[s.itemId];
              const equippable = !!def && (!!def.weapon || !!def.armor || def.kind === 'shield' || !!def.accessory);
              return (
                <div key={i} className="bag-row">
                  <ItemLabel stack={s} />
                  <span className="row">
                    {onEquip && equippable && (
                      <button className="mini" onClick={() => onEquip({ op: 'equip', index: i })}>
                        装備
                      </button>
                    )}
                    {itemActions?.(s, i)}
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function LevelUp({ sheet, onLevelUp }: { sheet: Sheet; onLevelUp: (c: LevelUpChoice) => void }) {
  return (
    <div className="levelup">
      <h4>成長の刻</h4>
      {sheet.pending.abilities > 0 && (
        <div>
          <p>能力値をひとつ +1 する（残り {sheet.pending.abilities}）</p>
          <div className="chips">
            {ABILITIES.map((a) => (
              <button key={a} className="mini" disabled={sheet.abilities[a] >= ABILITY_MAX + 2} onClick={() => onLevelUp({ ability: a })}>
                {ABILITY_INFO[a].name} {signed(sheet.abilities[a])}
              </button>
            ))}
          </div>
        </div>
      )}
      {sheet.pending.feats > 0 && (
        <div>
          <p>特技をひとつ修める（残り {sheet.pending.feats}）</p>
          <div className="pick-list">
            {availableFeats(sheet).map((f) => (
              <button key={f.id} className="pick" onClick={() => onLevelUp({ feat: f.id })}>
                <b>{f.name}</b>
                <span>{f.desc}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {sheet.pending.spells > 0 && (
        <div>
          <p>呪文をひとつ覚える（残り {sheet.pending.spells}）</p>
          <div className="pick-list">
            {availableSpells(sheet).map((s) => (
              <button key={s.id} className="pick" onClick={() => onLevelUp({ spell: s.id })}>
                <b>
                  {s.name}（MP {s.mp}）
                </b>
                <span>{s.desc}</span>
              </button>
            ))}
            {availableSpells(sheet).length === 0 && <p className="muted">いま覚えられる呪文はない。位階が上がれば道が開ける。</p>}
          </div>
        </div>
      )}
    </div>
  );
}
