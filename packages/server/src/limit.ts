// 回数の制限。合言葉の総当たりや、卓の立てすぎを止める。
export function createLimiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  const recent = (key: string, now: number) => (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  return {
    /** もう上限に届いているか */
    blocked(key: string, now = Date.now()): boolean {
      return recent(key, now).length >= max;
    },
    /** 1 回ぶん数える */
    hit(key: string, now = Date.now()): void {
      const list = recent(key, now);
      list.push(now);
      hits.set(key, list);
      // 古い鍵をためこまない
      if (hits.size > 5000) for (const [k, v] of hits) if (v.every((t) => now - t >= windowMs)) hits.delete(k);
    },
  };
}
