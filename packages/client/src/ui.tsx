// どの画面でも使う小さな部品: 用語の説明・肖像・ダイアログ・音の設定。
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  CONDITIONS, PORTRAITS_PER_CLASS, glossaryEntry,
  type ClassId, type CondInst, type HpState, type ItemKind,
} from '@trpg-kagaribi/shared';
import { getAudioSettings, setAudioSettings, subscribeAudio } from './audio.ts';

// ===== 用語の説明（カーソルを合わせる・タップ・長押し） =====

interface Tip {
  title: string;
  text: string;
  x: number;
  y: number;
  below: boolean;
}
let tip: Tip | null = null;
const tipListeners = new Set<() => void>();
function setTip(next: Tip | null): void {
  tip = next;
  for (const f of tipListeners) f();
}
const subscribeTip = (f: () => void) => {
  tipListeners.add(f);
  return () => tipListeners.delete(f);
};

function showTip(el: HTMLElement, title: string, text: string): void {
  const r = el.getBoundingClientRect();
  const below = r.top < 150;
  setTip({ title, text, x: Math.min(window.innerWidth - 170, Math.max(170, r.left + r.width / 2)), y: below ? r.bottom + 8 : r.top - 8, below });
}

/** 画面のいちばん上に 1 つだけ置く、説明の吹き出し */
export function TipLayer() {
  const t = useSyncExternalStore(subscribeTip, () => tip);
  useEffect(() => {
    const hide = () => setTip(null);
    window.addEventListener('scroll', hide, true);
    return () => window.removeEventListener('scroll', hide, true);
  }, []);
  if (!t) return null;
  return (
    <div className={`tip ${t.below ? 'below' : ''}`} style={{ left: t.x, top: t.y }} role="tooltip">
      <b>{t.title}</b>
      <span>{t.text}</span>
    </div>
  );
}

/** 説明つきの語。k は用語集の鍵（'cond:prone' など）。title/text を直に渡してもよい */
export function Term({ k, title, text, children, className }: { k?: string; title?: string; text?: string; children?: ReactNode; className?: string }) {
  const e = k ? glossaryEntry(k) : undefined;
  const ttl = title ?? e?.term ?? '';
  const body = text ?? e?.text ?? '';
  const label = children ?? ttl;
  if (!body) return <span className={className}>{label}</span>;
  return (
    <span
      className={`term ${className ?? ''}`}
      tabIndex={0}
      onMouseEnter={(ev) => showTip(ev.currentTarget, ttl, body)}
      onMouseLeave={() => setTip(null)}
      onFocus={(ev) => showTip(ev.currentTarget, ttl, body)}
      onBlur={() => setTip(null)}
      onClick={(ev) => {
        // スマホではタップで出し、もう一度で消す
        if (tip && tip.title === ttl) setTip(null);
        else showTip(ev.currentTarget, ttl, body);
      }}
    >
      {label}
    </span>
  );
}

export function Conds({ conds }: { conds: CondInst[] | undefined }) {
  if (!conds || conds.length === 0) return null;
  return (
    <span className="conds">
      {conds.map((c, i) => (
        <Term key={`${c.id}-${i}`} k={`cond:${c.id}`} className={`cond ${CONDITIONS[c.id].good ? 'good' : 'bad'}`}>
          {CONDITIONS[c.id].name}
          {c.rounds !== undefined ? ` ${c.rounds}` : ''}
        </Term>
      ))}
    </span>
  );
}

// ===== 肖像（クラスの紋章） =====

const PALETTES: Array<[string, string, string]> = [
  ['#7a1f1a', '#e8c26a', '#2a0f0c'],
  ['#1f3d5c', '#d9dfe6', '#0c1826'],
  ['#2f5230', '#e6d38a', '#102010'],
  ['#4a2a5e', '#f0c9a0', '#1a0f24'],
];

