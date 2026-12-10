// 戦闘の処理。サイコロも数字もすべてここ（サーバ）で決める。GM は語るだけ。
// タイマーや LLM は持たない。session.ts が step() を呼んで進める。
import {
  ABILITY_INFO, CLASSES, CONDITIONS, ITEMS, addItem, MONSTERS, MONSTER_LIST, SKILLS, SPELLS, combineEdge, dangerOf, derive, encounterBudget,
  fillEncounter, hasSpecial, itemName, rollD20, rollDice, rollDie,
  type Ability, type CombatAction, type CondInst, type ConditionId, type D20Roll, type Edge, type LogKind, type MonsterDef,
  type Rng, type RollInfo, type SkillId, type SpellDef,
  COMPANION_KINDS,
} from '@trpg-kagaribi/shared';
import { membersOf, type Combat, type Enemy, type Group, type PcState, type SaveState } from './state.ts';

export interface Env {
  save: SaveState;
  rng: Rng;
  log(groupId: string, kind: LogKind, text: string, extra?: { name?: string; charId?: string; roll?: RollInfo }): void;
}

export const pcId = (charId: string) => `pc:${charId}`;
const isPc = (id: string) => id.startsWith('pc:');

// ===== 状態 =====

export const hasCond = (conds: CondInst[], id: ConditionId) => conds.some((c) => c.id === id);
export function addCond(conds: CondInst[], id: ConditionId): void {
  const rounds = CONDITIONS[id].rounds;
  const cur = conds.find((c) => c.id === id);
  if (cur) cur.rounds = rounds;
  else conds.push(rounds === undefined ? { id } : { id, rounds });
}
export function removeCond(conds: CondInst[], id: ConditionId): boolean {
  const i = conds.findIndex((c) => c.id === id);
  if (i < 0) return false;
  conds.splice(i, 1);
  return true;
}
const selfDis = (conds: CondInst[]): Edge => (conds.some((c) => CONDITIONS[c.id].selfDis) ? 'dis' : 'none');
const hitEdge = (conds: CondInst[]): Edge => combineEdge(conds.some((c) => CONDITIONS[c.id].hitAdv) && 'adv', conds.some((c) => CONDITIONS[c.id].hitDis) && 'dis');
const helpless = (conds: CondInst[]) => conds.some((c) => CONDITIONS[c.id].helpless);

export function rollInfo(label: string, r: D20Roll, dc?: number, success?: boolean): RollInfo {
  return { label, die: r.die, dice: r.dice, edge: r.edge, mod: r.mod, bonus: r.bonus, total: r.total, dc, success, crit: r.crit, fumble: r.fumble };
}

/** PC の判定。鼓舞・次の判定への有利不利・ハーフリングの幸運もここで使う */
export function pcCheck(env: Env, pc: PcState, mod: number, edge: Edge, opts: { useEdge?: boolean } = {}): D20Roll {
  const e = combineEdge(edge, opts.useEdge === false ? null : pc.edge, selfDis(pc.conds));
  if (opts.useEdge !== false) pc.edge = null;
  const bonus = removeCond(pc.conds, 'inspired') ? rollDie(4, env.rng) : 0;
  let r = rollD20(mod, e, env.rng, bonus);
  if (r.die === 1 && pc.sheet.origin === 'halfling' && !pc.used.includes('reroll')) {
    pc.used.push('reroll');
    r = rollD20(mod, 'none', env.rng, bonus);
  }
  return r;
}

export function skillMod(pc: PcState, key: SkillId | Ability): { mod: number; edge: Edge; name: string } {
  const d = derive(pc.sheet, pc.buff);
  if (key in SKILLS) {
    const s = d.skills[key as SkillId];
    return { mod: s.bonus, edge: combineEdge(s.adv && 'adv', s.dis && 'dis'), name: `〈${SKILLS[key as SkillId].name}〉` };
  }
  return { mod: pc.sheet.abilities[key as Ability], edge: 'none', name: ABILITY_INFO[key as Ability].name };
}

/** 抵抗の判定。resist に入っている状態への抵抗は有利 */
function pcSave(env: Env, pc: PcState, ability: Ability, dc: number, cond?: ConditionId): boolean {
  const d = derive(pc.sheet, pc.buff);
  const r = rollD20(pc.sheet.abilities[ability], cond && d.resist.includes(cond) ? 'adv' : 'none', env.rng);
  return r.total >= dc;
}

// ===== HP =====

export function healPc(pc: PcState, amount: number): number {
  const max = derive(pc.sheet, pc.buff).maxHp;
  const before = pc.hp;
  pc.hp = Math.min(max, pc.hp + Math.max(0, amount));
  if (before <= 0 && pc.hp > 0) {
    removeCond(pc.conds, 'unconscious');
    pc.death = { s: 0, f: 0 };
  }
  return pc.hp - before;
}

/** PC にダメージ。HP 0 になれば気絶。もう倒れているなら死亡判定の失敗が増える */
export function damagePc(env: Env, g: Group, pc: PcState, amount: number): number {
  let dmg = Math.max(0, Math.round(amount));
  const c = g.combat;
  if (c && dmg > 0 && hasSpecial(pc.sheet, 'uncanny') && !c.roundUsed.includes(`uncanny:${pc.sheet.id}`)) {
    c.roundUsed.push(`uncanny:${pc.sheet.id}`);
    dmg = Math.floor(dmg / 2);
  }
  if (dmg <= 0) return 0;
  removeCond(pc.conds, 'asleep');
  if (pc.hp <= 0) {
    if (env.save.danger >= 2 && pc.death.s < 3) {
      pc.death.f++;
      resolveDeath(env, g, pc);
    }
    return dmg;
  }
  if (dmg >= pc.hp && hasSpecial(pc.sheet, 'diehard') && !pc.used.includes('diehard')) {
    pc.used.push('diehard');
    pc.hp = 1;
    env.log(g.id, 'combat', `${pc.sheet.name}は〈不屈〉で踏みとどまった。`, { charId: pc.sheet.id });
    return dmg;
  }
  pc.hp = Math.max(0, pc.hp - dmg);
  if (pc.hp === 0) {
    pc.conds = pc.conds.filter((x) => x.id === 'poisoned' || x.id === 'burning');
    addCond(pc.conds, 'unconscious');
    pc.death = { s: 0, f: 0 };
    env.log(g.id, 'combat', `${pc.sheet.name}は倒れた。`, { charId: pc.sheet.id });
  }
  return dmg;
}

function resolveDeath(env: Env, g: Group, pc: PcState): void {
  if (pc.death.f < 3) return;
  if (env.save.danger === 3) {
    pc.dead = true;
    env.log(g.id, 'system', `${pc.sheet.name}は息絶えた。その名は墓碑に刻まれる。`, { charId: pc.sheet.id });
  } else {
    pc.serious = true;
    if (!env.save.hurtThisChapter.includes(pc.sheet.id)) env.save.hurtThisChapter.push(pc.sheet.id);
    env.log(g.id, 'system', `${pc.sheet.name}は重傷を負った。次の大休憩まで戦線を離れる。`, { charId: pc.sheet.id });
  }
}

