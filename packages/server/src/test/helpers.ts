// テスト用の小道具: 決まった乱数、偽の GM、冒険者の下書き。
import { newSheet, type CharacterDraft, type ClassId, type Rng, type Sheet } from '@trpg-kagaribi/shared';
import type { Gm } from '../gm/gm.ts';

export function seeded(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** いつも同じ出目になる乱数（d20 なら die） */
export const fixed = (die: number, sides = 20): Rng => () => (die - 0.5) / sides;

export function draft(cls: ClassId, name = '試しの者'): CharacterDraft {
  const skills = { fighter: ['survival', 'medicine'], rogue: ['perception', 'acrobatics'], ranger: ['stealth', 'athletics'], cleric: ['lore', 'persuasion'], mage: ['investigation', 'perception'], bard: ['insight', 'perception'] } as const;
  return { name, origin: 'elf', cls, abilities: { str: 2, dex: 2, con: 1, int: 0, wis: 1, cha: 0 }, skills: [...skills[cls]], portrait: 0 };
}

export function sheetOf(cls: ClassId, id: string, ownerId = `owner-${id}`, name = id): Sheet {
  return newSheet(id, ownerId, `${ownerId}さん`, draft(cls, name));
}

export function fakeGm(over: Partial<Gm> = {}): Gm {
  return {
    judge: async (_ctx, decls) => ({ rulings: decls.map((d) => ({ pc: d.pc, kind: 'check' as const, skill: 'perception', tier: 2, edge: 'none' as const, help_pc: -1, reason: '目を凝らす' })) }),
    narrate: async (_ctx, input) => ({ narration: input.mode === 'opening' ? '幕が上がる。' : '物語は進む。', ops: [] }),
    judgeFree: async () => ({ kind: 'check' as const, skill: 'athletics', tier: 2, edge: 'none' as const, effect: 'damage_small' as const, condition: '', reason: '' }),
    narrateRound: async () => ({ narration: '剣戟が響く。', morale: 'fight' as const }),
    summarize: async () => 'これまでのあらすじ。',
    epilogue: async () => '一行は事を収め、宿へ戻った。',
    available: async () => true,
    pending: () => 0,
    ...over,
  };
}

/** たまっている Promise をすべて流す */
export const flush = async (n = 8) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};
