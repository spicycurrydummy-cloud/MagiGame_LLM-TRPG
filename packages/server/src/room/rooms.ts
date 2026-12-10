import { Room, type RoomDeps } from './room.ts';

// 読み違えやすい文字（0/O、1/I/L）を除いた部屋コードの文字
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 4;

export function createRooms(deps: Omit<RoomDeps, 'onEmpty' | 'saveOpenElsewhere'>) {
  const rooms = new Map<string, Room>();

  function newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      if (!rooms.has(code)) return code;
    }
  }

  return {
    create(): Room {
      const code = newCode();
      const room = new Room(code, {
        ...deps,
        onEmpty: (r) => rooms.delete(r.code),
        saveOpenElsewhere: (saveId, self) => [...rooms.values()].find((r) => r !== self && r.openSaveId === saveId)?.code ?? null,
      });
      rooms.set(code, room);
      return room;
    },
    get: (code: string) => rooms.get(code.trim().toUpperCase()),
    list: () => [...rooms.values()],
    get size() {
      return rooms.size;
    },
    /** このセーブを開いている卓 */
    bySave: (saveId: string) => [...rooms.values()].find((r) => r.openSaveId === saveId),
    /** 止まって困る状態があるか: つながっている人がいる・GM が仕事中・筋書きを書いている */
    active: () => [...rooms.values()].some((r) => r.hasConnections || r.generating || !!r.session?.inProgress),
    closeAll(reason: string) {
      for (const r of [...rooms.values()]) r.close(reason);
    },
  };
}

export type Rooms = ReturnType<typeof createRooms>;