function Emblem({ cls, fg }: { cls: ClassId; fg: string }) {
  const s = { fill: 'none', stroke: fg, strokeWidth: 3, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (cls) {
    case 'fighter':
      return (
        <g {...s}>
          <path d="M50 18 L50 62" />
          <path d="M38 56 L62 56" />
          <path d="M50 62 L50 74" />
          <path d="M45 18 L50 10 L55 18" fill={fg} />
          <circle cx="50" cy="78" r="3" fill={fg} />
        </g>
      );
    case 'rogue':
      return (
        <g {...s}>
          <path d="M30 68 L62 36" />
          <path d="M62 36 L72 22 L66 40 Z" fill={fg} />
          <path d="M34 56 L44 66" />
          <path d="M70 68 L38 36" />
          <path d="M38 36 L28 22 L34 40 Z" fill={fg} />
          <path d="M66 56 L56 66" />
        </g>
      );
    case 'ranger':
      return (
        <g {...s}>
          <path d="M34 18 Q70 46 34 76" />
          <path d="M34 18 L34 76" strokeWidth={1.5} />
          <path d="M26 47 L72 47" />
          <path d="M72 47 L63 41 M72 47 L63 53" />
        </g>
      );
    case 'cleric':
      return (
        <g {...s}>
          <circle cx="50" cy="46" r="13" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
            <path key={a} d="M50 24 L50 16" transform={`rotate(${a} 50 46)`} />
          ))}
          <path d="M50 38 L50 54 M43 44 L57 44" />
        </g>
      );
    case 'mage':
      return (
        <g {...s}>
          <path d="M50 14 L57 36 L80 36 L61 50 L68 72 L50 58 L32 72 L39 50 L20 36 L43 36 Z" />
          <circle cx="50" cy="45" r="4" fill={fg} />
        </g>
      );
    case 'bard':
      return (
        <g {...s}>
          <ellipse cx="44" cy="60" rx="15" ry="12" transform="rotate(-25 44 60)" />
          <path d="M55 50 L74 20" />
          <path d="M70 18 L78 23 M66 24 L74 29" />
          <circle cx="44" cy="60" r="4" />
        </g>
      );
  }
}

/** 肖像。クラスごとに 4 人ぶんの絵（content/img/p-<クラス>-<0〜3>.jpg）。おともは専用の絵（c-<クラス>.jpg）と緑の縁。絵が読めなければ紋章を出す */
export function Portrait({ cls, portrait, size = 56, dim, companion }: { cls: ClassId; portrait: number; size?: number; dim?: boolean; companion?: boolean }) {
  const [broken, setBroken] = useState(false);
  const n = ((portrait % PORTRAITS_PER_CLASS) + PORTRAITS_PER_CLASS) % PORTRAITS_PER_CLASS;
  if (!broken) {
    return <img className={`portrait pic ${companion ? 'companion' : ''} ${dim ? 'dim' : ''}`} src={companion ? `/img/c-${cls}.jpg` : `/img/p-${cls}-${n}.jpg`} width={size} height={size} alt="" loading="lazy" onError={() => setBroken(true)} />;
  }
  return <Crest cls={cls} portrait={portrait} size={size} dim={dim} />;
}

/** 肖像えらび。上の段は顔の見える絵、下の段は顔の見えない絵 */
export function PortraitPicker({ cls, value, onPick, size = 88 }: { cls: ClassId; value: number; onPick: (n: number) => void; size?: number }) {
  return (
    <div className="portrait-picker" role="radiogroup" aria-label="肖像">
      {Array.from({ length: PORTRAITS_PER_CLASS }, (_, i) => (
        <button key={i} type="button" role="radio" aria-checked={value === i} className={`portrait-pick ${value === i ? 'on' : ''}`} onClick={() => onPick(i)}>
          <Portrait cls={cls} portrait={i} size={size} />
        </button>
      ))}
    </div>
  );
}

/** クラスの紋章（肖像の絵が読めないときの代わり） */
function Crest({ cls, portrait, size = 56, dim }: { cls: ClassId; portrait: number; size?: number; dim?: boolean }) {
  const [bg, fg, dark] = PALETTES[((portrait % 4) + 4) % 4]!;
  const id = `pg-${cls}-${portrait}`;
  return (
    <svg className={`portrait ${dim ? 'dim' : ''}`} width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <defs>
        <radialGradient id={id} cx="50%" cy="35%" r="75%">
          <stop offset="0%" stopColor={bg} />
          <stop offset="100%" stopColor={dark} />
        </radialGradient>
      </defs>
      <path d="M8 6 H92 V52 Q92 82 50 96 Q8 82 8 52 Z" fill={`url(#${id})`} stroke="#c9a24b" strokeWidth="4" />
      <path d="M15 12 H85 V52 Q85 76 50 88 Q15 76 15 52 Z" fill="none" stroke={fg} strokeWidth="1" opacity="0.45" />
      <Emblem cls={cls} fg={fg} />
    </svg>
  );
}

