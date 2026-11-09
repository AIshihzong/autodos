// End-to-end checks of the server with the simulated runtime: `npm test`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer } from './index.js';
import { splitRequest, labelsFor } from './chief.js';

let srv;
let base;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crewboard-test-'));

const call = async (method, p, body, headers = {}) => {
  const res = await fetch(base + '/api' + p, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
};
const waitFor = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('timed out');
};
const phaseOf = async (n) => (await call('GET', `/todos/${n}`)).body.phase;

before(async () => {
  srv = await startServer({ port: 0, dataDir: path.join(tmp, 'data') });
  base = `http://127.0.0.1:${srv.port}`;
  await call('PATCH', '/settings', { defaultRuntime: 'demo', chiefRuntime: 'demo', concurrency: 2 });
});
after(() => {
  srv.server.close();
  srv.server.closeAllConnections?.();
});

test('splits a request into separate todos', () => {
  assert.deepEqual(
    splitRequest('My blog: build the pages; render Markdown; deploy it').map((x) => x.title),
    ['Build the pages', 'Render Markdown', 'Deploy it'],
  );
  assert.equal(splitRequest('- one thing\n- another thing').length, 2);
  assert.deepEqual(labelsFor('Fix code overflow on mobile'), ['bug', 'mobile']);
});

test('refuses cross-site writes', async () => {
  const r = await call('POST', '/todos', { title: 'x' }, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  const r2 = await fetch(base + '/api/todos', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"title":"x"}' });
  assert.equal(r2.status, 415);
});

test('lead files and runs todos, which reach review', async () => {
  await call('POST', '/chief', { text: 'Add a settings page; fix the login API' });
  const todos = await waitFor(async () => {
    const s = (await call('GET', '/state')).body;
    return s.todos.length >= 2 && s.todos;
  });
  const agents = new Set(todos.map((t) => t.agentId));
  assert.equal(agents.size, 2, 'work is spread across agents by role');
  for (const t of todos) await waitFor(async () => (await phaseOf(t.number)) === 'review');
  const s = (await call('GET', '/state')).body;
  assert.ok(s.runs.length >= 2);
  assert.ok(s.chief.some((m) => m.text.includes('ready for your review')));
});

test('plan-first todo stops at confirm, then builds after confirmation', async () => {
  const { body: t } = await call('POST', '/todos', { title: 'Plan me', mode: 'plan', start: true });
  await waitFor(async () => (await phaseOf(t.number)) === 'confirm');
  await call('POST', `/todos/${t.number}/messages`, { text: 'Also add a test' });
  await waitFor(async () => (await phaseOf(t.number)) === 'confirm'); // revised plan comes back to the gate
  await call('POST', `/todos/${t.number}/action`, { action: 'confirm' });
  await waitFor(async () => (await phaseOf(t.number)) === 'review');
  await call('POST', `/todos/${t.number}/action`, { action: 'done' });
  assert.equal(await phaseOf(t.number), 'done');
});

test('git project: todo runs in its own worktree and Done merges it', async () => {
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  const g = (...a) => execFileSync('git', a, { cwd: repo }).toString().trim();
  g('init', '-q');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a');
  g('add', '.');
  g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
  const { body: project } = await call('POST', '/projects', { path: repo });
  assert.equal(project.git, true);
  const { body: t } = await call('POST', '/todos', { title: 'Add b', projectId: project.id, start: true });
  await waitFor(async () => (await call('GET', `/todos/${t.number}`)).body.worktree);
  const wt = (await call('GET', `/todos/${t.number}`)).body.worktree;
  fs.writeFileSync(path.join(wt, 'b.txt'), 'b'); // stand-in for the agent's edit
  await waitFor(async () => (await phaseOf(t.number)) === 'review');
  const r = await call('POST', `/todos/${t.number}/action`, { action: 'done' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(fs.existsSync(path.join(repo, 'b.txt')), 'change merged into the main checkout');
  assert.ok(!fs.existsSync(wt), 'worktree cleaned up');
});

test('dragging a running todo to Done is refused', async () => {
  const { body: t } = await call('POST', '/todos', { title: 'Long one', start: true });
  await waitFor(async () => ['building'].includes(await phaseOf(t.number)));
  const r = await call('POST', `/todos/${t.number}/action`, { action: 'phase', phase: 'done' });
  assert.equal(r.status, 400);
  // Nor can it be pushed to Review or started a second time while it runs.
  assert.equal((await call('POST', `/todos/${t.number}/action`, { action: 'phase', phase: 'review' })).status, 400);
  assert.equal((await call('POST', `/todos/${t.number}/action`, { action: 'start' })).status, 400);
  assert.equal(srv.runner.running.size <= 2, true);
  await call('POST', `/todos/${t.number}/action`, { action: 'stop' });
  assert.equal(await phaseOf(t.number), 'todo');
});

test('API refuses unexpected Host headers (DNS rebinding)', async () => {
  const http = await import('node:http');
  const status = await new Promise((ok) =>
    http.get({ host: '127.0.0.1', port: srv.port, path: '/api/state', headers: { Host: 'attacker.example' } }, (r) => (r.resume(), ok(r.statusCode))),
  );
  assert.equal(status, 403);
});

test("Done never aborts a merge the person already has in progress", async () => {
  const repo = path.join(tmp, 'repo2');
  fs.mkdirSync(repo);
  const g = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, stdio: 'pipe' }).toString().trim();
  g('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'f.txt'), 'base\n');
  g('add', '.');
  g('commit', '-qm', 'init');
  const { body: project } = await call('POST', '/projects', { path: repo });
  const { body: t } = await call('POST', '/todos', { title: 'Touch g', projectId: project.id, start: true });
  await waitFor(async () => (await phaseOf(t.number)) === 'review');
  // The person starts their own conflicting merge in the main checkout.
  g('checkout', '-qb', 'side');
  fs.writeFileSync(path.join(repo, 'f.txt'), 'side\n');
  g('commit', '-qam', 'side');
  g('checkout', '-q', 'main');
  fs.writeFileSync(path.join(repo, 'f.txt'), 'main\n');
  g('commit', '-qam', 'main');
  try {
    g('merge', 'side');
  } catch {}
  assert.ok(fs.existsSync(path.join(repo, '.git', 'MERGE_HEAD')));
  const r = await call('POST', `/todos/${t.number}/action`, { action: 'done' });
  assert.equal(r.status, 400);
  assert.ok(fs.existsSync(path.join(repo, '.git', 'MERGE_HEAD')), "the person's merge is left alone");
  assert.equal(await phaseOf(t.number), 'review');
});

test('a todo with unmerged worktree changes is not silently marked done outside Review', async () => {
  const { body: project } = (await call('GET', '/state')).body.projects.find((p) => p.path.endsWith('repo')) ? { body: (await call('GET', '/state')).body.projects.find((p) => p.path.endsWith('repo')) } : {};
  const { body: t } = await call('POST', '/todos', { title: 'Stop me', projectId: project.id, start: true });
  await waitFor(async () => (await call('GET', `/todos/${t.number}`)).body.worktree);
  await call('POST', `/todos/${t.number}/action`, { action: 'stop' });
  await waitFor(async () => !srv.runner.running.has(t.id));
  const r = await call('POST', `/todos/${t.number}/action`, { action: 'phase', phase: 'done' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Review/);
  const r2 = await call('POST', `/todos/${t.number}/action`, { action: 'done', merge: false });
  assert.equal(r2.status, 200);
});
