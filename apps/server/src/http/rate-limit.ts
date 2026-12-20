import { ApiFailure } from "../domain/errors.js";

/**
 * 按 IP 限制试码的频率（内测码、建群码、恢复码、转移码共用一个额度），
 * 固定窗口、只存在内存里。单进程部署够用；以后多进程部署要换成共享存储。
 */
export class AttemptLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly maxAttempts: number,
    private readonly windowMs: number,
  ) {}

  /** 记一次尝试；超过额度就抛 429。 */
  hit(key: string, nowMs: number): void {
    this.sweep(nowMs);
    const current = this.windows.get(key);
    if (!current || nowMs - current.start >= this.windowMs) {
      this.windows.set(key, { start: nowMs, count: 1 });
      return;
    }
    current.count += 1;
    if (current.count > this.maxAttempts) {
      throw new ApiFailure(429, "rate_limited", "尝试太频繁，请稍后再试");
    }
  }

  private sweep(nowMs: number): void {
    if (this.windows.size < 10_000) return;
    for (const [key, value] of this.windows) {
      if (nowMs - value.start >= this.windowMs) this.windows.delete(key);
    }
  }
}