// ===== 戦闘の開始 =====

const DEFAULT_FRONT = new Set(['fighter', 'rogue', 'cleric']);
export const defaultZone = (cls: string) => (DEFAULT_FRONT.has(cls) ? 'front' : 'back') as 'front' | 'back';
/** 戦いの始めに立つ位置。前の戦いで動いた先は持ちこさない */
export const homeZone = (p: PcState) => (p.companion ? (p.companion === 'shield' ? 'front' : 'back') : defaultZone(p.sheet.cls));
/** 戦いの外まで残る状態。転倒・拘束などは戦いの中だけ */
export const lastingCond = (id: ConditionId) => id === 'poisoned' || id === 'unconscious';

/** 戦える仲間（留守番・重傷・死亡をのぞく。おともはふくむ） */
export const fighters = (save: SaveState, g: Group): PcState[] => membersOf(save, g).filter((p) => !p.absent && !p.serious);

/** GM がえらんだ敵を、一行の強さに合わせて数を決める */
export function pickEnemies(kinds: string[], budget: number, boss: boolean): string[] {
  const fit = (m: MonsterDef): MonsterDef => {
    if (m.power <= Math.max(0.5, budget)) return m;
    // 強すぎる敵は、予算におさまるいちばん強い敵（できれば同じ種別）に差しかえる。呼び名は GM のものを残す
    const pool = MONSTER_LIST.filter((x) => x.power <= Math.max(0.5, budget));
    const same = pool.filter((x) => x.kind === m.kind);
    return (same.length ? same : pool).reduce((a, b) => (b.power >= a.power ? b : a));
  };
  const defs = [...new Set(kinds)].map((k) => MONSTERS[k]).filter((m): m is MonsterDef => !!m).map(fit);
  if (defs.length === 0) return [];
  if (!boss) return fillEncounter(defs.map((d) => d.id), budget);
  defs.sort((a, b) => b.power - a.power);
  const [top, ...rest] = defs;
  const out = [top!.id];
  const restBudget = budget - top!.power;
  if (rest.length && restBudget >= Math.min(...rest.map((d) => d.power))) out.push(...fillEncounter(rest.map((d) => d.id), restBudget));
  return out.slice(0, 8);
}

export function startCombat(env: Env, g: Group, kinds: string[], alias: string, boss: boolean): boolean {
  const party = fighters(env.save, g);
  if (party.length === 0 || g.combat) return false;
  const danger = dangerOf(env.save.danger);
  const avg = party.reduce((n, p) => n + p.sheet.level, 0) / party.length;
  const ids = pickEnemies(kinds, encounterBudget(party.length, avg, danger.budget, boss), boss);
  if (ids.length === 0) return false;

  const count: Record<string, number> = {};
  for (const id of ids) count[id] = (count[id] ?? 0) + 1;
  const seen: Record<string, number> = {};
  const mainKind = ids[0]!;
  const enemies: Enemy[] = ids.map((mid, i) => {
    const def = MONSTERS[mid]!;
    const base = mid === mainKind && alias.trim() ? alias.trim().slice(0, 16) : def.name;
    seen[mid] = (seen[mid] ?? 0) + 1;
    const name = count[mid]! > 1 ? `${base} ${'ABCDEFGH'[seen[mid]! - 1]}` : base;
    return { id: `e${i + 1}`, monsterId: mid, name, hp: def.hp, maxHp: def.hp, conds: [], zone: def.ranged ? 'back' : 'front', fled: false };
  });
  // 飛び道具の敵だけなら、前に出す
  if (!enemies.some((e) => e.zone === 'front')) for (const e of enemies) e.zone = 'front';

  const inits: Array<{ id: string; v: number }> = [];
  for (const p of party) {
    const d = derive(p.sheet, p.buff);
    const r = rollD20(d.initiative, d.initiativeAdv ? 'adv' : 'none', env.rng);
    inits.push({ id: pcId(p.sheet.id), v: r.total + 0.5 });
    p.conds = p.conds.filter((c) => lastingCond(c.id));
    p.zone = homeZone(p);
  }
  const kindRoll: Record<string, number> = {};
  for (const e of enemies) {
    kindRoll[e.monsterId] ??= rollD20(MONSTERS[e.monsterId]!.init, 'none', env.rng).total;
    inits.push({ id: e.id, v: kindRoll[e.monsterId]! });
  }
  inits.sort((a, b) => b.v - a.v);

  g.combat = {
    round: 1,
    order: inits.map((x) => x.id),
    turnIdx: -1,
    enemies,
    boss,
    left: { main: false, move: false, minor: false, freePending: false, attacks: 0 },
    guards: {},
    roundUsed: [],
    events: [],
    fled: [],
    totalEnemyHp: enemies.reduce((n, e) => n + e.maxHp, 0),
  };
  for (const id of new Set(ids)) if (!env.save.bestiary.includes(id)) env.save.bestiary.push(id);
  const label = [...new Set(enemies.map((e) => e.name.replace(/ [A-H]$/, '')))].map((n) => `${n}${enemies.filter((e) => e.name.replace(/ [A-H]$/, '') === n).length > 1 ? ` ×${enemies.filter((e) => e.name.replace(/ [A-H]$/, '') === n).length}` : ''}`).join('、');
  env.log(g.id, 'combat', `戦闘開始 ── ${label}`);
  return true;
}

// ===== 参照 =====

const pcOf = (env: Env, id: string): PcState | undefined => (isPc(id) ? env.save.pcs[id.slice(3)] : undefined);
const enemyOf = (c: Combat, id: string): Enemy | undefined => c.enemies.find((e) => e.id === id);
const nameOf = (env: Env, c: Combat, id: string) => pcOf(env, id)?.sheet.name ?? enemyOf(c, id)?.name ?? '?';

/** 戦いの場にいる（倒れていてもよい） */
function present(env: Env, c: Combat, id: string): boolean {
  if (c.fled.includes(id)) return false;
  const p = pcOf(env, id);
  if (p) return !p.dead && !p.serious && !p.absent;
  const e = enemyOf(c, id);
  return !!e && !e.fled && e.hp > 0;
}
/** 立っている */
function standing(env: Env, c: Combat, id: string): boolean {
  if (!present(env, c, id)) return false;
  const p = pcOf(env, id);
  return p ? p.hp > 0 : true;
}
const standingEnemies = (c: Combat) => c.enemies.filter((e) => e.hp > 0 && !e.fled);
const standingParty = (env: Env, c: Combat) => c.order.filter((id) => isPc(id) && standing(env, c, id)).map((id) => pcOf(env, id)!);

