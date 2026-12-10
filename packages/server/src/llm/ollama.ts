import { config } from '../config.ts';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmOptions {
  temperature?: number;
  numPredict?: number;
  signal?: AbortSignal;
  /** 待つ時間（既定は config.llmTimeoutMs） */
  timeoutMs?: number;
}

/** JSON スキーマに沿った応答を 1 つ受け取る（文字列のまま返す）。 */
export async function chatJsonText(messages: LlmMessage[], schema: object, opts: LlmOptions = {}): Promise<string> {
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? config.llmTimeoutMs);
  const res = await fetch(`${config.ollamaUrl}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: config.llmModel,
      messages,
      stream: false,
      format: schema,
      think: false,
      options: {
        temperature: opts.temperature ?? 0.6,
        num_predict: opts.numPredict ?? 400,
        num_ctx: config.llmContext,
      },
    }),
    signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout,
  });
  if (!res.ok) throw new Error(`LLM ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { message?: { content?: string } };
  return body.message?.content ?? '';
}

export type ChatJsonText = typeof chatJsonText;

let cached: { at: number; ok: boolean } | null = null;

/** Ollama に届くか（画面の表示に使うので、数秒は結果を使いまわす）。 */
export async function llmAvailable(): Promise<boolean> {
  if (cached && Date.now() - cached.at < 5000) return cached.ok;
  let ok = false;
  try {
    const res = await fetch(`${config.ollamaUrl}/api/version`, { signal: AbortSignal.timeout(2000) });
    ok = res.ok;
  } catch {
    ok = false;
  }
  cached = { at: Date.now(), ok };
  return ok;
}
