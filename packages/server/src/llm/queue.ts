/** 小さい数字ほど優先。いま遊んでいる人を待たせている仕事を先に、先回りの仕事は後に。 */
export const PRIORITY = { now: 0, later: 10 } as const;

interface Job {
  priority: () => number;
  seq: number;
  start: () => void;
}

/**
 * LLM への同時リクエスト数を絞る優先度つきキュー。
 * 優先度は関数でも渡せる（順番を決めるたびに読み直す）。
 */
export class LlmQueue {
  private readonly waiting: Job[] = [];
  private running = 0;
  private seq = 0;

  constructor(private readonly concurrency: number) {}

  get pending(): number {
    return this.waiting.length;
  }

  enqueue<T>(priority: number | (() => number), run: () => Promise<T>): Promise<T> {
    const p = typeof priority === 'number' ? () => priority : priority;
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        this.running++;
        // run が同期で投げても（取り消し済みなど）、このキューの外へ例外を漏らさない
        Promise.resolve()
          .then(run)
          .then(resolve, reject)
          .finally(() => {
            this.running--;
            this.drain();
          });
      };
      this.waiting.push({ priority: p, seq: this.seq++, start });
      this.drain();
    });
  }

  private drain(): void {
    while (this.running < this.concurrency && this.waiting.length > 0) {
      this.waiting.sort((a, b) => a.priority() - b.priority() || a.seq - b.seq);
      this.waiting.shift()!.start();
    }
  }
}
