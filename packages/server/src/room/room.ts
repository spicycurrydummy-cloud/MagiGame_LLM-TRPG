// 卓（部屋）。ロビーで支度をととのえ、冒険が始まったら Session に進行を任せる。
// 卓は消えても、セーブはサーバに残る。
import {
  COMPANION_KINDS, DEFAULT_MAX_PLAYERS, HARD_MAX_PLAYERS, LENGTHS, MAX_COMPANIONS, dangerOf,
  type ClientMessage, type CompanionKind, type Danger, type Length, type LobbyView, type MemberView, type RoomListing, type RoomView, type ScenarioCard,
  type ServerMessage, type Sheet,
} from '@trpg-kagaribi/shared';
import type { Db } from '../db.ts';
import { Session, createSave } from '../game/session.ts';
import type { SaveState, Scenario } from '../game/state.ts';
import type { Gm } from '../gm/gm.ts';
import { library } from '../scenario/library.ts';

/** 接続が切れた人を、留守番にするまで・席から外すまで待つ時間 */
export const DISCONNECT_GRACE_MS = 45_000;
const EMPTY_CLOSE_MS = 60_000;

export interface Socket {
  send(msg: ServerMessage): void;
  close(): void;
}

interface Member {
  playerId: string;
  name: string;
  sockets: Set<Socket>;
  charId: string | null;
  consent: boolean;
  leaveTimer: ReturnType<typeof setTimeout> | null;
}

export interface RoomDeps {
  db: Db;
  gm: Gm;
  generate: (opts: { length: Length; hint: string; avgLevel: number; onStep: (s: string) => void }) => Promise<Scenario>;
  /** ほかの卓が開いているセーブなら、その卓の合言葉 */
  saveOpenElsewhere: (saveId: string, room: Room) => string | null;
  onEmpty: (room: Room) => void;
  graceMs?: number;
  sessionDelays?: { declareMs: number; rollMs: number; turnMs: number; enemyMs: number };
}

export class Room {
  readonly members: Member[] = [];
  hostId = '';
  session: Session | null = null;

  private mode: 'new' | 'continue' = 'new';
  private scenarioId: string | null = null;
  private readonly generated: Scenario[] = [];
  generating = false;
  private genStep = '';
  private genError: string | null = null;
  private danger: Danger = 1;
  private maxPlayers = DEFAULT_MAX_PLAYERS;
  private companions: CompanionKind[] = [];
  /** 宿の「立っている卓」の一覧に載せる */
  listed = false;
  private saveId: string | null = null;
  private llm = false;
  private emptyTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private readonly graceMs: number;

  constructor(
    readonly code: string,
    private readonly deps: RoomDeps,
  ) {
    this.graceMs = deps.graceMs ?? DISCONNECT_GRACE_MS;
    this.refreshLlm();
    this.armEmpty();
  }

  get openSaveId(): string | null {
    return this.session?.save.id ?? null;
  }
  get hasConnections(): boolean {
    return this.members.some((m) => m.sockets.size > 0);
  }

  private refreshLlm(): void {
    void this.deps.gm.available().then((ok) => {
      if (this.closed || ok === this.llm) return;
      this.llm = ok;
      this.broadcast();
    });
  }

  private scenario(): Scenario | null {
    return [...library.scenarios, ...this.generated].find((s) => s.card.id === this.scenarioId) ?? null;
  }

  // ===== 接続 =====

  /** WebSocket をつなぐ。入れなければ理由を返す */
  attach(playerId: string, name: string, socket: Socket): string | null {
    if (this.closed) return 'この卓はもうありません';
    let m = this.members.find((x) => x.playerId === playerId);
    if (!m) {
      if (this.members.length >= this.maxPlayers) return `この卓は満席です（${this.maxPlayers} 人まで）`;
      m = { playerId, name, sockets: new Set(), charId: null, consent: false, leaveTimer: null };
      this.members.push(m);
      if (!this.hostId) this.hostId = playerId;
    }
    m.name = name;
    m.sockets.add(socket);
    if (m.leaveTimer) clearTimeout(m.leaveTimer);
    m.leaveTimer = null;
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    this.emptyTimer = null;
    if (!this.members.find((x) => x.playerId === this.hostId)?.sockets.size) this.hostId = playerId;
    if (this.session) {
      const pc = this.session.pcOfOwner(playerId);
      if (pc) m.charId = pc.sheet.id;
      this.session.setPresent(playerId, true);
    } else if (this.saveId) {
      this.assignSavedPcs();
    }
    this.refreshLlm();
    this.broadcast();
    return null;
  }

