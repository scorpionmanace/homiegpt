import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describe as describeError, getJson, Pace, ServerPool, type Server } from '../../src/providers/net.js';

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers();
  log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const dropped = () => new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
const replies = (...list: (Response | Error)[]) => vi.fn(async () => { const r = list.shift()!; if (r instanceof Error) throw r; return r; });
const as = (f: unknown) => f as typeof fetch;

describe('getJson', () => {
  it.each([['a dropped connection', dropped()], ['a gateway error', new Response('', { status: 503 })]])('retries once after %s', async (_, first) => {
    const f = replies(first, Response.json({ ok: 1 }));
    const result = getJson(as(f), 'https://a.test/', { retry: true });
    await vi.advanceTimersByTimeAsync(300);
    expect(await result).toEqual({ ok: 1 });
  });
  it('gives up after one retry, and never retries when told not to', async () => {
    const twice = getJson(as(replies(dropped(), dropped())), 'https://a.test/', { retry: true });
    const failed = expect(twice).rejects.toThrow('fetch failed');
    await vi.advanceTimersByTimeAsync(300);
    await failed;
    const f = replies(dropped());
    await expect(getJson(as(f), 'https://a.test/')).rejects.toThrow('fetch failed');
    expect(f).toHaveBeenCalledTimes(1);
  });
  it.each([['a refusal', new Response('', { status: 429 }), 'a.test returned 429'], ['a timeout', new DOMException('timed out', 'TimeoutError'), 'timed out']])('does not retry %s', async (_, first, message) => {
    const f = replies(first);
    await expect(getJson(as(f), 'https://a.test/', { retry: true })).rejects.toThrow(message);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('logs a slow service by name only, because the request can hold an address', async () => {
    const slow = as(async () => { await new Promise((r) => setTimeout(r, 5_000)); return Response.json({}); });
    const result = getJson(slow, 'https://a.test/?address=1+Main+St');
    await vi.advanceTimersByTimeAsync(5_000);
    await result;
    expect(log.mock.calls).toEqual([['Slow data source: a.test took 5000 ms']]);
  });
});

describe('Pace', () => {
  const starts = async (pace: Pace, jobs: number) => {
    const at: number[] = [];
    const t0 = Date.now();
    const all = Promise.all(Array.from({ length: jobs }, () => pace.run(async () => { at.push(Date.now() - t0); await new Promise((r) => setTimeout(r, 100)); })));
    await vi.advanceTimersByTimeAsync(10_000);
    await all;
    return at;
  };
  it('limits how many run together', async () => expect(await starts(new Pace(2), 4)).toEqual([0, 0, 100, 100]));
  it('keeps a gap between starts', async () => expect(await starts(new Pace(4, 1_000), 3)).toEqual([0, 1_000, 2_000]));
  it('turns away whoever has waited too long, so one busy caller cannot hold up the rest', async () => {
    const pace = new Pace(1, 1_000, 3_000);
    const work = vi.fn(async () => 'done');
    const all = Promise.allSettled(Array.from({ length: 60 }, () => pace.run(work)));
    await vi.advanceTimersByTimeAsync(1_000);
    const later = pace.run(async () => 'mine');
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await later).toBe('mine');
    expect((await all).filter((r) => r.status === 'rejected').length).toBeGreaterThan(50);
    expect(work.mock.calls.length).toBeLessThan(6);
  });
  it('gives the turn of a cancelled request to the next one', async () => {
    const pace = new Pace(1, 1_000);
    const stop = new AbortController();
    const work = vi.fn(async () => 'x');
    const first = pace.run(work);
    const cancelled = expect(pace.run(work, stop.signal)).rejects.toThrow();
    const last = pace.run(work);
    stop.abort();
    await vi.advanceTimersByTimeAsync(1_000);
    await cancelled;
    expect(await Promise.all([first, last])).toEqual(['x', 'x']);
    expect(work).toHaveBeenCalledTimes(2);
  });
  it('carries on after a failure', async () => {
    const pace = new Pace(1);
    await expect(pace.run(async () => { throw new Error('no'); })).rejects.toThrow('no');
    expect(await pace.run(async () => 'yes')).toBe('yes');
  });
});

describe('ServerPool', () => {
  const server = (name: string): Server => ({ url: `https://${name}.test/`, pace: new Pace(4) });
  const after = (ms: number, value: string | Error, signal?: AbortSignal) =>
    new Promise<string>((ok, no) => {
      signal?.addEventListener('abort', () => no(new Error('aborted')));
      setTimeout(() => (value instanceof Error ? no(value) : ok(value)), ms);
    });

  it('asks a second server when the first is slow, takes the first answer, and stops the other', async () => {
    const [a, b] = [server('a'), server('b')];
    const pool = new ServerPool([a, b], 4_000);
    const asked: string[] = [];
    let stopped = false;
    const ask = () =>
      pool.ask((s, signal) => {
        asked.push(s === a ? 'a' : 'b');
        if (s === a) signal.addEventListener('abort', () => (stopped = true));
        return after(s === a ? 60_000 : 500, s === a ? 'A' : 'B', signal);
      });
    const first = ask();
    await vi.advanceTimersByTimeAsync(4_500);
    expect(await first).toBe('B');
    expect(stopped).toBe(true);
    // The slow one now goes last, so nobody waits for it again.
    const second = ask();
    await vi.advanceTimersByTimeAsync(500);
    expect(await second).toBe('B');
    expect(asked).toEqual(['a', 'b', 'b']);
    // After a rest it gets another chance.
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    void ask();
    await vi.advanceTimersByTimeAsync(1);
    expect(asked.at(-1)).toBe('a');
  });
  it('does not hold a late start against a server that was asked second', async () => {
    const [a, b] = [server('a'), server('b')];
    const pool = new ServerPool([a, b], 1_000);
    const asked: string[] = [];
    const ask = () => pool.ask((s) => { asked.push(s === a ? 'a' : 'b'); return after(s === a ? 1_200 : 9_000, 'x'); });
    const first = ask();
    await vi.advanceTimersByTimeAsync(1_200);
    await first;
    void ask();
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toEqual(['a', 'b', 'a']);
  });
  it('does not blame a server for time spent in our own line', async () => {
    const [a, b] = [{ url: 'https://a.test/', pace: new Pace(4, 3_000) }, server('b')];
    const pool = new ServerPool([a, b], 1_000);
    const asked: string[] = [];
    const ask = () => pool.ask((s) => { asked.push(s === a ? 'a' : 'b'); return after(100, 'x'); });
    const both = Promise.all([ask(), ask()]);
    await vi.advanceTimersByTimeAsync(1_200);
    await both;
    expect(asked).toEqual(['a', 'b']);
    await vi.advanceTimersByTimeAsync(5_000);
    void ask();
    await vi.advanceTimersByTimeAsync(1);
    expect(asked.at(-1)).toBe('a');
  });
  it('asks the other server when the line is too long, and keeps trusting the first', async () => {
    const [a, b] = [{ url: 'https://a.test/', pace: new Pace(1, 0, 500) }, server('b')];
    const pool = new ServerPool([a, b], 60_000);
    const asked: string[] = [];
    const ask = (ms: number) => pool.ask((s) => { asked.push(s === a ? 'a' : 'b'); return after(ms, 'x'); });
    const both = Promise.all([ask(1_000), ask(100)]);
    await vi.advanceTimersByTimeAsync(1_100);
    await both;
    void ask(100);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toEqual(['a', 'b', 'a']);
  });
  it('says what each server answered when all fail', async () => {
    const pool = new ServerPool([server('a'), server('b')]);
    const result = expect(pool.ask((s) => after(10, s.url.includes('a.test') ? dropped() : new Error('busy')))).rejects.toThrow('a.test: fetch failed (ECONNRESET); b.test: busy');
    await vi.advanceTimersByTimeAsync(20);
    await result;
  });
  it('waits for a slow server when the backup fails', async () => {
    const pool = new ServerPool([server('a'), server('b')], 1_000);
    const result = pool.ask((s) => (s.url.includes('a.test') ? after(3_000, 'A') : after(10, new Error('busy'))));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await result).toBe('A');
  });
});

it('describes anything that can be thrown', () => {
  expect(describeError(dropped())).toBe('fetch failed (ECONNRESET)');
  expect(describeError(new Error('plain'))).toBe('plain');
  expect(describeError('text')).toBe('text');
});