/** 近接が届く敵（前衛。前衛がいなければ後衛） */
function meleeReach(c: Combat, e: Enemy): boolean {
  return e.zone === 'front' || !standingEnemies(c).some((x) => x.zone === 'front');
}

export function currentId(c: Combat): string | null {
  return c.order[c.turnIdx] ?? null;
}

export type Outcome = 'victory' | 'defeat' | 'fled';

export function outcome(env: Env, g: Group): Outcome | null {
  const c = g.combat;
  if (!c) return null;
  if (standingEnemies(c).length === 0) return 'victory';
  const pcs = c.order.filter(isPc);
  if (!pcs.some((id) => standing(env, c, id))) {
    return pcs.some((id) => c.fled.includes(id)) && !pcs.some((id) => present(env, c, id)) ? 'fled' : 'defeat';
  }
  return null;
}

// ===== 番の進行 =====

/** 次の番へ。ラウンドが変わったら true を返す */
function nextTurn(env: Env, g: Group): boolean {
  const c = g.combat!;
  let wrapped = false;
  for (let guard = 0; guard < c.order.length + 1; guard++) {
    c.turnIdx++;
    if (c.turnIdx >= c.order.length) {
      c.turnIdx = 0;
      c.round++;
      c.roundUsed = [];
      wrapped = true;
    }
    const id = c.order[c.turnIdx]!;
    if (present(env, c, id)) break;
  }
  beginTurn(env, g);
  return wrapped;
}

function beginTurn(env: Env, g: Group): void {
  const c = g.combat!;
  const id = currentId(c);
  if (!id) return;
  const p = pcOf(env, id);
  const conds = p ? p.conds : enemyOf(c, id)!.conds;
  // 前の番からの「防御態勢」と「かばう」はここで切れる
  removeCond(conds, 'defending');
  for (const k of Object.keys(c.guards)) if (c.guards[k] === id) delete c.guards[k];
  if (hasCond(conds, 'burning')) {
    const d = rollDie(6, env.rng);
    if (p) damagePc(env, g, p, d);
    else damageEnemy(env, g, enemyOf(c, id)!, d);
    env.log(g.id, 'combat', `${nameOf(env, c, id)}は炎に焼かれた（${d}）。${!p && enemyOf(c, id)!.hp <= 0 ? '燃え尽きた。' : ''}`);
  }
  const attacks = p && hasSpecial(p.sheet, 'extra_attack') ? 2 : 1;
  c.left = { main: true, move: true, minor: true, freePending: false, attacks };
  c.roundUsed = c.roundUsed.filter((u) => u !== `aimed:${id}`);
}

/** 番の終わり: 状態の抵抗と、残りラウンドの消化 */
function endTurn(env: Env, g: Group): void {
  const c = g.combat!;
  const id = currentId(c);
  if (!id) return;
  const p = pcOf(env, id);
  const e = p ? undefined : enemyOf(c, id);
  const conds = p ? p.conds : e?.conds;
  if (!conds) return;
  for (const inst of [...conds]) {
    const def = CONDITIONS[inst.id];
    if (def.save) {
      const ok = p ? pcSave(env, p, def.save, 12, inst.id) : rollD20(MONSTERS[e!.monsterId]!.save, 'none', env.rng).total >= 12;
      if (ok) {
        removeCond(conds, inst.id);
        env.log(g.id, 'combat', `${nameOf(env, c, id)}の${def.name}が解けた。`);
      }
    } else if (inst.rounds !== undefined && inst.id !== 'defending') {
      inst.rounds--;
      if (inst.rounds <= 0) removeCond(conds, inst.id);
    }
  }
}

export interface StepResult {
  /** auto: 自動の番を 1 つ進めた／wait: PC の入力を待つ／ended: 決着がついた */
  kind: 'auto' | 'wait' | 'ended';
  outcome?: Outcome;
  /** ラウンドが終わったとき、その回に起きたこと */
  roundEvents?: { round: number; events: string[] };
}

/**
 * 戦闘を 1 歩進める。いまの番が自動（敵・おとも・倒れた PC・行動不能）なら処理して次へ。
 * PC の入力待ちなら 'wait'。
 */
export function step(env: Env, g: Group): StepResult {
  const c = g.combat;
  if (!c) return { kind: 'ended' };
  const done = outcome(env, g);
  if (done) return { kind: 'ended', outcome: done };
  if (c.turnIdx < 0) {
    nextTurn(env, g);
    c.round = 1;
    return { kind: 'auto' };
  }
  const id = currentId(c)!;
  const p = pcOf(env, id);
  if (p && present(env, c, id)) {
    if (p.hp <= 0) {
      deathSave(env, g, p);
      return advance(env, g);
    }
    if (helpless(p.conds)) {
      env.log(g.id, 'combat', `${p.sheet.name}は動けない。`, { charId: p.sheet.id });
      return advance(env, g);
    }
    if (p.companion) {
      companionTurn(env, g, p);
      return advance(env, g);
    }
    if (c.left.main || c.left.freePending) return { kind: 'wait' };
    return advance(env, g);
  }
  const e = enemyOf(c, id);
  if (e && present(env, c, id)) {
    if (helpless(e.conds)) env.log(g.id, 'combat', `${e.name}は動けない。`);
    else enemyTurn(env, g, e);
  }
  return advance(env, g);
}

function advance(env: Env, g: Group): StepResult {
  const c = g.combat!;
  endTurn(env, g);
  const done = outcome(env, g);
  if (done) return { kind: 'ended', outcome: done };
  const round = c.round;
  const wrapped = nextTurn(env, g);
  if (wrapped) {
    const events = c.events;
    c.events = [];
    return { kind: 'auto', roundEvents: { round, events } };
  }
  return { kind: 'auto' };
}

function deathSave(env: Env, g: Group, p: PcState): void {
  if (env.save.danger === 1 || p.death.s >= 3) return;
  const r = rollD20(0, 'none', env.rng);
  const ok = r.die >= 10;
  if (ok) p.death.s++;
  else p.death.f++;
  env.log(g.id, 'roll', `${p.sheet.name}の死亡判定`, { name: p.sheet.name, charId: p.sheet.id, roll: rollInfo('死亡判定', r, 10, ok) });
  if (p.death.s >= 3) env.log(g.id, 'combat', `${p.sheet.name}の容体は安定した。`, { charId: p.sheet.id });
  resolveDeath(env, g, p);
}

// ===== 敵 =====

function damageEnemy(env: Env, g: Group, e: Enemy, amount: number): number {
  const dmg = Math.max(0, Math.round(amount));
  if (dmg <= 0 || e.hp <= 0) return 0;
  removeCond(e.conds, 'asleep');
  e.hp = Math.max(0, e.hp - dmg);
  // 「倒した」は、呼び出した側が攻撃の文に添える（ログの順番が前後しないように）
  if (e.hp === 0) g.combat?.events.push(`${e.name}が倒れた`);
  return dmg;
}