  detach(playerId: string, socket: Socket): void {
    const m = this.members.find((x) => x.playerId === playerId);
    if (!m || !m.sockets.delete(socket) || m.sockets.size > 0) return;
    if (m.leaveTimer) clearTimeout(m.leaveTimer);
    m.leaveTimer = setTimeout(() => {
      m.leaveTimer = null;
      // 冒険中は席を残し、PC を留守番にする。ロビーでは席を空ける
      if (this.session) this.session.setPresent(playerId, false);
      else this.removeMember(playerId);
      this.broadcast();
    }, this.graceMs);
    if (this.hostId === playerId) this.moveHost();
    if (!this.hasConnections) this.armEmpty();
    this.broadcast();
  }

  private armEmpty(): void {
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    this.emptyTimer = setTimeout(() => this.close('だれもいなくなりました'), EMPTY_CLOSE_MS);
  }

  private moveHost(): void {
    const next = this.members.find((m) => m.sockets.size > 0) ?? this.members[0];
    this.hostId = next?.playerId ?? '';
  }

  private removeMember(playerId: string): void {
    const i = this.members.findIndex((m) => m.playerId === playerId);
    if (i < 0) return;
    const [m] = this.members.splice(i, 1);
    if (m!.leaveTimer) clearTimeout(m!.leaveTimer);
    for (const s of m!.sockets) s.close();
    if (this.hostId === playerId) this.moveHost();
  }

  /** 管理画面むけの、卓のあらまし */
  summary(): { code: string; phase: 'lobby' | 'play'; title: string; members: Array<{ playerId: string; name: string; connected: boolean }> } {
    return {
      code: this.code,
      phase: this.session ? 'play' : 'lobby',
      title: this.session?.save.title ?? '',
      members: this.members.map((m) => ({ playerId: m.playerId, name: m.name, connected: m.sockets.size > 0 })),
    };
  }

  /** 宿の一覧むけの、卓のあらまし（載せていない卓・閉じた卓は null） */
  listing(): RoomListing | null {
    if (!this.listed || this.closed || this.members.length === 0) return null;
    return {
      code: this.code,
      hostName: this.members.find((m) => m.playerId === this.hostId)?.name ?? '',
      phase: this.session ? 'play' : 'lobby',
      title: this.session?.save.title ?? this.scenario()?.card.title ?? '',
      members: this.members.length,
      maxPlayers: this.maxPlayers,
    };
  }

  /** 宿主がこの人を卓から外す（冒険中なら、PC は留守番になる） */
  kick(playerId: string, reason: string): void {
    const m = this.members.find((x) => x.playerId === playerId);
    if (!m || this.closed) return;
    if (this.session) this.session.setPresent(playerId, false);
    for (const s of m.sockets) s.send({ t: 'closed', reason });
    this.removeMember(playerId);
    if (this.members.length === 0) return this.close('だれもいなくなりました');
    this.broadcast();
  }

  close(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.session?.stop();
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    for (const m of this.members) {
      if (m.leaveTimer) clearTimeout(m.leaveTimer);
      for (const s of m.sockets) {
        s.send({ t: 'closed', reason });
        s.close();
      }
    }
    this.deps.onEmpty(this);
  }

  // ===== 受信 =====

