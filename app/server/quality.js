// Quality gates that run between an agent's build turn and the person's Review:
// project checks (with fix-until-green), an independent AI review, and project memory for prompts.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { childEnv } from './runtimes.js';

/** Suggest check commands from the files a project has. Nothing runs until the person saves them. */
export function detectChecks(dir) {
  const out = [];
  const has = (f) => fs.existsSync(path.join(dir, f));
  if (has('package.json')) {
    let scripts = {};
    try {
      scripts = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts || {};
    } catch {}
    const pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lockb') || has('bun.lock') ? 'bun' : 'npm';
    for (const s of ['typecheck', 'lint', 'test']) {
      if (!scripts[s] || /no test specified/.test(scripts[s])) continue;
      out.push(pm === 'npm' ? (s === 'test' ? 'npm test' : `npm run ${s}`) : `${pm} ${s}`);
    }
  }
  if (has('Cargo.toml')) out.push('cargo test');
  if (has('go.mod')) out.push('go test ./...');
  if (has('pytest.ini') || has('pyproject.toml') || has('setup.cfg')) out.push('pytest -q');
  return out;
}

/** Run one shell command in dir; resolves with its result, never rejects (except when stopped). */
export function runCheck(dir, command, { signal, timeoutMs = 10 * 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Stopped'));
    const started = Date.now();
    const child = spawn('/bin/sh', ['-c', command], { cwd: dir, env: { ...childEnv(), CI: '1', FORCE_COLOR: '0' }, detached: true });
    let output = '';
    const keep = (d) => (output = (output + d.toString()).slice(-6000));
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    // Kill the whole process group, so test runners' children go too.
    const kill = () => {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {}
    };
    const timer = setTimeout(() => {
      output += `\n(timed out after ${Math.round(timeoutMs / 1000)}s)`;
      kill();
    }, timeoutMs);
    const onAbort = () => kill();
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ command, ok: false, code: -1, durationMs: Date.now() - started, output: e.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) return reject(new Error('Stopped'));
      resolve({ command, ok: code === 0, code, durationMs: Date.now() - started, output: output.trim() });
    });
  });
}

export async function runChecks(dir, commands, opts) {
  const results = [];
  for (const c of commands) results.push(await runCheck(dir, c, opts));
  return results;
}

export function fixPrompt(results) {
  const failed = results.filter((r) => !r.ok);
  return [
    'The project checks failed after your change. Fix the code so they pass.',
    'Do not skip, delete or weaken tests, assertions, lint rules or timeouts to make them pass; if a check itself is wrong, say so in your summary instead.',
    ...failed.map((r) => `$ ${r.command}  (exit ${r.code})\n${r.output.slice(-3000)}`),
    'When finished, reply with a short summary of what you fixed.',
  ].join('\n\n');
}

export function reviewPrompt(t, diff) {
  return `You are reviewing a change another engineer made for this task. You did not write it.

Task #${t.number}: ${t.title}${t.description ? `\n${t.description}` : ''}

Look for real defects only: wrong behaviour, crashes, security holes, data loss, race conditions, missing pieces of the task, and tests that were weakened. Skip style. Read the files in the current directory for context if you need to. Do not change any files.

Answer with JSON only, no prose and no code fence:
{"summary": "one sentence verdict, in the task's language", "findings": [{"severity": "high"|"medium"|"low", "file": "path", "line": 0, "title": "what is wrong", "detail": "concrete scenario and consequence", "fix": "auto" if the fix is obvious and safe, otherwise "ask"}]}

The change (unified diff):
${diff.slice(0, 60_000)}`;
}

export function parseReview(text) {
  const s = text.indexOf('{');
  const e = text.lastIndexOf('}');
  if (s < 0 || e < s) return null;
  try {
    const j = JSON.parse(text.slice(s, e + 1));
    const sev = new Set(['high', 'medium', 'low']);
    return {
      summary: String(j.summary || ''),
      findings: (Array.isArray(j.findings) ? j.findings : [])
        .filter((f) => f && f.title)
        .slice(0, 20)
        .map((f) => ({
          severity: sev.has(f.severity) ? f.severity : 'medium',
          file: String(f.file || ''),
          line: Number(f.line) || 0,
          title: String(f.title),
          detail: String(f.detail || ''),
          fix: f.fix === 'auto' ? 'auto' : 'ask',
        })),
    };
  } catch {
    return null;
  }
}

export function reviewFixPrompt(findings) {
  return [
    'An independent reviewer found these problems in your change. Fix them, then reply with a short summary of what you changed:',
    ...findings.map((f, i) => `${i + 1}. [${f.severity}] ${f.file}${f.line ? ':' + f.line : ''} ${f.title}\n${f.detail}`),
  ].join('\n\n');
}

/** Project memory: what the person decided and what they declined, injected into every prompt. */
export function memoryBlock(project) {
  const m = project?.memory;
  if (!m || (!m.decisions?.length && !m.declined?.length)) return '';
  const parts = [];
  if (m.decisions?.length) parts.push(`Decisions the person has made for this project (follow them, don't ask again):\n${m.decisions.map((x) => `- ${x.text}`).join('\n')}`);
  if (m.declined?.length) parts.push(`Things the person declined (don't propose or do them):\n${m.declined.map((x) => `- ${x.text}`).join('\n')}`);
  return parts.join('\n\n');
}
