// Sliding-window request limiter, so a multi-step answer (tool calls) waits for a free slot
// instead of running into the provider's 429.

export class RateLimiter {
  constructor(perMinute, { now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    this.perMinute = perMinute;
    this.stamps = [];
    this.now = now;
    this.sleep = sleep;
  }

  /** Milliseconds until a request may be sent (0 = now). */
  waitTime() {
    if (!this.perMinute) return 0;
    const t = this.now();
    this.stamps = this.stamps.filter((s) => t - s < 60_000);
    if (this.stamps.length < this.perMinute) return 0;
    return 60_000 - (t - this.stamps[0]) + 50;
  }

  /** Wait for a slot (calling onWait(seconds) first if waiting), then take it. Gives up after maxWaitMs. */
  async acquire({ signal, maxWaitMs = 30_000, onWait } = {}) {
    let wait = this.waitTime();
    if (wait > maxWaitMs) return false;
    while (wait > 0) {
      onWait?.(Math.ceil(wait / 1000));
      await this.sleep(Math.min(wait, 1000));
      if (signal?.aborted) return false;
      wait = this.waitTime();
    }
    this.stamps.push(this.now());
    return true;
  }
}