  handle(playerId: string, msg: ClientMessage): void {
    const m = this.members.find((x) => x.playerId === playerId);
    if (!m || this.closed || !msg || typeof msg !== 'object') return;
    const fail = (message: string | null | undefined) => {
      if (message) for (const s of m.sockets) s.send({ t: 'error', message });
    };
    const isHost = playerId === this.hostId;

    if (msg.t === 'leave') {
      if (this.session) this.session.setPresent(playerId, false);
      for (const s of m.sockets) s.send({ t: 'closed', reason: '卓を離れました' });
      this.removeMember(playerId);
      if (this.members.length === 0) return this.close('だれもいなくなりました');
      return this.broadcast();
    }

    if (this.session) {
      if (msg.t === 'end_session') {
        if (!isHost) return fail('卓主だけが切り上げられます');
        return void this.endSession();
      }
      if (msg.t === 'to_lobby') {
        if (!isHost) return fail('卓主だけがロビーへ戻せます');
        if (!this.session.save.ended) return fail('冒険がまだ終わっていません');
        if (this.session.save.ended.writing) return fail('GM が顛末を綴っています。少し待ってください');
        // 冒険者はもう宿へ帰っている（報酬も受けとっている）。卓と顔ぶれはそのままに、次の冒険をえらべる
        this.session.stop();
        this.session = null;
        this.mode = 'new';
        this.saveId = null;
        this.scenarioId = null;
        for (const x of this.members) {
          x.charId = null;
          x.consent = false;
        }
        return this.broadcast();
      }
      if (msg.t === 'pick_pc') return fail(this.joinMidway(m, msg.charId));
      return fail(this.session.handle(playerId, msg));
    }

    switch (msg.t) {
      case 'pick_pc':
        fail(this.pickPc(m, msg.charId));
        break;
      case 'consent':
        m.consent = msg.ok === true;
        break;
      case 'set_mode':
        if (!isHost) return;
        this.mode = msg.mode === 'continue' ? 'continue' : 'new';
        this.saveId = null;
        for (const x of this.members) x.charId = null;
        break;
      case 'set_scenario':
        if (!isHost) return;
        {
          const s = [...library.scenarios, ...this.generated].find((x) => x.card.id === msg.scenarioId);
          if (!s) return fail('その筋書きはありません');
          this.scenarioId = s.card.id;
          this.danger = s.card.danger;
          for (const x of this.members) x.consent = false;
        }
        break;
      case 'generate':
        if (!isHost) return;
        fail(this.generate(msg.length, msg.hint));
        break;
      case 'set_options':
        if (!isHost) return;
        if (msg.danger !== undefined && [1, 2, 3].includes(msg.danger)) {
          this.danger = msg.danger;
          for (const x of this.members) x.consent = false;
        }
        if (msg.maxPlayers !== undefined) this.maxPlayers = Math.min(HARD_MAX_PLAYERS, Math.max(this.members.length, 1, Math.round(Number(msg.maxPlayers)) || DEFAULT_MAX_PLAYERS));
        if (typeof msg.listed === 'boolean') this.listed = msg.listed;
        if (Array.isArray(msg.companions)) this.companions = [...new Set(msg.companions.filter((k) => k in COMPANION_KINDS))].slice(0, MAX_COMPANIONS);
        break;
      case 'load_save':
        if (!isHost) return;
        fail(this.loadSave(msg.saveId));
        break;
      case 'start':
        if (!isHost) return;
        return void this.start(msg.allowAbsent === true).then(fail, () => fail('冒険を始められませんでした'));
      default:
        return;
    }
    this.broadcast();
  }

  private pickPc(m: Member, charId: string | null): string | null {
    if (charId === null) {
      m.charId = null;
      return null;
    }
    const sheet = this.deps.db.character(String(charId));
    if (!sheet || sheet.ownerId !== m.playerId) return 'その冒険者は連れていけません';
    if (this.mode === 'continue' && this.saveId && sheet.saveId === this.saveId) {
      m.charId = sheet.id;
      return null;
    }
    if (sheet.status === 'dead') return 'その冒険者は墓地に眠っています';
    if (sheet.status !== 'home') return 'その冒険者は、別の冒険に出ていて留守です';
    m.charId = sheet.id;
    return null;
  }

  /** 冒険のとちゅうから、新しい PC で加わる */
  private joinMidway(m: Member, charId: string | null): string | null {
    if (!this.session || charId === null) return null;
    if (this.session.pcOfOwner(m.playerId)) return 'すでにこの冒険に参加しています';
    const sheet = this.deps.db.character(String(charId));
    if (!sheet || sheet.ownerId !== m.playerId || sheet.status !== 'home') return 'その冒険者は連れていけません';
    const err = this.session.addPc(sheet);
    if (!err) m.charId = sheet.id;
    return err;
  }

