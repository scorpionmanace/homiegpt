export type Fetch = typeof fetch;

const USER_AGENT = 'homiegpt (https://github.com/scorpionmanace/homiegpt)';
const RETRY_AFTER_MS = 300;
const SLOW_MS = 3_000;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export interface JsonOptions {
  init?: RequestInit;
  timeoutMs?: number;
  /** Lets a caller stop a request it no longer needs. */
  signal?: AbortSignal;
  /** Try once more after a dropped connection or a gateway error. Leave off where another server is asked instead. */
  retry?: boolean;
}

/** What went wrong, for the log. Never includes the address of the request, which can hold a home's address. */
export function describe(error: unknown): string {
  const { message, cause } = error instanceof Error ? error : { message: String(error), cause: undefined };
  const code = (cause as { code?: string } | undefined)?.code;
  return code ? `${message} (${code})` : message;
}

export async function getJson<T>(doFetch: Fetch, url: string, { init, timeoutMs = 8_000, signal, retry = false }: JsonOptions = {}): Promise<T> {
  const { host } = new URL(url);
  const started = Date.now();
  const once = () =>
    doFetch(url, {
      ...init,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...(init?.headers as Record<string, string> | undefined) },
      signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]),
    });
  let response = await once().catch((error: unknown) => {
    // A dropped connection is a TypeError. A timeout isn't, and waiting that long twice helps nobody.
    if (retry && error instanceof TypeError) return null;
    throw error;
  });
  if (!response || (retry && [502, 503, 504].includes(response.status))) {
    await sleep(RETRY_AFTER_MS);
    response = await once();
  }
  if (!response.ok) throw new Error(`${host} returned ${response.status}`);
  const body = (await response.json()) as T;
  const took = Date.now() - started;
  if (took > SLOW_MS) console.error(`Slow data source: ${host} took ${took} ms`);
  return body;
}

/** We have too many requests waiting. Says nothing about the server's health. */
export class TooBusy extends Error {
  constructor() {
    super('too many requests waiting');
  }
}

/**
 * Keeps within a service's rules: at most `atOnce` requests together, started at least `gapMs` apart.
 * Nobody waits in line longer than `maxWaitMs`. Otherwise one busy caller could hold up everyone after them.
 */
export class Pace {
  private readonly lanes: Promise<unknown>[];
  private turn = 0;
  private nextStart = 0;

  constructor(
    atOnce: number,
    private readonly gapMs = 0,
    private readonly maxWaitMs = 10_000,
  ) {
    this.lanes = Array.from({ length: atOnce }, () => Promise.resolve());
  }

  run<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const joined = Date.now();
    const lane = this.turn++ % this.lanes.length;
    const result = this.lanes[lane]!.then(async () => {
      // Checked before taking a turn, so requests nobody needs any more cost the others no time.
      signal?.throwIfAborted();
      if (Date.now() - joined > this.maxWaitMs) throw new TooBusy();
      const start = Math.max(Date.now(), this.nextStart);
      this.nextStart = start + this.gapMs;
      if (start > Date.now()) await sleep(start - Date.now());
      signal?.throwIfAborted();
      return work();
    });
    this.lanes[lane] = result.catch(() => undefined);
    return result;
  }
}

export interface Server {
  url: string;
  pace: Pace;
}

/**
 * Servers that give the same answers, in order of preference. The next one is asked when one fails or is slow,
 * and the first answer wins. A server that let us down goes to the back of the line for a while.
 */
export class ServerPool<S extends Server> {
  private readonly restingUntil = new Map<S, number>();

  constructor(
    private readonly servers: S[],
    private readonly patienceMs = 4_000,
    private readonly restMs = 5 * 60_000,
  ) {}

  async ask<T>(request: (server: S, signal: AbortSignal) => Promise<T>, usable: (server: S) => boolean = () => true): Promise<T> {
    const resting = (s: S) => Number((this.restingUntil.get(s) ?? 0) > Date.now());
    const line = this.servers.filter(usable).sort((a, b) => resting(a) - resting(b));
    const rest = (s: S) => this.restingUntil.set(s, Date.now() + this.restMs);
    const stop = new AbortController();
    const problems: string[] = [];
    const running = new Set<S>();
    const startedAt = new Map<S, number>();

    return new Promise<T>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let next = 0;
      const startNext = () => {
        clearTimeout(timer);
        const server = line[next++];
        if (!server) {
          if (running.size === 0) reject(new Error(problems.join('; ')));
          return;
        }
        running.add(server);
        timer = setTimeout(startNext, this.patienceMs);
        server.pace
          .run(() => {
            startedAt.set(server, Date.now());
            return request(server, stop.signal);
          }, stop.signal)
          .then(
            (answer) => {
              clearTimeout(timer);
              running.delete(server);
              // Slow means it had our request that long. Time spent in our own line isn't its fault.
              for (const other of running) if (Date.now() - (startedAt.get(other) ?? Infinity) >= this.patienceMs) rest(other);
              resolve(answer);
              stop.abort();
            },
            (error: unknown) => {
              if (stop.signal.aborted) return;
              running.delete(server);
              if (!(error instanceof TooBusy)) rest(server);
              problems.push(`${new URL(server.url).host}: ${describe(error)}`);
              startNext();
            },
          );
      };
      startNext();
    });
  }
}
