// The subscription's usage quota, shared by everything that runs on one runtime: the agents' turns, the lead, the chief.
// When it runs out nobody can decide that away, so nothing is reported to the person: work waits until the quota
// resets and goes on by itself. While little is left, work that is closest to done goes first and nothing new starts.
import { EventEmitter } from 'node:events';
import { limitEvents } from './runtimes.js';

/** Below this share of the quota left, nothing new is started; only work under way or at verification moves. */
export const LOW_REMAINING = 0.2;
/** How many todos may be on their very first turn at the same time. */
export const MAX_NEW_STARTS = 2;
/** Waits between tries when the runtime did not say when the limit resets; the last one repeats. */
export const UNKNOWN_RESET_WAIT_MS = [5, 15, 30, 60].map((m) => m * 60_000);
/** A stated reset time is to the minute: start a little after it, not on the dot. */
export const RESET_MARGIN_MS = 30_000;
/** A reading of what is left counts for this long when it does not say when its window ends. */
const READING_FRESH_MS = 30 * 60_000;
/** Where a reading goes that does not name its window. */
const DEFAULT_WINDOW = 'default';

/** How close a todo is to done. Lower runs first. */
export const NEAR_DONE = 0; // has been at Review: only fixes, checks or the review are left
export const UNDER_WAY = 1;
export const NEW = 2;
export function closeness(t) {
  if (t.reachedReview) return NEAR_DONE;
  return t.begun || t.sessionId || t.worktree || t.plan ? UNDER_WAY : NEW;
}

export function isLimitError(message) {
  return /usage limit|rate[ _-]?limit|limit reached|hit your (\S+ )?limit|out of (extra )?usage|quota|overloaded|too many requests|\b(429|529)\b/i.test(String(message || ''));
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** How far a time zone is ahead of UTC at a given moment, in ms. */
function zoneOffset(ms, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(ms));
  const v = Object.fromEntries(parts.map((p) => [p.type, Number(p.value)]));
  return Date.UTC(v.year, v.month - 1, v.day, v.hour % 24, v.minute, v.second) - Math.floor(ms / 1000) * 1000;
}

/** The moment a wall-clock time happens in a time zone. */
function wallTime(y, mo, d, h, mi, timeZone) {
  const guess = Date.UTC(y, mo, d, h, mi);
  const first = guess - zoneOffset(guess, timeZone);
  return guess - zoneOffset(first, timeZone);
}

/**
 * When the limit lifts, read from what the runtime said: "resets 7:10am (America/Los_Angeles)",
 * "resets Nov 12, 3pm (Asia/Shanghai)", "resets in 2h 5m", "usage limit reached|1762837200".
 * Milliseconds since the epoch, or null when it does not say or the time has passed.
 */