const KIND_PATH: Record<ItemKind, string> = {
  weapon: 'M4 20 L16 8 M16 8 L20 4 L18 10 Z M6 14 L10 18',
  armor: 'M6 4 H18 V12 Q18 18 12 21 Q6 18 6 12 Z',
  shield: 'M5 5 H19 V11 Q19 18 12 21 Q5 18 5 11 Z M12 5 V21',
  consumable: 'M10 3 H14 V8 L18 17 Q18 21 12 21 Q6 21 6 17 L10 8 Z',
  tool: 'M5 19 L14 10 M13 5 Q18 4 19 9 L15 10 L14 6 Z',
  magic: 'M12 3 L14 10 L21 12 L14 14 L12 21 L10 14 L3 12 L10 10 Z',
  food: 'M4 13 H20 Q20 20 12 20 Q4 20 4 13 Z M8 9 Q9 7 8 5 M12 9 Q13 7 12 5 M16 9 Q17 7 16 5',
  ingredient: 'M12 21 Q4 16 6 9 Q9 4 12 8 Q15 4 18 9 Q20 16 12 21 Z',
};

/** 品物の種類の小さな印 */
export function KindIcon({ kind }: { kind: ItemKind | 'story' }) {
  const d = kind === 'story' ? 'M6 4 H16 L19 7 V20 H6 Z M9 10 H16 M9 14 H16' : KIND_PATH[kind];
  return (
    <svg className={`kind-icon k-${kind}`} width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// ===== ダイアログ =====

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button className="ghost" onClick={onClose} aria-label="閉じる">
            ✕
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Confirm({ title, children, yes, onYes, onNo, danger }: { title: string; children: ReactNode; yes: string; onYes: () => void; onNo: () => void; danger?: boolean }) {
  return (
    <Modal title={title} onClose={onNo}>
      <div className="confirm-body">{children}</div>
      <div className="row end">
        <button className="ghost" onClick={onNo}>
          やめておく
        </button>
        <button className={danger ? 'danger' : 'primary'} onClick={onYes}>
          {yes}
        </button>
      </div>
    </Modal>
  );
}

// ===== 音の設定 =====

export function AudioControls() {
  const s = useSyncExternalStore(subscribeAudio, getAudioSettings);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div className="audio" ref={ref}>
      <button className="ghost" onClick={() => setOpen(!open)} title="音の設定">
        {s.sfx || s.bgm ? '♪ 音' : '♪ 消音'}
      </button>
      {open && (
        <div className="audio-pop">
          <label>
            <input type="checkbox" checked={s.bgm} onChange={(e) => setAudioSettings({ bgm: e.target.checked })} /> 楽の音（BGM）
          </label>
          <label>
            <input type="checkbox" checked={s.sfx} onChange={(e) => setAudioSettings({ sfx: e.target.checked })} /> 効果音
          </label>
          <label>
            音量
            <input type="range" min={0} max={1} step={0.05} value={s.volume} onChange={(e) => setAudioSettings({ volume: Number(e.target.value) })} />
          </label>
        </div>
      )}
    </div>
  );
}

// ===== こまごま =====

export const HP_STATE_LABEL: Record<HpState, string> = { healthy: '健在', hurt: '手負い', bloodied: '満身創痍', down: '昏倒', gone: '離脱' };

export function HpBar({ hp, max, state }: { hp?: number; max?: number; state: HpState }) {
  if (hp === undefined || max === undefined) return <span className={`hp-state s-${state}`}>{HP_STATE_LABEL[state]}</span>;
  const pct = Math.max(0, Math.min(100, (hp / Math.max(1, max)) * 100));
  return (
    <span className="hp-bar" title={`HP ${hp} / ${max}`}>
      <span className={`fill s-${state}`} style={{ width: `${pct}%` }} />
      <span className="num">
        {hp} / {max}
      </span>
    </span>
  );
}

/** 残り時間（ミリ秒）を、受け取った時刻から数えて秒で返す */
export function useCountdown(ms: number | null, stamp: number): number | null {
  const [, tick] = useState(0);
  useEffect(() => {
    if (ms === null) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [ms, stamp]);
  if (ms === null) return null;
  return Math.max(0, Math.ceil((stamp + ms - Date.now()) / 1000));
}

/** 失敗したら文を返す形にそろえる */
export async function attempt<T>(run: () => Promise<T>, onError: (message: string) => void): Promise<T | null> {
  try {
    return await run();
  } catch (e) {
    onError(e instanceof Error ? e.message : String(e));
    return null;
  }
}
