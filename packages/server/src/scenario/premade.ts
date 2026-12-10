// はじめから棚にあるシナリオ（content/scenarios/）。GM（LLM）が止まっていても卓の準備ができるよう、手で書いてある。
import path from 'node:path';
import { config } from '../config.ts';
import { loadScenarios } from './library.ts';

/** リポジトリに入っている定番。テストで使う */
export const PREMADE = loadScenarios(path.join(config.root, 'content/scenarios')).scenarios;
