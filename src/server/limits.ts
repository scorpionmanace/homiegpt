const WINDOW_MS = 60_000;

/**
 * Two limits over one minute: one per caller, and one for everybody. The second protects the free map services
 * even when callers can't be told apart, or pretend to be many. Counts reset together, so memory stays small.
 */
export class RateLimit {
  private readonly callers = new Map<string, number>();
  private total = 0;
  private resetsAt = 0;
  private logged = false;

  constructor(
    private readonly name: string,
    private readonly perCaller: number,
    private readonly overall: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts one use and returns 0, or refuses and returns how many seconds to wait. A refusal uses up nothing. */
  take(caller: string | null): number {
    const now = this.now();
    if (now >= this.resetsAt) {
      this.callers.clear();
      this.total = 0;
      this.logged = false;
      this.resetsAt = now + WINDOW_MS;
    }
    const used = caller === null ? 0 : (this.callers.get(caller) ?? 0);
    if (this.total >= this.overall || (caller !== null && used >= this.perCaller)) {
      // Once a minute is enough. A line per refusal would let a flood fill the log.
      if (!this.logged) console.error(`Rate limit reached: ${this.name}, ${this.total >= this.overall ? 'overall' : 'one caller'}`);
      this.logged = true;
      return Math.ceil((this.resetsAt - now) / 1000);
    }
    this.total++;
    if (caller !== null) this.callers.set(caller, used + 1);
    return 0;
  }
}

/** Cloudflare sets this header itself, and Render sits behind it. X-Forwarded-For is not used: callers can write their own. */
export const callerOf = (request: Request | undefined): string | null => request?.headers.get('cf-connecting-ip') ?? null;
