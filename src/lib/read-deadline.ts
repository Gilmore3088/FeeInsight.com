/**
 * A time budget for the database reads behind one public page render.
 *
 * When Supabase's transaction pooler has no free server connection it queues the client
 * ("No server connection available in postgres backend, client being queued") and the
 * query simply waits. Nothing in the page bounded that wait, so on Oct 18 every
 * institution page and the directory sat on the loading skeleton until Vercel killed the
 * function at 300 seconds; a response cut off mid-stream then showed "Application error:
 * a client-side exception has occurred" (#1919).
 *
 * A budget gives the whole render one deadline. A required read that misses it rejects with
 * ReadDeadlineError, so the page's error boundary answers within seconds. An optional read
 * that fails or misses it is logged and replaced by its fallback, so one slow section no
 * longer holds the page. Lazy reads never start after the deadline. A request adapter may
 * retain already-started abandoned work so its client protocol can finish; nothing is cancelled.
 */

export class ReadDeadlineError extends Error {
  constructor(
    readonly label: string,
    readonly budgetMs: number,
  ) {
    super(`${label} read missed its ${budgetMs} ms deadline`);
    this.name = "ReadDeadlineError";
  }
}

export interface ReadBudget {
  /** Milliseconds left before the deadline (never negative). */
  remaining(): number;
  /** The read's value, or ReadDeadlineError once the budget runs out first. A read's own error passes through. */
  required<T>(read: ReadOperation<T>, label: string): Promise<T>;
  /** The read's value, or `fallback` when it fails or the budget runs out first (both logged). */
  optional<T>(read: ReadOperation<T>, label: string, fallback: T): Promise<T>;
  /** Whether any optional read fell back, so a cached page can expire early (shortenPageLife). */
  failed(): boolean;
  /** How long each read took so far, in start order, so a slow render can name its slow read. */
  timings(): ReadTiming[];
}

/** One read's time: "pending" when it had not settled when asked, "deadline" when the budget ran out first. */
export interface ReadTiming {
  label: string;
  ms: number;
  outcome: "ok" | "error" | "deadline" | "pending";
}

export type ReadOperation<T> = Promise<T> | (() => Promise<T>);
export type OnAbandonedRead = (read: Promise<unknown>, label: string) => void;

/**
 * Starts the deadline now. `logPrefix` names the page in the log line, e.g.
 * "Institution page" logs "Institution page branch footprint failed: ...".
 */
export function createReadBudget(totalMs: number, logPrefix: string, now: () => number = Date.now,
  onAbandoned?: OnAbandonedRead): ReadBudget {
  const endsAt = now() + totalMs;
  let expired = false;
  const remaining = () => {
    if (expired) return 0;
    const left = Math.max(0, endsAt - now());
    if (left === 0) expired = true;
    return left;
  };
  let fellBack = false;
  const abandoned = new WeakSet<Promise<unknown>>();
  const pending = new Map<Promise<unknown>, string>();
  const timed: { label: string; start: number; end: number | null; outcome: ReadTiming["outcome"] }[] = [];

  function retain(read: Promise<unknown>, label: string): void {
    if (!pending.has(read) || abandoned.has(read) || !onAbandoned) return;
    abandoned.add(read);
    try { onAbandoned(read, label); }
    catch (error) { console.error(`${logPrefix} ${label} abandoned read retention failed:`, error); }
  }

  function run<T>(operation: ReadOperation<T>, label: string, required: boolean): Promise<T> {
    const failed = (error: unknown): never => {
      // A required rejection can end the render before any sibling's deadline fires.
      // Run this in the rejection microtask, including synchronous factory failures:
      // later entries in the same Promise.all array have then started and are tracked.
      if (required) {
        for (const [read, readLabel] of pending) retain(read, readLabel);
      }
      throw error;
    };
    if (typeof operation === "function" && remaining() === 0) {
      return Promise.reject(new ReadDeadlineError(label, totalMs)).catch(failed);
    }
    let read: Promise<T>;
    try { read = typeof operation === "function" ? operation() : operation; }
    catch (error) { return Promise.reject(error).catch(failed); }
    const timing = { label, start: now(), end: null as number | null, outcome: "pending" as ReadTiming["outcome"] };
    timed.push(timing);
    const settle = (outcome: ReadTiming["outcome"]) => {
      if (timing.end !== null) return;
      timing.end = now();
      timing.outcome = outcome;
    };
    void read.then(() => settle("ok"), () => settle("error"));
    // A read that settles after the deadline must not surface as an unhandled rejection.
    if (onAbandoned && !pending.has(read)) pending.set(read, label);
    void read.then(() => { pending.delete(read); }, () => { pending.delete(read); });
    const readFailed = (error: unknown): never => {
      // An optional fallback keeps its siblings in use; retain only its own timed-out
      // work. A required failure abandons all still-pending work in this budget.
      if (!required && error instanceof ReadDeadlineError) retain(read, label);
      return failed(error);
    };
    const left = remaining();
    if (left === 0) return Promise.reject(new ReadDeadlineError(label, totalMs)).catch(readFailed);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        expired = true;
        settle("deadline");
        reject(new ReadDeadlineError(label, totalMs));
      }, left);
    });
    return Promise.race([read, deadline]).catch(readFailed).finally(() => clearTimeout(timer));
  }

  function required<T>(read: ReadOperation<T>, label: string): Promise<T> {
    return run(read, label, true);
  }

  function optional<T>(read: ReadOperation<T>, label: string, fallback: T): Promise<T> {
    return run(read, label, false).catch((error: unknown) => {
      console.error(`${logPrefix} ${label} failed:`, error);
      fellBack = true;
      return fallback;
    });
  }

  function timings(): ReadTiming[] {
    const at = now();
    return timed.map(({ label, start, end, outcome }) => ({
      label,
      ms: Math.max(0, (end ?? at) - start),
      outcome,
    }));
  }

  return { remaining, required, optional, failed: () => fellBack, timings };
}