function chooseTarget(env: Env, c: Combat, e: Enemy): PcState | null {
  const def = MONSTERS[e.monsterId]!;
  let pool = standingParty(env, c);
  if (pool.length === 0) return null;
  if (!def.ranged) {
    const front = pool.filter((p) => p.zone === 'front');
    if (front.length) pool = front;
  }
  const pick = (xs: PcState[]) => xs[Math.floor(env.rng() * xs.length)]!;
  if (def.temper === 'weakest') {
    return pool.reduce((a, b) => (b.hp / derive(b.sheet, b.buff).maxHp < a.hp / derive(a.sheet, a.buff).maxHp ? b : a));
  }
  if (def.temper === 'caster') {
    const casters = pool.filter((p) => CLASSES[p.sheet.cls].casting);
    if (casters.length) return pick(casters);
  }
  return pick(pool);
}

function enemyTurn(env: Env, g: Group, e: Enemy): void {
  const c = g.combat!;
  const def = MONSTERS[e.monsterId]!;
  const sp = def.special;
  if (sp && env.rng() < sp.chance) {
    const targets = sp.all ? standingParty(env, c) : [chooseTarget(env, c, e)].filter((p): p is PcState => !!p);
    if (targets.length === 0) return;
    const parts: string[] = [];
    for (const t of targets) {
      const saved = sp.save ? pcSave(env, t, sp.save, sp.dc ?? 12, sp.cond) : false;
      let dealt = 0;
      if (sp.damage) {
        const raw = rollDice(sp.damage, env.rng).total;
        // 抵抗のない特別攻撃は、ふつうの攻撃と同じく命中判定をする
        if (!sp.save) {
          const r = rollD20(def.atk, combineEdge(selfDis(e.conds), hitEdge(t.conds)), env.rng);
          dealt = r.crit || (!r.fumble && r.total >= derive(t.sheet, t.buff).def + (hasCond(t.conds, 'warded') ? 2 : 0)) ? damagePc(env, g, t, raw) : 0;
        } else {
          dealt = damagePc(env, g, t, saved ? Math.floor(raw / 2) : raw);
        }
      }
      if (sp.cond && !saved && t.hp > 0) addCond(t.conds, sp.cond);
      parts.push(`${t.sheet.name}${dealt ? `に ${dealt}` : ''}${sp.cond && !saved && t.hp > 0 ? `（${CONDITIONS[sp.cond].name}）` : sp.save && saved ? '（抵抗）' : !dealt ? '（外れ）' : ''}`);
    }
    env.log(g.id, 'combat', `${e.name}の〈${sp.name}〉 ── ${parts.join('、')}`);
    c.events.push(`${e.name}が〈${sp.name}〉を使った: ${parts.join('、')}`);
    return;
  }
  let t = chooseTarget(env, c, e);
  if (!t) return;
  const guard = c.guards[pcId(t.sheet.id)];
  const guardPc = guard ? pcOf(env, guard) : undefined;
  let guarded = '';
  if (guardPc && guardPc.hp > 0 && standing(env, c, guard!)) {
    guarded = `（${guardPc.sheet.name}が${t.sheet.name}をかばった）`;
    t = guardPc;
  }
  const d = derive(t.sheet, t.buff);
  const targetDef = d.def + (hasCond(t.conds, 'warded') ? 2 : 0);
  const r = rollD20(def.atk, combineEdge(selfDis(e.conds), hitEdge(t.conds)), env.rng);
  const hit = r.crit || (!r.fumble && r.total >= targetDef);
  let text = `${e.name}の攻撃 → ${t.sheet.name}${guarded}`;
  if (hit) {
    const dealt = damagePc(env, g, t, rollDice(def.dmg, env.rng, r.crit).total);
    text += ` ── ${r.crit ? '会心！ ' : ''}${dealt} のダメージ`;
    c.events.push(`${e.name}の攻撃が${t.sheet.name}に命中（${dealt}）${t.hp <= 0 ? '。倒れた' : ''}`);
  } else {
    text += ' ── 外れ';
    c.events.push(`${e.name}の攻撃を${t.sheet.name}がしのいだ`);
  }
  env.log(g.id, 'combat', text, { name: e.name, roll: rollInfo(`攻撃 対 防御値 ${targetDef}`, r, targetDef, hit) });
}

// ===== PC の行動 =====

function attackOnce(env: Env, g: Group, p: PcState, target: Enemy, power: boolean): void {
  const c = g.combat!;
  const d = derive(p.sheet, p.buff);
  const me = pcId(p.sheet.id);
  const mdef = MONSTERS[target.monsterId]!;
  const wasHidden = removeCond(p.conds, 'hidden');
  const usePower = power && hasSpecial(p.sheet, 'power');
  const edge = combineEdge(wasHidden && 'adv', hitEdge(target.conds));
  const r = pcCheck(env, p, d.attack.bonus - (usePower ? 2 : 0), edge);
  const crit = r.crit || (r.die >= 19 && hasSpecial(p.sheet, 'crit19'));
  const hit = crit || (!r.fumble && r.total >= mdef.def);
  let text = `${p.sheet.name}の${d.attack.name} → ${target.name}`;
  if (hit) {
    let expr = d.attack.die;
    const extras: string[] = [];
    if (r.edge === 'adv' && hasSpecial(p.sheet, 'sneak')) {
      expr += hasSpecial(p.sheet, 'crit19') ? '+3d6' : '+2d6';
      extras.push('不意打ち');
    }
    if (d.attack.ranged && hasSpecial(p.sheet, 'aimed') && !c.roundUsed.includes(`aimed:${me}`)) {
      c.roundUsed.push(`aimed:${me}`);
      expr += '+1d6';
      extras.push('ねらい撃ち');
    }
    const dmg = Math.max(1, rollDice(expr, env.rng, crit).total + d.attack.dmg + (usePower ? 5 : 0));
    const dealt = damageEnemy(env, g, target, dmg);
    text += ` ── ${crit ? '会心！ ' : ''}${dealt} のダメージ${extras.length ? `（${extras.join('・')}）` : ''}${target.hp <= 0 ? '。撃破！' : ''}`;
    c.events.push(`${p.sheet.name}の${d.attack.name}が${target.name}に命中（${dealt}）`);
  } else {
    text += ' ── 外れ';
    c.events.push(`${p.sheet.name}の${d.attack.name}は${target.name}に届かなかった`);
  }
  env.log(g.id, 'combat', text, { name: p.sheet.name, charId: p.sheet.id, roll: rollInfo(`攻撃 対 防御値 ${mdef.def}`, r, mdef.def, hit) });
}

function enemySaves(env: Env, e: Enemy, dc: number): boolean {
  return rollD20(MONSTERS[e.monsterId]!.save, 'none', env.rng).total >= dc;
}

/**
 * 呪文を使う。戦闘の外でも（味方に向けるものと、数字の効果のないものは）使える。
 * 失敗したら理由を返す。
 */
