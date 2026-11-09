// Hub side of remote machines. A worker on another computer long-polls the hub for agent turns
// (it connects out, so it needs no open port), runs them on its own checkout, pushes the todo's
// branch to the shared git remote, and reports back.
import { id, now } from './store.js';
import { hashKey } from './rules.js';
import crypto from 'node:crypto';

const ONLINE_MS = 60_000;

export class Workers {
  constructor(store) {
    this.store = store;
    this.jobs = new Map(); // jobId -> { job, workerId, status, resolve, reject, onText, cancel }
    this.waiters = new Map(); // workerId -> Set<(job) => void>
    store.data.workers ||= [];
  }

  list() {
    return this.store.data.workers.map(({ keyHash, ...w }) => ({
      ...w,
      online: !!w.lastSeen && Date.now() - Date.parse(w.lastSeen) < ONLINE_MS,
      running: [...this.jobs.values()].filter((j) => j.workerId === w.id && j.status === 'running').length,
      queued: [...this.jobs.values()].filter((j) => j.workerId === w.id && j.status === 'queued').length,
    }));
  }

  get(workerId) {
    return this.store.data.workers.find((w) => w.id === workerId);
  }

  /** Is this machine full? Used by the runner's queue so a busy machine's todos wait. */
  full(workerId) {
    const w = this.get(workerId);
    if (!w) return false;
    return [...this.jobs.values()].filter((j) => j.workerId === workerId && !j.settled).length >= (Number(w.capacity) || 2);
  }

  auth(header) {
    const key = String(header || '').replace(/^Bearer\s+/i, '');
    if (!key) return null;
    const h = Buffer.from(hashKey(key));
    return this.store.data.workers.find((w) => {
      const b = Buffer.from(w.keyHash || '');
      return b.length === h.length && crypto.timingSafeEqual(b, h);
    });
  }

  /** Send one agent turn to a worker; resolves with { text, sessionId, usage } like a local runtime. */
  run(workerId, job, { signal, onText }) {
    return new Promise((resolve, reject) => {
      const rec = { job: { ...job, id: id('job') }, workerId, status: 'queued', resolve, reject, onText, cancel: false };
      this.jobs.set(rec.job.id, rec);
      const stop = () => {
        rec.cancel = true;
        rec.settled = true;
        // Not picked up yet: drop it. Running: the caller stops waiting now; the worker learns
        // about the cancel on its next progress call and must not push.
        if (rec.status === 'queued') this.jobs.delete(rec.job.id);
        else setTimeout(() => this.jobs.delete(rec.job.id), 10 * 60_000).unref();
        reject(new Error('Stopped'));
      };
      if (signal?.aborted) return stop();
      signal?.addEventListener('abort', stop, { once: true });
      this.#offer(workerId);
    });
  }

  #offer(workerId) {
    const waiting = this.waiters.get(workerId);
    if (!waiting?.size) return;
    const rec = [...this.jobs.values()].find((j) => j.workerId === workerId && j.status === 'queued');
    if (!rec) return;
    const [give] = waiting;
    waiting.delete(give);
    rec.status = 'running';
    rec.startedAt = Date.now();
    give(rec.job);
  }

  /** A worker asks for work: answer now if a job waits, else hold the request up to `waitMs`. */
  poll(worker, info = {}, waitMs = 25_000) {
    worker.lastSeen = now();
    if (Array.isArray(info.runtimes)) worker.runtimes = info.runtimes.filter((r) => r.available).map((r) => r.id);
    if (info.version) worker.version = String(info.version).slice(0, 20);
    if (info.host) worker.host = String(info.host).slice(0, 80);
    // A job we handed out that the worker no longer has (it restarted mid-run) goes back in the queue.
    if (Array.isArray(info.running)) {
      for (const rec of this.jobs.values()) {
        if (rec.workerId === worker.id && rec.status === 'running' && !info.running.includes(rec.job.id) && Date.now() - rec.startedAt > 15_000) rec.status = 'queued';
      }
    }
    this.store.changed();
    return new Promise((resolve) => {
      const set = this.waiters.get(worker.id) || new Set();
      this.waiters.set(worker.id, set);
      const give = (job) => (clearTimeout(timer), resolve({ job }));
      const timer = setTimeout(() => (set.delete(give), resolve({ job: null })), waitMs);
      set.add(give);
      this.#offer(worker.id);
    });
  }

  progress(worker, jobId, text) {
    const rec = this.jobs.get(jobId);
    if (!rec || rec.workerId !== worker.id) return { cancel: true };
    worker.lastSeen = now();
    if (text) rec.onText?.(String(text).slice(0, 20000));
    return { cancel: rec.cancel };
  }

  done(worker, jobId, result) {
    const rec = this.jobs.get(jobId);
    if (!rec || rec.workerId !== worker.id) return { ok: false };
    this.jobs.delete(jobId);
    worker.lastSeen = now();
    if (rec.settled) return { ok: true };
    rec.settled = true;
    if (rec.cancel) rec.reject(new Error('Stopped'));
    else if (result.ok) rec.resolve({ text: String(result.text || ''), sessionId: result.sessionId || null, usage: result.usage || null });
    else rec.reject(new Error(`On ${worker.name}: ${String(result.error || 'the run failed').slice(0, 2000)}`));
    return { ok: true };
  }
}