  private generate(length: Length, rawHint: unknown): string | null {
    if (this.generating) return 'いま書いているところです';
    if (!(length in LENGTHS)) return '長さを選んでください';
    if (!this.llm) return 'GM が留守のため、筋書きを書けません。用意された筋書きから選んでください';
    const hint = typeof rawHint === 'string' ? rawHint.slice(0, 200) : '';
    const sheets = this.members.map((m) => (m.charId ? this.deps.db.character(m.charId) : null)).filter((s): s is Sheet => !!s);
    const avgLevel = sheets.length ? sheets.reduce((n, s) => n + s.level, 0) / sheets.length : 1;
    this.generating = true;
    this.genError = null;
    this.genStep = '筆を取っている';
    this.deps
      .generate({ length, hint, avgLevel, onStep: (s) => { this.genStep = s; this.broadcast(); } })
      .then(
        (scenario) => {
          this.generated.unshift(scenario);
          this.generated.splice(4);
          this.scenarioId = scenario.card.id;
          this.danger = scenario.card.danger;
        },
        () => {
          this.genError = '筋書きを書きあげられませんでした。もう一度試すか、用意された筋書きから選んでください。';
        },
      )
      .finally(() => {
        this.generating = false;
        this.genStep = '';
        this.broadcast();
      });
    return null;
  }

  private loadSave(saveId: string | null): string | null {
    if (saveId === null) {
      this.saveId = null;
      return null;
    }
    const save = this.deps.db.save(String(saveId));
    if (!save || save.status !== 'active') return 'そのセーブは続きから遊べません';
    {
      const other = this.deps.saveOpenElsewhere(save.id, this);
      if (other) return `そのセーブは、いま別の卓（合言葉 ${other}）で開かれています。そちらに加わってください`;
    }
    const owners = new Set(Object.values(save.pcs).map((p) => p.sheet.ownerId));
    if (!this.members.some((m) => owners.has(m.playerId))) return 'このセーブに参加している者が、卓にいません';
    this.mode = 'continue';
    this.saveId = save.id;
    this.assignSavedPcs();
    return null;
  }

  /** 続きから遊ぶときは、セーブに入っている PC を自動でえらぶ */
  private assignSavedPcs(): void {
    const save = this.saveId ? this.deps.db.save(this.saveId) : null;
    if (!save) return;
    for (const m of this.members) {
      const mine = Object.values(save.pcs).find((p) => p.sheet.ownerId === m.playerId && !p.companion && !p.dead);
      if (mine) m.charId = mine.sheet.id;
      else if (m.charId && save.pcs[m.charId]) m.charId = null;
    }
  }

  private requiredOwners(): NonNullable<LobbyView['save']>['required'] {
    const save = this.saveId ? this.deps.db.save(this.saveId) : null;
    if (!save) return [];
    return Object.values(save.pcs)
      .filter((p) => !p.companion && !p.dead)
      .map((p) => ({
        charId: p.sheet.id, charName: p.sheet.name, ownerId: p.sheet.ownerId, ownerName: p.sheet.ownerName,
        present: this.members.some((m) => m.playerId === p.sheet.ownerId && m.sockets.size > 0),
      }));
  }

  private newSession(save: SaveState): Session {
    return new Session(save, this.deps.db.logs(save.id), { db: this.deps.db, gm: this.deps.gm, onChange: () => this.broadcast(), delays: this.deps.sessionDelays });
  }

  /** 冒険を始める。始められなければ理由を返す */
  private async start(allowAbsent: boolean): Promise<string | null> {
    if (this.session) return null;
    if (this.generating) return '筋書きを書きあげるまで待ってください';
    if (!(await this.deps.gm.available())) {
      this.llm = false;
      this.broadcast();
      return 'GM が留守です（ローカル LLM に届きません）。戻るまで冒険は始められません';
    }
    this.llm = true;
    const present = this.members.filter((m) => m.sockets.size > 0);

    if (this.mode === 'continue') {
      const save = this.saveId ? this.deps.db.save(this.saveId) : null;
      if (!save || save.status !== 'active') return '続きから遊ぶセーブを選んでください';
      {
      const other = this.deps.saveOpenElsewhere(save.id, this);
      if (other) return `そのセーブは、いま別の卓（合言葉 ${other}）で開かれています。そちらに加わってください`;
    }
      const required = this.requiredOwners();
      const missing = required.filter((r) => !r.present);
      if (missing.length && !allowAbsent) return `まだ揃っていません: ${missing.map((r) => `${r.charName}（${r.ownerName}）`).join('、')}`;
      if (missing.length === required.length) return 'このセーブに参加している者が、卓にいません';
      const session = this.newSession(save);
      this.session = session;
      for (const r of required) {
        const pc = save.pcs[r.charId];
        if (pc) pc.absent = !r.present;
      }
      session.resume();
      // セーブにいない人が PC をえらんでいれば、ここで加わる
      for (const m of present) {
        if (!m.charId || save.pcs[m.charId] || session.pcOfOwner(m.playerId)) continue;
        const sheet = this.deps.db.character(m.charId);
        if (sheet && sheet.status === 'home') session.addPc(sheet);
      }
      this.broadcast();
      return null;
    }

    const scenario = this.scenario();
    if (!scenario) return '筋書きを選んでください';
    const without = present.filter((m) => !m.charId);
    if (without.length) return `冒険者を選んでいない者がいます: ${without.map((m) => m.name).join('、')}`;
    const sheets: Sheet[] = [];
    for (const m of present) {
      const sheet = this.deps.db.character(m.charId!);
      if (!sheet || sheet.ownerId !== m.playerId || sheet.status !== 'home') return `${m.name}の冒険者は連れていけません（留守か、墓地にいます）`;
      sheets.push(sheet);
    }
    if (sheets.length === 0) return '冒険者がいません';
    if (this.danger === 3) {
      const no = present.filter((m) => !m.consent);
      if (no.length) return `${dangerOf(3).name}への同意が揃っていません: ${no.map((m) => m.name).join('、')}`;
    }
    const companions = sheets.length <= 2 ? this.companions : [];
    const save = createSave(scenario, this.danger, sheets, companions);
    for (const p of Object.values(save.pcs)) if (!p.companion) this.deps.db.saveCharacter(JSON.parse(JSON.stringify(p.sheet)) as Sheet);
    this.deps.db.putSave(save);
    this.session = this.newSession(save);
    this.session.begin();
    this.broadcast();
    return null;
  }