export function castSpell(env: Env, g: Group, p: PcState, spell: SpellDef, targetId: string | undefined): string | null {
  const c = g.combat;
  if (!p.sheet.spells.includes(spell.id)) return 'その呪文は覚えていません';
  if (p.mp < spell.mp) return 'MP が足りません';
  const d = derive(p.sheet, p.buff);
  const castMod = CLASSES[p.sheet.cls].casting ? p.sheet.abilities[CLASSES[p.sheet.cls].casting!] : 0;
  const log = (text: string, roll?: RollInfo) => env.log(g.id, c ? 'combat' : 'system', text, { name: p.sheet.name, charId: p.sheet.id, ...(roll ? { roll } : {}) });

  if (spell.utility || spell.target === 'none') {
    if (c) return 'この呪文は戦闘では役に立ちません（自由行動で使い道を宣言してください）';
    p.mp -= spell.mp;
    log(`${p.sheet.name}は〈${spell.name}〉を唱えた。`);
    return null;
  }

  if (spell.target === 'enemy' || spell.target === 'enemies') {
    if (!c) return 'ここには呪文を向ける敵がいません';
    const targets = spell.target === 'enemies' ? standingEnemies(c) : [enemyOf(c, targetId ?? '')].filter((e): e is Enemy => !!e && e.hp > 0 && !e.fled);
    if (targets.length === 0) return '対象を選んでください';
    p.mp -= spell.mp;
    removeCond(p.conds, 'hidden');
    const bonusDmg = castMod + (hasSpecial(p.sheet, 'spell_power') ? 2 : 0);
    const parts: string[] = [];
    let roll: RollInfo | undefined;
    for (const e of targets) {
      const mdef = MONSTERS[e.monsterId]!;
      let hit = true;
      if (spell.attack) {
        const r = pcCheck(env, p, d.spellAttack, hitEdge(e.conds));
        hit = r.crit || (!r.fumble && r.total >= mdef.def);
        roll = rollInfo(`呪文攻撃 対 防御値 ${mdef.def}`, r, mdef.def, hit);
      }
      if (!hit) {
        parts.push(`${e.name}（外れ）`);
        continue;
      }
      const saved = spell.save ? enemySaves(env, e, d.spellDc) : false;
      let dealt = 0;
      if (spell.damage) {
        let dmg = rollDice(spell.damage, env.rng).total + bonusDmg;
        if (mdef.kind === 'undead' && (spell.holy || hasSpecial(p.sheet, 'turn_undead'))) dmg *= 2;
        if (saved && spell.half) dmg = Math.floor(dmg / 2);
        dealt = damageEnemy(env, g, e, dmg);
      }
      const gotCond = !!spell.cond && !saved && e.hp > 0;
      if (gotCond) addCond(e.conds, spell.cond!);
      parts.push(`${e.name}${dealt ? `に ${dealt}` : ''}${e.hp <= 0 ? '（撃破）' : gotCond ? `（${CONDITIONS[spell.cond!].name}）` : spell.save && saved ? '（抵抗）' : ''}`);
    }
    log(`${p.sheet.name}の〈${spell.name}〉 ── ${parts.join('、')}`, roll);
    c.events.push(`${p.sheet.name}が〈${spell.name}〉を唱えた: ${parts.join('、')}`);
    return null;
  }

  // 味方に向ける呪文
  const allies = spell.target === 'allies'
    ? membersOf(env.save, g).filter((x) => !x.absent && !x.serious && (!c || !c.fled.includes(pcId(x.sheet.id))))
    : [spell.target === 'self' ? p : env.save.pcs[(targetId ?? pcId(p.sheet.id)).replace(/^pc:/, '')]].filter((x): x is PcState => !!x && x.groupId === g.id && !x.dead);
  if (allies.length === 0) return '対象を選んでください';
  p.mp -= spell.mp;
  const parts: string[] = [];
  for (const a of allies) {
    if (spell.heal) {
      const amount = rollDice(spell.heal, env.rng).total + castMod + (hasSpecial(p.sheet, 'potent_heal') ? p.sheet.level : 0);
      parts.push(`${a.sheet.name}が ${healPc(a, amount)} 回復`);
    }
    if (spell.cure) {
      const cured = spell.cure.filter((id) => removeCond(a.conds, id));
      if (cured.length) parts.push(`${a.sheet.name}の${cured.map((id) => CONDITIONS[id].name).join('・')}が消えた`);
    }
    if (spell.cond && a.hp > 0) {
      addCond(a.conds, spell.cond);
      parts.push(`${a.sheet.name}に${CONDITIONS[spell.cond].name}`);
    }
  }
  log(`${p.sheet.name}の〈${spell.name}〉 ── ${parts.join('、') || '効果なし'}`);
  c?.events.push(`${p.sheet.name}が〈${spell.name}〉を唱えた: ${parts.join('、')}`);
  return null;
}

/**
 * 品物を使う（霊薬・解毒薬など）。戦闘の外でも使える。投げる品は戦闘中だけ。
 * 失敗したら理由を返す。
 */
export function useItem(env: Env, g: Group, p: PcState, index: number, targetId: string | undefined): string | null {
  const c = g.combat;
  const stack = p.sheet.items[index];
  const def = stack ? ITEMS[stack.itemId] : undefined;
  if (!stack || !def?.use || def.kind === 'food') return 'その品は、いまは使えません';
  const use = def.use;
  const log = (text: string) => env.log(g.id, c ? 'combat' : 'system', text, { name: p.sheet.name, charId: p.sheet.id });
  if (use.damage || (use.cond && !use.heal && !use.cure)) {
    if (!c) return '投げる相手がいません';
    const e = enemyOf(c, targetId ?? '');
    if (!e || e.hp <= 0 || e.fled) return '対象を選んでください';
    let dealt = 0;
    if (use.damage) {
      let dmg = rollDice(use.damage, env.rng).total;
      if (def.id === 'holy_water' && MONSTERS[e.monsterId]!.kind === 'undead') dmg *= 2;
      dealt = damageEnemy(env, g, e, dmg);
    }
    if (use.cond && e.hp > 0) addCond(e.conds, use.cond);
    log(`${p.sheet.name}は${itemName(stack)}を${e.name}に投げつけた${dealt ? ` ── ${dealt} のダメージ` : ''}${e.hp <= 0 ? '。撃破！' : use.cond ? `（${CONDITIONS[use.cond].name}）` : ''}`);
    c.events.push(`${p.sheet.name}が${itemName(stack)}を${e.name}に投げた`);
  } else {
    const t = targetId ? env.save.pcs[targetId.replace(/^pc:/, '')] : p;
    if (!t || t.groupId !== g.id || t.dead) return '対象を選んでください';
    const parts: string[] = [];
    if (use.heal) parts.push(`HP ${healPc(t, rollDice(use.heal, env.rng).total)} 回復`);
    if (use.mp) {
      const max = derive(t.sheet, t.buff).maxMp;
      const before = t.mp;
      t.mp = Math.min(max, t.mp + rollDice(use.mp, env.rng).total);
      parts.push(`MP ${t.mp - before} 回復`);
    }
    if (use.cure) {
      const cured = use.cure.filter((id) => removeCond(t.conds, id));
      parts.push(cured.length ? `${cured.map((id) => CONDITIONS[id].name).join('・')}が消えた` : '変化なし');
    }
    log(`${p.sheet.name}は${itemName(stack)}を${t === p ? '使った' : `${t.sheet.name}に使った`} ── ${parts.join('、')}`);
    c?.events.push(`${p.sheet.name}が${itemName(stack)}を${t === p ? '使った' : `${t.sheet.name}に使った`}`);
  }
  stack.qty--;
  if (stack.qty <= 0) p.sheet.items.splice(index, 1);
  return null;
}

