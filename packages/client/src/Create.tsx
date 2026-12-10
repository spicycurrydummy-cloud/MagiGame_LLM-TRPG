// 冒険者を作る。能力値 +6 点の割りふり、生まれ・クラス・技能・肖像。
import { useMemo, useState } from 'react';
import {
  ABILITIES, ABILITY_INFO, ABILITY_MAX, ABILITY_MIN, ABILITY_POINTS, CLASSES, CLASS_IDS, FEATS, ITEMS, NAME_MAX, ORIGINS, ORIGIN_IDS,
  SKILLS, SKILL_IDS, SPELLS, derive, freeSkillCount, newSheet, signed, validateDraft,
  type Ability, type CharacterDraft, type ClassId, type OriginId, type Sheet, type SkillId,
} from '@trpg-kagaribi/shared';
import { api } from './api.ts';
import { Modal, PortraitPicker, Term, attempt } from './ui.tsx';

const ZERO: Record<Ability, number> = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };

/** クラスごとの、迷ったときの割りふり */
const SUGGEST: Record<ClassId, Record<Ability, number>> = {
  fighter: { str: 3, dex: 0, con: 2, int: -1, wis: 1, cha: 1 },
  rogue: { str: 0, dex: 3, con: 1, int: 1, wis: 1, cha: 0 },
  ranger: { str: 0, dex: 3, con: 1, int: 0, wis: 2, cha: 0 },
  cleric: { str: 1, dex: 0, con: 2, int: 0, wis: 3, cha: 0 },
  mage: { str: -1, dex: 2, con: 1, int: 3, wis: 1, cha: 0 },
  bard: { str: 0, dex: 2, con: 1, int: 0, wis: 0, cha: 3 },
};

