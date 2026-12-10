// シナリオの棚。content/scenarios/<フォルダ>/scenario.json を読む（書きかたは docs/content.md）。
// フォルダを足す・消す・書きかえるだけで、卓を立てるときに読み直される。
import fs from 'node:fs';
import path from 'node:path';
import { LENGTHS, MONSTERS } from '@trpg-kagaribi/shared';
import { z } from 'zod';
import { config } from '../config.ts';
import type { Scenario } from '../game/state.ts';

const text = (max: number) => z.string().trim().min(1).max(max);
const sceneSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]{1,16}$/).optional(),
  chapter: z.number().int().min(1).max(5).optional().default(1),
  title: text(24),
  place: text(40),
  goal: text(160),
  exits: text(160),
  opening: text(300),
  enemies: z.array(z.string()).max(6).optional().default([]),
  boss: z.boolean().optional().default(false),
  clues: z.array(text(120)).max(4).optional().default([]),
  safe: z.boolean().optional().default(false),
});
const fileSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
  title: text(24),
  blurb: text(260),
  stage: text(30),
  length: z.enum(Object.keys(LENGTHS) as [keyof typeof LENGTHS, ...(keyof typeof LENGTHS)[]]),
  danger: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional().default(2),
  truth: text(800),
  success: text(300),
  failure: text(300),
  npcs: z.array(z.object({ name: text(16), alias: text(24).optional(), role: text(60), want: text(100), knows: text(140) })).max(6).optional().default([]),
  scenes: z.array(sceneSchema).min(1).max(16),
});

export interface ShelfError {
  folder: string;
  reason: string;
}
export interface Shelf {
  scenarios: Scenario[];
  /** シナリオの id → 表紙の絵のファイル */
  covers: Map<string, string>;
  errors: ShelfError[];
}

const COVERS = ['cover.jpg', 'cover.jpeg', 'cover.png', 'cover.webp'];
const MAX_FILE = 256 * 1024;
const MAX_SCENARIOS = 60;

function readOne(dir: string, folder: string): Scenario {
  const file = path.join(dir, 'scenario.json');
  if (!fs.existsSync(file)) throw new Error('scenario.json がありません');
  if (fs.statSync(file).size > MAX_FILE) throw new Error('scenario.json が大きすぎます（256KB まで）');
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch (err) {
    throw new Error(`JSON として読めません: ${(err as Error).message}`);
  }
  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.slice(0, 4).map((i) => `${i.path.join('.') || '全体'}: ${i.message}`).join(' ／ '));
  }
  const f = parsed.data;
  const id = f.id ?? folder.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40);
  if (!/^[a-z0-9-]{1,40}$/.test(id)) throw new Error('id を決められません（scenario.json に id を書くか、フォルダ名を半角の英数字とハイフンにする）');
  if (id.startsWith('gen-')) throw new Error('id は gen- で始められません');
  const scenes = f.scenes.map((s, i) => ({ ...s, id: s.id ?? `s${i + 1}` }));
  if (new Set(scenes.map((s) => s.id)).size !== scenes.length) throw new Error('場面の id が重なっています');
  const unknown = [...new Set(scenes.flatMap((s) => s.enemies).filter((e) => !MONSTERS[e]))];
  if (unknown.length) throw new Error(`図鑑にない敵: ${unknown.join(', ')}（使える id は docs/content.md）`);
  for (let i = 1; i < scenes.length; i++) {
    if (scenes[i]!.chapter < scenes[i - 1]!.chapter) throw new Error('場面の chapter が途中で小さくなっています');
  }
  return {
    card: { id, title: f.title, blurb: f.blurb, length: f.length, danger: f.danger, premade: true, stage: f.stage },
    truth: f.truth, scenes, npcs: f.npcs, success: f.success, failure: f.failure,
  };
}

export function loadScenarios(root: string): Shelf {
  const shelf: Shelf = { scenarios: [], covers: new Map(), errors: [] };
  if (!fs.existsSync(root)) return shelf;
  const folders = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('_')).map((d) => d.name).sort();
  for (const folder of folders) {
    const dir = path.join(root, folder);
    try {
      if (shelf.scenarios.length >= MAX_SCENARIOS) throw new Error(`棚に置けるのは ${MAX_SCENARIOS} 本までです`);
      const s = readOne(dir, folder);
      if (shelf.scenarios.some((x) => x.card.id === s.card.id)) throw new Error(`id「${s.card.id}」がほかのシナリオと重なっています`);
      const cover = COVERS.map((c) => path.join(dir, c)).find((c) => fs.existsSync(c));
      if (cover) {
        shelf.covers.set(s.card.id, cover);
        s.card.cover = `/api/scenarios/${s.card.id}/cover?v=${Math.floor(fs.statSync(cover).mtimeMs)}`;
      }
      shelf.scenarios.push(s);
    } catch (err) {
      shelf.errors.push({ folder, reason: (err as Error).message });
    }
  }
  return shelf;
}

let shelf = loadScenarios(config.scenarioDir);
export const library = {
  get scenarios(): Scenario[] {
    return shelf.scenarios;
  },
  get errors(): ShelfError[] {
    return shelf.errors;
  },
  cover: (id: string): string | undefined => shelf.covers.get(id),
  reload(): Shelf {
    shelf = loadScenarios(config.scenarioDir);
    return shelf;
  },
};