/** 自由行動を GM に裁いてもらうあいだ、番を止める */
export function beginFree(env: Env, g: Group, charId: string): string | null {
  const c = g.combat;
  if (!c || currentId(c) !== pcId(charId)) return 'いまはあなたの番ではありません';
  if (!c.left.main) return 'この番の主行動は使いました';
  c.left.freePending = true;
  c.left.main = false;
  return null;
}

export interface FreeRuling {
  kind: 'check' | 'impossible';
  key: SkillId | Ability;
  dc: number;
  tierName: string;
  edge: Edge;
  effect: 'damage_small' | 'damage_medium' | 'damage_large' | 'condition' | 'advantage' | 'yield' | 'none';
  cond: ConditionId | null;
  reason: string;
}

const FREE_DAMAGE = { damage_small: '1d6', damage_medium: '2d6', damage_large: '3d6' } as const;

/** GM の裁きを受けて、自由行動を解決する */
export function resolveFree(env: Env, g: Group, charId: string, text: string, ruling: FreeRuling, targetId: string | undefined): void {
  const c = g.combat;
  const p = env.save.pcs[charId];
  if (!c || !p || currentId(c) !== pcId(charId)) return;
  c.left.freePending = false;
  if (ruling.kind === 'impossible') {
    // できないことだったので、主行動は返す
    c.left.main = true;
    env.log(g.id, 'system', `GM: それはできない ── ${ruling.reason || '筋が通らない'}`, { charId });
    return;
  }
  const s = skillMod(p, ruling.key);
  const r = pcCheck(env, p, s.mod, combineEdge(s.edge, ruling.edge));
  const ok = r.crit || (!r.fumble && r.total >= ruling.dc);
  env.log(g.id, 'roll', `${p.sheet.name}: ${text}`, { name: p.sheet.name, charId, roll: rollInfo(`${s.name} ${ruling.tierName}（難易度 ${ruling.dc}）`, r, ruling.dc, ok) });
  removeCond(p.conds, 'hidden');
  if (!ok) {
    c.events.push(`${p.sheet.name}の自由行動「${text.slice(0, 40)}」は失敗した`);
    return;
  }
  const target = enemyOf(c, targetId ?? '') ?? standingEnemies(c)[0];
  let result = '';
  if (ruling.effect in FREE_DAMAGE && target) {
    const dealt = damageEnemy(env, g, target, rollDice(FREE_DAMAGE[ruling.effect as keyof typeof FREE_DAMAGE], env.rng, r.crit).total + Math.max(0, s.mod));
    result = `${target.name}に ${dealt} のダメージ${target.hp <= 0 ? '。撃破！' : ''}`;
  } else if (ruling.effect === 'condition' && target && ruling.cond) {
    addCond(target.conds, ruling.cond);
    result = `${target.name}は${CONDITIONS[ruling.cond].name}`;
  } else if (ruling.effect === 'yield') {
    if (enemyMoraleBreak(env, g, 'surrender')) {
      result = '敵は戦意を失った';
    } else if (target && hasWill(target)) {
      // まだ折れるほど追いつめていない。ひるませるにとどまる
      addCond(target.conds, 'frightened');
      result = `${target.name}はひるんだが、まだ戦意は折れていない`;
    } else {
      result = '言葉の届く相手ではない';
    }
  } else if (ruling.effect === 'advantage') {
    for (const a of standingParty(env, c)) if (a !== p) a.edge = 'adv';
    result = '仲間の次の攻撃が有利に';
  }
  if (result) env.log(g.id, 'combat', `${p.sheet.name}の機転 ── ${result}`, { charId });
  c.events.push(`${p.sheet.name}の自由行動「${text.slice(0, 40)}」が成功${result ? `: ${result}` : ''}`);
}