export function CreateModal({ onClose, onCreated }: { onClose: () => void; onCreated: (s: Sheet) => void }) {
  const [name, setName] = useState('');
  const [origin, setOrigin] = useState<OriginId>('human');
  const [cls, setCls] = useState<ClassId>('fighter');
  const [abilities, setAbilities] = useState<Record<Ability, number>>(SUGGEST.fighter);
  const [skills, setSkills] = useState<SkillId[]>([]);
  const [portrait, setPortrait] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const def = CLASSES[cls];
  const want = freeSkillCount(origin);
  const picked = skills.filter((s) => !def.skills.includes(s)).slice(0, want);
  const draft: CharacterDraft = { name, origin, cls, abilities, skills: picked, portrait };
  const problem = validateDraft(draft);
  const spent = ABILITIES.reduce((n, a) => n + abilities[a], 0);
  const preview = useMemo(() => derive(newSheet('preview', '', '', { ...draft, name: name || '名無し' })), [JSON.stringify(draft)]); // eslint-disable-line

  const bump = (a: Ability, by: number) => {
    const v = abilities[a] + by;
    if (v < ABILITY_MIN || v > ABILITY_MAX) return;
    setAbilities({ ...abilities, [a]: v });
  };
  const toggleSkill = (s: SkillId) => {
    if (def.skills.includes(s)) return;
    if (picked.includes(s)) setSkills(picked.filter((x) => x !== s));
    else if (picked.length < want) setSkills([...picked, s]);
  };
  const submit = async () => {
    setBusy(true);
    const s = await attempt(() => api.createCharacter(draft), setError);
    setBusy(false);
    if (s) onCreated(s);
  };

  return (
    <Modal title="冒険者を登録する" onClose={onClose} wide>
      <div className="create">
        <section>
          <h4>名</h4>
          <input value={name} maxLength={NAME_MAX} placeholder="冒険者の名" onChange={(e) => setName(e.target.value)} autoFocus />
          <h4>肖像</h4>
          <PortraitPicker cls={cls} value={portrait} onPick={setPortrait} />
          <p className="muted small">下の段は顔の見えない姿。登録のあとも、宿でいつでも掛けかえられる。</p>

          <h4>生まれ</h4>
          <div className="pick-list two">
            {ORIGIN_IDS.map((o) => (
              <button key={o} className={`pick ${origin === o ? 'on' : ''}`} onClick={() => setOrigin(o)}>
                <b>{ORIGINS[o].name}<small>{ORIGINS[o].trait}</small></b>
                <span>{ORIGINS[o].desc}</span>
              </button>
            ))}
          </div>

          <h4>クラス</h4>
          <div className="pick-list two">
            {CLASS_IDS.map((c) => (
              <button key={c} className={`pick ${cls === c ? 'on' : ''}`} onClick={() => { setCls(c); setAbilities(SUGGEST[c]); }}>
                <b>{CLASSES[c].name}</b>
                <span>{CLASSES[c].desc}</span>
              </button>
            ))}
          </div>
        </section>

        <section>
          <h4>
            能力値<span className={`points ${spent === ABILITY_POINTS ? 'ok' : ''}`}>残り {ABILITY_POINTS - spent} 点</span>
          </h4>
          <p className="muted small">0 から始めて +{ABILITY_POINTS} 点を配る。上限は +{ABILITY_MAX}。ひとつだけ −1 にすれば 1 点浮く。</p>
          <div className="ability-edit">
            {ABILITIES.map((a) => (
              <div key={a}>
                <Term k={`ability:${a}`}>{ABILITY_INFO[a].name}</Term>
                <button className="mini" onClick={() => bump(a, -1)} disabled={abilities[a] <= ABILITY_MIN}>−</button>
                <b>{signed(abilities[a])}</b>
                <button className="mini" onClick={() => bump(a, 1)} disabled={abilities[a] >= ABILITY_MAX}>＋</button>
              </div>
            ))}
          </div>
          <div className="row">
            <button className="mini" onClick={() => setAbilities(SUGGEST[cls])}>{def.name}向きに配る</button>
            <button className="mini" onClick={() => setAbilities(ZERO)}>白紙に戻す</button>
          </div>

          <h4>
            技能<span className={`points ${picked.length === want ? 'ok' : ''}`}>あと {want - picked.length} つ</span>
          </h4>
          <div className="skill-pick">
            {SKILL_IDS.map((s) => {
              const fixed = def.skills.includes(s);
              const on = fixed || picked.includes(s);
              return (
                <button key={s} className={`${on ? 'on' : ''} ${fixed ? 'fixed' : ''}`} onClick={() => toggleSkill(s)} aria-disabled={fixed}>
                  <Term k={`skill:${s}`}>{SKILLS[s].name}</Term>
                  <small>{ABILITY_INFO[SKILLS[s].ability].name}{fixed ? '・得意' : ''}</small>
                </button>
              );
            })}
          </div>

          <h4>仕上がり</h4>
          <div className="vitals">
            <div><Term k="basic:hp">HP</Term><b>{preview.maxHp}</b></div>
            {def.casting && <div><Term k="basic:mp">MP</Term><b>{preview.maxMp}</b></div>}
            <div><Term k="basic:def">防御値</Term><b>{preview.def}</b></div>
            <div className="wide">攻撃<b>{preview.attack.name} {signed(preview.attack.bonus)}／{preview.attack.die}{preview.attack.dmg ? signed(preview.attack.dmg) : ''}</b></div>
          </div>
          <p className="small">
            初期装備: {[def.gear.weapon, def.gear.armor, def.gear.shield ? 'shield' : null].filter((x): x is string => !!x).map((id) => ITEMS[id]?.name).join('、')}
            、{def.gear.items.map(([id, n]) => `${ITEMS[id]?.name}×${n}`).join('、')}
          </p>
          {(def.feats.length > 0 || def.spells.length > 0) && (
            <p className="small">
              {def.feats.map((f) => <Term key={f} k={`feat:${f}`} className="chip">{FEATS[f]?.name}</Term>)}
              {def.spells.map((s) => <Term key={s} k={`spell:${s}`} className="chip">{SPELLS[s]?.name}</Term>)}
            </p>
          )}
        </section>
      </div>
      {(error || problem) && <p className={error ? 'error' : 'muted'}>{error || problem}</p>}
      <div className="row end">
        <button className="ghost" onClick={onClose}>やめておく</button>
        <button className="primary" disabled={!!problem || busy} onClick={submit}>この者を登録する</button>
      </div>
    </Modal>
  );
}
