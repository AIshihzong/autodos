#!/usr/bin/env node
// Crewboard worker: runs agent turns for a Crewboard hub on this machine.
// It connects out to the hub (no open port needed), checks out each todo's branch from the
// project's shared git remote, runs Claude Code / Codex here, and pushes the branch back.
//
//   node worker/worker.js --hub https://your-hub.example --key cbk_…
//
// Needs: git with access to the project's remote, and the agent CLIs (claude, codex) logged in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimes, resolveRuntime, detectRuntimes } from '../server/runtimes.js';
import { git, commitAll } from '../server/git.js';

const safe = (s) => String(s).replace(/[^\w.-]+/g, '_').slice(0, 120);

export async function runWorker({ hub, key, dir = path.join(os.homedir(), '.crewboard-worker'), capacity = 2, signal, log = console.log } = {}) {
  hub = hub.replace(/\/$/, '');
  const running = new Map(); // jobId -> AbortController
  const call = async (p, body, timeoutMs = 35_000) => {
    const res = await fetch(hub + p, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`);
    return out;
  };

  async function checkout(job) {
    const repoDir = path.join(dir, 'repos', safe(job.repo));
    if (!fs.existsSync(repoDir)) {
      fs.mkdirSync(path.dirname(repoDir), { recursive: true });
      await git(path.dirname(repoDir), ['clone', '--quiet', job.repo, repoDir]);
    }
    await git(repoDir, ['fetch', '--quiet', 'origin', job.branch]);
    const wt = path.join(dir, 'worktrees', safe(job.repo), safe(job.branch));
    if (fs.existsSync(wt)) {
      await git(wt, ['reset', '--hard', `origin/${job.branch}`]);
      await git(wt, ['clean', '-fd']);
    } else {
      fs.mkdirSync(path.dirname(wt), { recursive: true });
      await git(repoDir, ['worktree', 'add', '-B', job.branch, wt, `origin/${job.branch}`]);
    }
    return wt;
  }

  async function execute(job) {
    const ctrl = new AbortController();
    running.set(job.id, ctrl);
    let buf = '';
    const flush = async () => {
      const text = buf;
      buf = '';
      const r = await call(`/workers/jobs/${job.id}/progress`, { text }).catch(() => ({}));
      if (r.cancel) ctrl.abort();
    };
    const ticker = setInterval(() => flush(), 1500);
    try {
      log(`#${job.todo} ${job.kind}: ${job.title}`);
      const cwd = await checkout(job);
      const rt = resolveRuntime(job.runtimeId);
      const res = await runtimes[rt].run({
        prompt: job.prompt,
        cwd,
        kind: job.kind,
        title: job.title,
        sessionId: rt === 'claude' ? job.sessionId : null,
        model: job.model,
        signal: ctrl.signal,
        settings: job.settings || {},
        onText: (c) => (buf += c),
      });
      await commitAll(cwd, `#${job.todo} ${job.title}`).catch(() => {});
      await git(cwd, ['push', '--force', 'origin', `HEAD:refs/heads/${job.branch}`]);
      clearInterval(ticker);
      await flush();
      await call(`/workers/jobs/${job.id}/done`, { ok: true, text: res.text, sessionId: res.sessionId, usage: res.usage });
      log(`#${job.todo} done`);
    } catch (e) {
      clearInterval(ticker);
      await call(`/workers/jobs/${job.id}/done`, { ok: false, error: e.message }).catch(() => {});
      log(`#${job.todo} failed: ${e.message}`);
    } finally {
      running.delete(job.id);
    }
  }

  log(`Crewboard worker connected to ${hub} (up to ${capacity} at once)`);
  let backoff = 1000;
  while (!signal?.aborted) {
    if (running.size >= capacity) {
      await new Promise((r) => setTimeout(r, 500));
      continue;
    }
    try {
      const { job } = await call('/workers/poll?wait=25000', { runtimes: detectRuntimes(), running: [...running.keys()], host: os.hostname(), version: '0.1.0' });
      backoff = 1000;
      if (job) execute(job);
    } catch (e) {
      if (signal?.aborted) break;
      log(`Hub unreachable (${e.message}); retrying in ${Math.round(backoff / 1000)}s`);
      await new Promise((r) => setTimeout(r, backoff));
      backoff = Math.min(60_000, backoff * 2);
    }
  }
  for (const c of running.values()) c.abort();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const arg = (n) => {
    const i = process.argv.indexOf(`--${n}`);
    return i > 0 ? process.argv[i + 1] : process.env[`CREWBOARD_${n.toUpperCase()}`];
  };
  const hub = arg('hub');
  const key = arg('key');
  if (!hub || !key) {
    console.error('Usage: node worker/worker.js --hub <hub url> --key <machine key> [--capacity 2]');
    process.exit(1);
  }
  const ctrl = new AbortController();
  process.on('SIGINT', () => ctrl.abort());
  process.on('SIGTERM', () => ctrl.abort());
  runWorker({ hub, key, capacity: Number(arg('capacity')) || 2, signal: ctrl.signal });
}