export function parseReset(message, at = Date.now()) {
  const text = String(message || '');
  const sane = (ms) => (Number.isFinite(ms) && ms > at && ms < at + 32 * 86_400_000 ? ms : null);
  const epoch = text.match(/\|(\d{10})\b/);
  if (epoch) return sane(Number(epoch[1]) * 1000);
  const rel = text.match(/resets?\s+in\s+(?:(\d+)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?/i);
  if (rel && (rel[1] || rel[2])) return sane(at + (Number(rel[1] || 0) * 60 + Number(rel[2] || 0)) * 60_000);
  const m = text.match(/resets?\s+(?:at\s+|on\s+)?(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*(?:\(([^)]+)\))?/i);
  if (!m) return null;
  let hour = Number(m[3]) % 12;
  if (/pm/i.test(m[5])) hour += 12;
  const minute = Number(m[4] || 0);
  let zone = m[6]?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    zoneOffset(at, zone);
  } catch {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
  // Today's date where that clock hangs.
  const here = new Date(at + zoneOffset(at, zone));
  const y = here.getUTCFullYear();
  if (m[1]) {
    const mo = MONTHS.indexOf(m[1].toLowerCase());
    if (mo < 0) return null;
    const when = wallTime(y, mo, Number(m[2]), hour, minute, zone);
    return sane(when > at ? when : wallTime(y + 1, mo, Number(m[2]), hour, minute, zone));
  }
  const today = wallTime(y, here.getUTCMonth(), here.getUTCDate(), hour, minute, zone);
  return sane(today > at ? today : wallTime(y, here.getUTCMonth(), here.getUTCDate() + 1, hour, minute, zone));
}

export class Quota extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    this.waitMs = UNKNOWN_RESET_WAIT_MS;
    this.marginMs = RESET_MARGIN_MS;
    this.timers = new Map();
    this.onReading = (runtimeId, info) => this.reading(runtimeId, info);
    limitEvents.on('info', this.onReading);
    // Waits that were running when the app quit.
    for (const id of Object.keys(store.data.quota || {})) this.#arm(id);
  }

  close() {
    limitEvents.off('info', this.onReading);
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  #of(runtimeId, create = false) {
    const d = this.store.data;
    if (create) d.quota ||= {};
    if (create) d.quota[runtimeId] ||= {};
    return d.quota?.[runtimeId] || null;
  }

  /** When the runtime said its limit resets (ms), or 0 when it did not. */
  resetOf(runtimeId, message) {
    const said = parseReset(message);
    if (said) return said + this.marginMs;
    // The message did not say, but the runtime reported the window's end along the way.
    const ends = this.#windows(runtimeId).filter((r) => r.status === 'rejected' && r.resetsAt > Date.now()).map((r) => r.resetsAt);
    return ends.length ? Math.max(...ends) + this.marginMs : 0;
  }

  /**
   * A run was refused because the quota is used up. Everything on this runtime waits: until the stated reset,
   * else for `wait` ms (by default a growing pause). Returns { until, exact }, or null when the error is something else.
   */
  hit(runtimeId, message, wait) {
    if (!isLimitError(message)) return null;
    const at = Date.now();
    const exactUntil = this.resetOf(runtimeId, message);
    if (!runtimeId) return { until: exactUntil || at + (wait ?? this.waitMs[0]), exact: !!exactUntil }; // another machine's quota: not tracked here
    const q = this.#of(runtimeId, true);
    const tries = exactUntil ? 0 : (q.tries || 0) + 1;
    const pause = wait ?? this.waitMs[Math.min(tries, this.waitMs.length) - 1];
    // A guess never cuts short a wait that is already running.
    const running = q.until > at;
    const until = exactUntil || Math.max(at + pause, running ? q.until : 0);
    Object.assign(q, { hitAt: new Date(at).toISOString(), until, exact: !!exactUntil || (running && !!q.exact), tries, open: true });
    this.#arm(runtimeId);
    this.store.changed();
    return { until, exact: q.exact };
  }

  /** A run on this runtime went through: the quota is there again. */
  ok(runtimeId) {
    const q = this.#of(runtimeId);
    if (!q?.open || q.until > Date.now()) return;
    q.open = false;
    q.tries = 0;
    this.store.changed();
  }

  /** What the runtime itself reports about the quota while it runs (Claude Code's rate_limit_event). */
  reading(runtimeId, info) {
    if (!runtimeId || !info || typeof info !== 'object') return;
    const q = this.#of(runtimeId, true);
    const used = typeof info.utilization === 'number' && info.utilization >= 0 ? info.utilization : null;
    const resetsAt = Number(info.resetsAt) > 0 ? Number(info.resetsAt) * 1000 : 0;
    const was = this.low(runtimeId);
    // One reading per window (5 hours, 7 days, …): a roomy week must not hide a nearly spent five hours.
    q.readings ||= {};
    q.readings[typeof info.rateLimitType === 'string' && info.rateLimitType ? info.rateLimitType : DEFAULT_WINDOW] = { at: Date.now(), status: String(info.status || ''), remaining: used === null ? null : Math.max(0, 1 - used), resetsAt };
    if (this.low(runtimeId) !== was) {
      this.#arm(runtimeId);
      this.store.changed();
      if (was) this.emit('resume', runtimeId);
    }
  }

  /** Until when nothing runs on this runtime (ms), or 0. */
  pausedUntil(runtimeId) {
    const q = this.#of(runtimeId);
    return q?.until > Date.now() ? q.until : 0;
  }

  /** The latest reading of every window that is still running. Data from before windows were kept apart had one reading. */
  #windows(runtimeId) {
    const q = this.#of(runtimeId);
    if (!q) return [];
    const at = Date.now();
    const all = { ...(q.reading ? { [DEFAULT_WINDOW]: q.reading } : {}), ...(q.readings || {}) };
    return Object.values(all).filter((r) => (r.resetsAt ? r.resetsAt > at : at - r.at <= READING_FRESH_MS));
  }

  /** The windows of which little is left, the one with the least left first. */
  #lowWindows(runtimeId) {
    return this.#windows(runtimeId)
      .filter((r) => (r.remaining === null ? r.status === 'allowed_warning' || r.status === 'rejected' : r.remaining < LOW_REMAINING))
      .sort((a, b) => (a.remaining ?? 0) - (b.remaining ?? 0));
  }

  /** The runtime's own latest figures say little is left of a window that is running now. */
  low(runtimeId) {
    return this.#lowWindows(runtimeId).length > 0;
  }

  /**
   * Whether new work should hold back: 'paused' while the limit is on, 'low' when the runtime says little is left,
   * 'hit' when all we know is that the limit was reached and nothing has gone through since; '' otherwise.
   */
  throttled(runtimeId) {
    const q = this.#of(runtimeId);
    if (!q) return '';
    if (q.until > Date.now()) return 'paused';
    if (this.low(runtimeId)) return 'low';
    return q.open && !q.exact ? 'hit' : '';
  }

  /** For the board: what the person should know, per runtime. Nothing when all is well. */
  view() {
    const out = [];
    for (const runtime of Object.keys(this.store.data.quota || {})) {
      const state = this.throttled(runtime);
      const q = this.#of(runtime);
      if (state === 'paused') out.push({ runtime, state, until: new Date(q.until).toISOString(), exact: !!q.exact });
      else if (state === 'low') {
        const least = this.#lowWindows(runtime)[0];
        out.push({ runtime, state, until: least.resetsAt ? new Date(least.resetsAt).toISOString() : '', remaining: least.remaining });
      }
    }
    return out;
  }

  /** Wake everything that waits when the pause (or the low window) ends. */
  #arm(runtimeId) {
    clearTimeout(this.timers.get(runtimeId));
    const q = this.#of(runtimeId);
    if (!q) return;
    const at = Date.now();
    // Each low window that ends is a reason to look again; the timer arms itself for the next one.
    const ends = [q.until, ...this.#lowWindows(runtimeId).map((r) => r.resetsAt || r.at + READING_FRESH_MS)].filter((x) => x > at);
    if (!ends.length) return;
    const timer = setTimeout(() => {
      this.#arm(runtimeId); // armed again if it was extended, or for the next end
      this.store.changed();
      this.emit('resume', runtimeId);
    }, Math.min(Math.min(...ends) - at + 20, 2 ** 31 - 1));
    timer.unref?.();
    this.timers.set(runtimeId, timer);
  }
}