/** PC の行動。受けつけられなければ理由を返す。'free' は session.ts が GM に回す */
export function pcAction(env: Env, g: Group, charId: string, action: CombatAction): string | null {
  const c = g.combat;
  const p = env.save.pcs[charId];
  if (!c || !p) return '戦闘中ではありません';
  const me = pcId(charId);
  if (currentId(c) !== me) return 'いまはあなたの番ではありません';
  if (c.left.freePending) return 'GM の裁きを待っています';
  const d = derive(p.sheet, p.buff);
  const needMain = () => (c.left.main ? null : 'この番の主行動は使いました');
  const targetEnemy = (id: string): Enemy | string => {
    const e = enemyOf(c, id);
    return e && e.hp > 0 && !e.fled ? e : '対象を選んでください';
  };
  const targetAlly = (id: string): PcState | string => {
    const a = pcOf(env, id);
    return a && a.groupId === g.id && present(env, c, id) ? a : '対象を選んでください';
  };

  switch (action.a) {
    case 'end':
      c.left.main = false;
      return null;
    case 'move':
      if (!c.left.move) return 'この番の移動は使いました';
      c.left.move = false;
      p.zone = p.zone === 'front' ? 'back' : 'front';
      env.log(g.id, 'combat', `${p.sheet.name}は${p.zone === 'front' ? '前衛へ出た' : '後衛へ下がった'}。`, { charId });
      return null;
    case 'attack': {
      const err = needMain();
      if (err) return err;
      const e = targetEnemy(action.target);
      if (typeof e === 'string') return e;
      if (!d.attack.ranged) {
        if (p.zone !== 'front') return '後衛からは近接攻撃が届きません。前衛へ移動してください';
        if (!meleeReach(c, e)) return '敵の前衛が立ちはだかっていて、後衛には届きません';
      }
      c.left.main = false;
      let target: Enemy | undefined = e;
      for (let i = 0; i < c.left.attacks && target; i++) {
        attackOnce(env, g, p, target, !!action.power);
        if (target.hp <= 0) target = standingEnemies(c).find((x) => d.attack.ranged || meleeReach(c, x));
      }
      return null;
    }
    case 'spell': {
      const err = needMain();
      if (err) return err;
      const spell = SPELLS[action.spellId];
      if (!spell) return 'その呪文は覚えていません';
      const fail = castSpell(env, g, p, spell, action.target);
      if (fail) return fail;
      c.left.main = false;
      return null;
    }
    case 'guard': {
      const err = needMain();
      if (err) return err;
      if (!hasSpecial(p.sheet, 'guard')) return '〈かばう〉を持っていません';
      const a = targetAlly(action.target);
      if (typeof a === 'string') return a;
      if (a === p) return '自分はかばえません';
      c.left.main = false;
      c.guards[pcId(a.sheet.id)] = me;
      env.log(g.id, 'combat', `${p.sheet.name}は${a.sheet.name}の前に立ち、盾となった。`, { charId });
      c.events.push(`${p.sheet.name}が${a.sheet.name}をかばう構えを取った`);
      return null;
    }
    case 'defend': {
      const err = needMain();
      if (err) return err;
      c.left.main = false;
      addCond(p.conds, 'defending');
      env.log(g.id, 'combat', `${p.sheet.name}は守りを固めた。`, { charId });
      return null;
    }
    case 'help': {
      const err = needMain();
      if (err) return err;
      const a = targetAlly(action.target);
      if (typeof a === 'string') return a;
      if (a === p) return '自分は手伝えません';
      c.left.main = false;
      a.edge = 'adv';
      env.log(g.id, 'combat', `${p.sheet.name}は${a.sheet.name}を援護した（次の判定が有利）。`, { charId });
      return null;
    }
    case 'hide': {
      const err = needMain();
      if (err) return err;
      c.left.main = false;
      const s = d.skills.stealth;
      const r = pcCheck(env, p, s.bonus, combineEdge(s.adv && 'adv', s.dis && 'dis'));
      const ok = r.crit || (!r.fumble && r.total >= 12);
      if (ok) addCond(p.conds, 'hidden');
      env.log(g.id, 'roll', `${p.sheet.name}は身を隠そうとした`, { name: p.sheet.name, charId, roll: rollInfo('〈隠密〉 標準（難易度 12）', r, 12, ok) });
      return null;
    }
    case 'grapple':
    case 'shove': {
      const err = needMain();
      if (err) return err;
      const e = targetEnemy(action.target);
      if (typeof e === 'string') return e;
      if (p.zone !== 'front' || !meleeReach(c, e)) return '相手に手が届きません';
      c.left.main = false;
      const s = d.skills.athletics;
      const r = pcCheck(env, p, s.bonus, combineEdge(s.adv && 'adv', s.dis && 'dis'));
      const foe = rollD20(MONSTERS[e.monsterId]!.save + 2, 'none', env.rng);
      const ok = !r.fumble && (r.crit || r.total >= foe.total);
      const cond: ConditionId = action.a === 'grapple' ? 'restrained' : 'prone';
      if (ok) addCond(e.conds, cond);
      env.log(g.id, 'roll', `${p.sheet.name}は${e.name}${action.a === 'grapple' ? 'に組みついた' : 'を突き倒そうとした'}`, { name: p.sheet.name, charId, roll: rollInfo(`〈運動〉の対抗判定（相手 ${foe.total}）`, r, foe.total, ok) });
      c.events.push(`${p.sheet.name}が${e.name}${ok ? `を${CONDITIONS[cond].name}にした` : 'を押さえこもうとして失敗した'}`);
      return null;
    }
    case 'item': {
      const stack = p.sheet.items[action.index];
      const def = stack ? ITEMS[stack.itemId] : undefined;
      const selfUse = !!def?.use && !def.use.damage && !(def.use.cond && !def.use.heal && !def.use.cure) && (!action.target || action.target === me);
      // 自分で薬を飲むのは小行動。人に使う・投げるのは主行動
      if (selfUse && c.left.minor) {
        const fail = useItem(env, g, p, action.index, undefined);
        if (fail) return fail;
        c.left.minor = false;
        return null;
      }
      const err = needMain();
      if (err) return selfUse ? 'この番の小行動も主行動も使いました' : err;
      const fail = useItem(env, g, p, action.index, action.target);
      if (fail) return fail;
      c.left.main = false;
      return null;
    }
    case 'flee': {
      const err = needMain();
      if (err) return err;
      c.left.main = false;
      let ok = true;
      if (p.zone === 'front' && standingEnemies(c).length > 0) {
        const key: SkillId = d.skills.acrobatics.bonus >= d.skills.athletics.bonus ? 'acrobatics' : 'athletics';
        const s = d.skills[key];
        const r = pcCheck(env, p, s.bonus, combineEdge(s.adv && 'adv', s.dis && 'dis'));
        ok = r.crit || (!r.fumble && r.total >= 12);
        env.log(g.id, 'roll', `${p.sheet.name}は戦いから離れようとした`, { name: p.sheet.name, charId, roll: rollInfo(`〈${SKILLS[key].name}〉 標準（難易度 12）`, r, 12, ok) });
      }
      if (ok) {
        c.fled.push(me);
        env.log(g.id, 'combat', `${p.sheet.name}は戦いの場を離れた。`, { charId });
        c.events.push(`${p.sheet.name}が戦いから逃れた`);
      }
      return null;
    }
    case 'free':
      return '自由行動は GM が裁きます';
  }
}

/** おともの番。決まった動きをサーバが取らせる */
function companionTurn(env: Env, g: Group, p: PcState): void {
  const c = g.combat!;
  const me = p.sheet.id;
  const d = derive(p.sheet, p.buff);
  const allies = c.order.filter((id) => isPc(id) && present(env, c, id)).map((id) => pcOf(env, id)!);
  // ひとこと。戦いの始まりに 1 度と、薬師が癒すときだけ（サイコロは使わず、ラウンドと名前で文をえらぶ）
  const kind = COMPANION_KINDS[p.companion!];
  const bark = (lines: readonly string[]) => {
    const line = lines[(c.round + p.sheet.name.length + c.enemies.length) % Math.max(1, lines.length)];
    if (line) env.log(g.id, 'say', line, { name: p.sheet.name, charId: me });
  };
  if (c.round === 1) bark(kind.battle);
  if (p.companion === 'healer' && p.mp >= 1) {
    const hurt = allies.filter((a) => a.hp < derive(a.sheet, a.buff).maxHp * 0.6).sort((a, b) => a.hp - b.hp)[0];
    if (hurt && c.round > 1) bark(kind.heal);
    if (hurt && !castSpell(env, g, p, SPELLS.heal!, pcId(hurt.sheet.id))) return;
  }
  const foes = standingEnemies(c);
  if (foes.length === 0) return;
  const weakest = (xs: Enemy[]) => xs.reduce((a, b) => (b.hp < a.hp ? b : a));
  if (p.companion === 'lantern' && p.mp >= 1 && !castSpell(env, g, p, SPELLS.magic_missile!, weakest(foes).id)) return;
  // 薬師は後衛から動かない。癒しのぶんの MP を残して聖なる光を放ち、それも尽きたら守りを固める
  if (p.companion === 'healer') {
    if (p.mp >= 3 && !castSpell(env, g, p, SPELLS.holy_light!, weakest(foes).id)) return;
    pcAction(env, g, me, { a: 'defend' });
    return;
  }
  if (!d.attack.ranged && p.zone !== 'front') p.zone = 'front';
  const reach = d.attack.ranged ? foes : foes.filter((e) => meleeReach(c, e));
  if (reach.length === 0) return;
  pcAction(env, g, me, { a: 'attack', target: weakest(reach).id });
}

