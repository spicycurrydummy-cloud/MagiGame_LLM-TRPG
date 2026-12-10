// 用語集。決まりのデータ（shared の glossary()）を分類と検索で引く。
import { useMemo, useState } from 'react';
import { glossary, type GlossaryCategory } from '@trpg-kagaribi/shared';
import { Modal } from './ui.tsx';

const CATEGORIES: GlossaryCategory[] = ['基本', '行動', '戦闘', '状態', '能力値', '技能', '生まれ', 'クラス', '特技', '呪文', '品物', '料理', '敵'];

/** 敵と料理は、出会った・作ったものだけ中身を見せる */
export function GlossaryModal({ onClose, bestiary = [], recipes = [] }: { onClose: () => void; bestiary?: string[]; recipes?: string[] }) {
  const [cat, setCat] = useState<GlossaryCategory | 'すべて'>('基本');
  const [q, setQ] = useState('');
  const all = useMemo(() => glossary(), []);
  const known = (key: string) => {
    if (key.startsWith('monster:')) return bestiary.includes(key.slice(8));
    if (key.startsWith('recipe:')) return recipes.includes(key.slice(7));
    return true;
  };
  const query = q.trim();
  const list = all.filter((e) => {
    if (query) return known(e.key) && (e.term.includes(query) || e.text.includes(query));
    return cat === 'すべて' || e.category === cat;
  });
  return (
    <Modal title="用語集" onClose={onClose} wide>
      <div className="glossary">
        <input className="search" placeholder="言葉を探す…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <div className="tabs wrap">
          {CATEGORIES.map((c) => (
            <button key={c} className={!query && cat === c ? 'on' : ''} onClick={() => { setCat(c); setQ(''); }}>
              {c}
            </button>
          ))}
        </div>
        <dl>
          {list.map((e) =>
            known(e.key) ? (
              <div key={e.key}>
                <dt>
                  {e.term}
                  <span className="cat">{e.category}</span>
                </dt>
                <dd>{e.text}</dd>
              </div>
            ) : (
              <div key={e.key} className="unknown">
                <dt>？？？<span className="cat">{e.category}</span></dt>
                <dd>{e.category === '敵' ? 'まだ相まみえていない。' : 'まだ作ったことがない。食材の組み合わせを試してみよ。'}</dd>
              </div>
            ),
          )}
          {list.length === 0 && <p className="muted">見当たらない。</p>}
        </dl>
      </div>
    </Modal>
  );
}