  /** 今日はここまで: あらすじをまとめてから卓をたたむ */
  private async endSession(): Promise<void> {
    const session = this.session;
    if (!session) return;
    for (const m of this.members) for (const s of m.sockets) s.send({ t: 'error', message: '記録係が、今日のあらすじをまとめています…' });
    const wait = Promise.all(session.save.groups.map((g) => session.summarize(g)));
    await Promise.race([wait, new Promise((r) => setTimeout(r, 45_000))]);
    this.close('今日はここまで。続きは「続きから」で遊べます。');
  }

  // ===== 送信 =====

  private lobbyView(m: Member): LobbyView {
    const db = this.deps.db;
    const ids = this.members.map((x) => x.playerId);
    const scenarios: ScenarioCard[] = [...this.generated, ...library.scenarios].map((s) => s.card);
    const required = this.requiredOwners();
    const save = this.saveId ? db.save(this.saveId) : null;
    const myChars = db.charactersOf(m.playerId).filter((c) => c.status === 'home' || (this.saveId !== null && c.saveId === this.saveId && c.status === 'away'));
    return {
      mode: this.mode,
      scenarios,
      scenario: this.scenario()?.card ?? null,
      generating: this.generating,
      genStep: this.genStep,
      genError: this.genError,
      danger: this.danger,
      maxPlayers: this.maxPlayers,
      listed: this.listed,
      companions: this.companions,
      saves: db.savesOf(ids, m.playerId).filter((s) => s.status === 'active'),
      save: save
        ? {
            id: save.id, title: save.title,
            summary: save.groups[0]?.summary || save.scenario.card.blurb,
            required, allPresent: required.every((r) => r.present),
          }
        : null,
      myChars,
    };
  }

  view(m: Member): RoomView {
    const db = this.deps.db;
    const members: MemberView[] = this.members.map((x) => {
      const pc = this.session?.pcOfOwner(x.playerId)?.sheet ?? (x.charId ? db.character(x.charId) : null);
      return {
        playerId: x.playerId, name: x.name, connected: x.sockets.size > 0,
        char: pc ? { id: pc.id, name: pc.name, cls: pc.cls, origin: pc.origin, level: pc.level, portrait: pc.portrait } : null,
        consent: x.consent,
      };
    });
    return {
      code: this.code,
      you: { playerId: m.playerId, name: m.name },
      hostId: this.hostId,
      llm: this.llm,
      members,
      phase: this.session ? 'play' : 'lobby',
      lobby: this.session ? null : this.lobbyView(m),
      play: this.session ? this.session.view(m.playerId) : null,
    };
  }

  broadcast(): void {
    if (this.closed) return;
    for (const m of this.members) {
      if (m.sockets.size === 0) continue;
      const msg: ServerMessage = { t: 'room', room: this.view(m) };
      for (const s of m.sockets) s.send(msg);
    }
  }
}