/** 時間切れの PC は守りを固める */
export function timeoutAction(env: Env, g: Group, charId: string): void {
  const c = g.combat;
  if (!c || currentId(c) !== pcId(charId) || c.left.freePending) return;
  if (c.left.main) pcAction(env, g, charId, { a: 'defend' });
}

/** 心を持たない敵（不死・人造）は、逃げも降参もしない */
const hasWill = (e: Enemy) => !['undead', 'construct'].includes(MONSTERS[e.monsterId]!.kind);

/** 敵の戦意が折れうるか。立っている敵の HP の合計が、はじめの半分以下（山場は 3 分の 1 以下）まで減っていること */
export function moraleShaken(c: Combat): boolean {
  const left = standingEnemies(c).reduce((n, e) => n + e.hp, 0);
  return left > 0 && left <= c.totalEnemyHp / (c.boss ? 3 : 2);
}

/** 敵が逃げる・降参する（GM の申し出、または一行の説得）。追いつめられた、心のある敵だけが折れる */
export function enemyMoraleBreak(env: Env, g: Group, how: 'flee' | 'surrender'): boolean {
  const c = g.combat;
  if (!c || !moraleShaken(c)) return false;
  const who = standingEnemies(c).filter(hasWill);
  if (who.length === 0) return false;
  for (const e of who) {
    e.fled = true;
    if (how === 'surrender') e.yielded = true;
  }
  const names = [...new Set(who.map((e) => e.name.replace(/ [A-H]$/, '')))].join('、');
  env.log(g.id, 'combat', how === 'flee' ? `${names}は背を向けて逃げ出した。` : `${names}は武器を捨て、降参した。`);
  c.events.push(how === 'flee' ? `${names}は逃げ出した` : `${names}は降参した`);
  return true;
}

export interface CombatSpoils {
  outcome: Outcome;
  /** GM に渡す、戦闘の結果の説明 */
  event: string;
}

/** 戦闘を片づける: 起こす・戦利品・戦闘だけの状態を外す */
export function finishCombat(env: Env, g: Group, result: Outcome): CombatSpoils {
  const c = g.combat!;
  const party = c.order.filter(isPc).map((id) => pcOf(env, id)!).filter((p) => !!p);
  const names = [...new Set(c.enemies.map((e) => e.name.replace(/ [A-H]$/, '')))].join('、');
  g.combat = null;
  for (const p of party) {
    p.conds = p.conds.filter((x) => lastingCond(x.id));
    p.zone = homeZone(p);
    p.edge = null;
    if (p.hp <= 0 && !p.dead) {
      // 戦いが終われば、倒れた者は HP 1 で起き上がる（重傷の者は動けないまま）
      p.hp = 1;
      p.death = { s: 0, f: 0 };
      removeCond(p.conds, 'unconscious');
    }
  }
  let event: string;
  if (result === 'victory') {
    const spoils: string[] = [];
    const alive = party.filter((p) => !p.dead && !p.companion);
    const gold = Math.round(c.enemies.reduce((n, e) => n + MONSTERS[e.monsterId]!.power, 0) * 4);
    if (gold > 0 && alive.length) {
      const each = Math.max(1, Math.floor(gold / alive.length));
      for (const p of alive) p.sheet.gold += each;
      spoils.push(`金貨 ${each} 枚ずつ`);
    }
    for (const e of c.enemies) {
      const drop = MONSTERS[e.monsterId]!.drop;
      if (!drop || e.fled || env.rng() >= 0.6 || alive.length === 0) continue;
      // くじで当たった者から順に、持てる者が拾う（同じ品は 1 束まで）。だれも持てなければ置いていく
      const at = Math.floor(env.rng() * alive.length);
      const taker = [...alive.slice(at), ...alive.slice(0, at)].find((p) => addItem(p.sheet.items, drop, 1));
      if (!taker) continue;
      spoils.push(`${taker.sheet.name}が${ITEMS[drop]!.name}を手に入れた`);
    }
    env.log(g.id, 'reward', `勝利 ── ${spoils.join('、') || '戦利品はなかった'}`);
    const short = (xs: Enemy[]) => [...new Set(xs.map((e) => e.name.replace(/ [A-H]$/, '')))].join('、');
    const yielded = c.enemies.filter((e) => e.yielded);
    const escaped = c.enemies.filter((e) => e.fled && !e.yielded);
    const downed = c.enemies.filter((e) => e.hp <= 0 && MONSTERS[e.monsterId]!.kind === 'humanoid');
    event = `一行は${names}との戦いに勝った。${yielded.length ? `${short(yielded)}は降参し、武器を捨てて一行の手の内にある。縛るか、見逃すか、話を聞くかは一行が決める（勝手に殺さない）。` : ''}${escaped.length ? `${short(escaped)}は逃げ去った。` : ''}${downed.length ? `打ち倒された${short(downed)}は気を失っているだけで、息がある。どう扱うかは一行が決める。` : ''}${party.filter((p) => p.dead).map((p) => `${p.sheet.name}は命を落とした。`).join('')}${party.filter((p) => p.serious).map((p) => `${p.sheet.name}は重傷。`).join('')}`;
  } else if (result === 'fled') {
    env.log(g.id, 'combat', '一行は戦いから逃れた。');
    event = `一行は${names}との戦いから逃げ出した。敵はまだそこにいる。`;
  } else {
    env.log(g.id, 'combat', '一行は力尽きた……。');
    event = `一行は${names}に敗れ、全員が倒れた。${env.save.danger === 3 ? '生き残った者がいれば、囚われるか、見逃される。' : '命は取られない。囚われる、身ぐるみ剥がされる、誰かに助けられるなどして物語は続く。'}`;
  }
  return { outcome: result, event };
}

/** 戦闘の外で、決まった大きさのダメージ（罠など）を与える */
export function trapDamage(env: Env, g: Group, pc: PcState, size: 'small' | 'medium' | 'large'): number {
  const expr = { small: '1d6', medium: '2d6', large: '3d6' }[size];
  // 戦闘の外では倒れない（HP 1 で踏みとどまる）。気絶したまま物語が止まるのを避ける
  const raw = rollDice(expr, env.rng).total + Math.floor(pc.sheet.level / 2);
  return damagePc(env, g, pc, Math.min(raw, Math.max(0, pc.hp - 1)));
}
