// 物語のログの 1 行。種類ごとに体裁を変える。
import { signed, type LogEntry, type RollInfo } from '@trpg-kagaribi/shared';

const EDGE = { none: '', adv: '有利', dis: '不利' } as const;

export function RollCard({ roll, name }: { roll: RollInfo; name?: string }) {
  const verdict = roll.crit ? '大成功' : roll.fumble ? '大失敗' : roll.success === undefined ? '' : roll.success ? '成功' : '失敗';
  const tone = roll.crit ? 'crit' : roll.fumble ? 'fumble' : roll.success === undefined ? '' : roll.success ? 'ok' : 'ng';
  return (
    <div className={`roll-card ${tone}`}>
      <div className="die" aria-label={`出目 ${roll.die}`}>
        <svg viewBox="0 0 48 48" width="44" height="44" aria-hidden>
          <path d="M24 3 L43 14 V34 L24 45 L5 34 V14 Z" />
          <path d="M24 3 L10 30 H38 Z M5 14 L10 30 L24 45 L38 30 L43 14" className="facet" />
        </svg>
        <b>{roll.die}</b>
      </div>
      <div className="roll-body">
        <div className="roll-label">
          {name && <span className="who">{name}</span>} {roll.label}
          {roll.edge !== 'none' && <span className={`edge ${roll.edge}`}>{EDGE[roll.edge]}（{roll.dice.join('・')}）</span>}
        </div>
        <div className="roll-math">
          {roll.die} {signed(roll.mod)}
          {roll.bonus ? ` ${signed(roll.bonus)}` : ''} = <b>{roll.total}</b>
          {roll.dc !== undefined && <span className="dc">／目標 {roll.dc}</span>}
          {verdict && <span className="verdict">{verdict}</span>}
        </div>
      </div>
    </div>
  );
}

export function LogLine({ e }: { e: LogEntry }) {
  switch (e.kind) {
    case 'gm':
      return (
        <div className="log-gm">
          {e.text.split(/\n+/).map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
      );
    case 'say':
      return (
        <p className="log-say">
          <span className="who">{e.name}</span>「{e.text}」
        </p>
      );
    case 'declare':
      return (
        <p className="log-declare">
          <span className="who">{e.name}</span>
          <span className="mark">宣言</span>
          {e.text}
        </p>
      );
    case 'roll':
      return e.roll ? <RollCard roll={e.roll} name={e.name} /> : <p className="log-system">{e.text}</p>;
    case 'scene':
      return (
        <div className="log-scene">
          <span>{e.text}</span>
        </div>
      );
    case 'combat':
      return <p className="log-combat">{e.text}</p>;
    case 'reward':
      return <p className="log-reward">{e.text}</p>;
    case 'food':
      return <p className="log-food">{e.text}</p>;
    default:
      return <p className="log-system">{e.text}</p>;
  }
}
