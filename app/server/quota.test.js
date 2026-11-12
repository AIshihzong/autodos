// The subscription's usage quota: nobody is told when it runs out, work waits for the reset and goes on by itself,
// and while little is left the work closest to done goes first. `npm test`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer } from './index.js';
import { runtimes, limitEvents, detectRuntimes } from './runtimes.js';
import { parseReset, isLimitError, closeness, NEAR_DONE, UNDER_WAY, NEW, LOW_REMAINING, MAX_NEW_STARTS } from './quota.js';

let srv;
let base;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'autodos-quota-'));
const call = async (method, p, body) => {
  const res = await fetch(base + '/api' + p, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
const waitFor = async (fn, ms = 30000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out');
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const todoOf = async (n) => (await call('GET', `/todos/${n}`)).body;
const phaseOf = async (n) => (await todoOf(n)).phase;
const stateOf = async () => (await call('GET', '/state')).body;
const sh = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'pipe' }).toString();
const mkRepo = (name) => {
  const repo = path.join(tmp, name);
  fs.mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  sh(repo, 'add', '-A');
  sh(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  return repo;
};
/** Start a todo and write a file into its worktree, standing in for the agent's edit. */
const runTodo = async (projectId, title, file) => {
  const { body: t } = await call('POST', '/todos', { title, projectId, start: true });
  const wt = await waitFor(async () => (await todoOf(t.number)).worktree);
  fs.mkdirSync(path.dirname(path.join(wt, file)), { recursive: true });
  fs.writeFileSync(path.join(wt, file), 'x\n');
  return t;
};
/** What the CLI says when the limit is reached, resetting `ms` from now (the old format carries the second). */
const limitError = (ms) => `Claude AI usage limit reached|${Math.ceil((Date.now() + ms) / 1000)}`;
const leadErrors = (t) => [...t.messages, ...srv.store.data.chief].filter((m) => /could not look at this|passed this on to you|needs your decision/i.test(m.text || ''));

before(async () => {
  srv = await startServer({ port: 0, dataDir: path.join(tmp, 'data') });
  base = `http://127.0.0.1:${srv.port}`;
  await call('PATCH', '/settings', { defaultRuntime: 'demo', chiefRuntime: 'demo', concurrency: 2, reviewer: 'off' });
  srv.quota.marginMs = 0;
});
after(() => {
  srv.server.close();
  srv.server.closeAllConnections?.();
});

test('quota: the reset time is read from what the CLI says, in the time zone it names', () => {
  const at = Date.parse('2026-11-11T13:00:00Z'); // 5:00am in Los Angeles
  assert.equal(new Date(parseReset("You've hit your 5-hour limit · resets 7:10am (America/Los_Angeles)", at)).toISOString(), '2026-11-11T15:10:00.000Z');
  assert.equal(new Date(parseReset("You've hit your limit · resets 3am (America/Los_Angeles)", at)).toISOString(), '2026-11-12T11:00:00.000Z', 'a time that has passed today means tomorrow');
  assert.equal(new Date(parseReset("You've hit your weekly limit · resets Nov 14, 9pm (Asia/Shanghai)", at)).toISOString(), '2026-11-14T13:00:00.000Z');
  assert.equal(new Date(parseReset('5-hour limit reached ∙ resets 11pm (Asia/Shanghai)', at)).toISOString(), '2026-11-11T15:00:00.000Z');
  assert.equal(parseReset('Usage limit reached · resets in 2h 5m', at), at + 125 * 60_000);
  assert.equal(parseReset(`Claude AI usage limit reached|${at / 1000 + 600}`, at), at + 600_000);
  // Across the change to summer time the clock, not the offset, decides.
  assert.equal(new Date(parseReset('resets 8am (America/Los_Angeles)', Date.parse('2026-03-08T07:30:00Z'))).toISOString(), '2026-03-08T15:00:00.000Z');
  // Nothing to read, or a time that is over: the caller falls back to waiting and trying.
  assert.equal(parseReset('usage limit reached', at), null);
  assert.equal(parseReset('Claude AI usage limit reached|1762837200', at), null);
  assert.equal(parseReset('resets 7am (Not/AZone)', at) > at, true, 'an unknown zone falls back to this machine\'s clock');
  assert.ok(isLimitError("You've hit your 5-hour limit · resets 7:10am (America/Los_Angeles)"));
  assert.ok(isLimitError("You've hit your limit") && isLimitError('usage limit reached') && !isLimitError('the CLI crashed'));
  assert.equal(closeness({ reachedReview: true, begun: true }), NEAR_DONE);
  assert.equal(closeness({ begun: true }), UNDER_WAY);
  assert.equal(closeness({ worktree: '/x' }), UNDER_WAY, 'todos from before this was tracked');
  assert.equal(closeness({}), NEW);
  assert.equal(LOW_REMAINING, 0.2);
  assert.equal(MAX_NEW_STARTS, 2);
});

test('quota used up: the lead waits without a word to the customer, the board says when it resets, and everything goes on by itself after the reset', async () => {
  const repo = mkRepo('repo-quiet');
  const { body: p } = await call('POST', '/projects', { path: repo });
  await call('PATCH', `/projects/${p.id}`, { protectedPaths: ['deploy/*'], autopilot: { accept: true }, lead: { decide: true } });
  const real = srv.lead.think.bind(srv.lead);
  let calls = 0;
  let resetAt = 0;
  srv.lead.think = async (...a) => {
    if (++calls === 1) {
      const text = limitError(2500);
      resetAt = Number(text.split('|')[1]) * 1000;
      throw new Error(text);
    }
    return real(...a);
  };
  try {
    const chiefBefore = srv.store.data.chief.length;
    const a = await runTodo(p.id, 'Quiet lead', 'deploy/a.sh');
    // The lead ran into the limit at Review: it holds the gate and waits.
    const waiting = await waitFor(async () => {
      const x = await todoOf(a.number);
      return x.phase === 'review' && x.leadPending?.quota && x;
    });
    assert.equal(Date.parse(waiting.leadPending.quota), resetAt);
    assert.ok(!waiting.leadHold && !waiting.leadAsk, 'nothing was passed on to the person');
    assert.deepEqual(leadErrors(waiting), []);
    assert.equal(srv.store.data.chief.length, chiefBefore, 'no new message in the conversation with the customer');
    // The board has the one sentence to show: when the quota resets.
    const note = (await stateOf()).quota;
    assert.deepEqual(note, [{ runtime: 'demo', state: 'paused', until: new Date(resetAt).toISOString(), exact: true }]);
    // Work that comes in meanwhile queues up quietly; nothing runs and nothing fails.
    const { body: b } = await call('POST', '/todos', { title: 'Queued meanwhile', projectId: p.id, start: true });
    await sleep(400);
    const queued = await todoOf(b.number);
    assert.equal(queued.phase, 'queued');
    assert.deepEqual(queued.messages.filter((m) => m.role === 'system'), []);
    assert.equal(calls, 1, 'the lead does not try again before the reset');
    assert.ok(Date.now() < resetAt);
    // The reset: the lead looks again and accepts, the queued todo runs. Nobody did anything.
    await waitFor(async () => (await phaseOf(a.number)) === 'done');
    assert.ok(Date.now() >= resetAt);
    assert.ok(fs.existsSync(path.join(repo, 'deploy/a.sh')));
    await waitFor(async () => ['review', 'done'].includes(await phaseOf(b.number)));
    assert.deepEqual((await stateOf()).quota, []);
    assert.deepEqual(leadErrors(await todoOf(a.number)), []);
    assert.ok(!srv.store.data.chief.slice(chiefBefore).some((m) => /could not look|limit/i.test(m.text)));
  } finally {
    srv.lead.think = real;
  }
});

test('quota used up and the CLI does not say until when: the lead keeps trying with pauses and still tells the customer nothing', async () => {
  const repo = mkRepo('repo-quiet2');
  const { body: p } = await call('POST', '/projects', { path: repo });
  await call('PATCH', `/projects/${p.id}`, { protectedPaths: ['deploy/*'], autopilot: { accept: true }, lead: { decide: true } });
  const real = srv.lead.think.bind(srv.lead);
  const waits = srv.quota.waitMs;
  srv.quota.waitMs = [150, 300];
  let calls = 0;
  // More refusals than the lead's patience for other failures (3 tries): this one is never passed on.
  srv.lead.think = async (...a) => {
    if (++calls <= 5) throw new Error("You've hit your limit");
    return real(...a);
  };
  try {
    const chiefBefore = srv.store.data.chief.length;
    const a = await runTodo(p.id, 'Patient lead', 'deploy/b.sh');
    await waitFor(async () => calls >= 2);
    const note = (await stateOf()).quota[0];
    assert.ok(note && note.state === 'paused' && !note.exact && Date.parse(note.until) > Date.now() - 1000, 'the board says when the next try is');
    await waitFor(async () => (await phaseOf(a.number)) === 'done');
    assert.equal(calls, 6);
    const t = await todoOf(a.number);
    assert.deepEqual(leadErrors(t), []);
    assert.ok(!t.leadHold);
    assert.ok(!srv.store.data.chief.slice(chiefBefore).some((m) => /could not look|limit/i.test(m.text)));
  } finally {
    srv.lead.think = real;
    srv.quota.waitMs = waits;
  }
});

test('quota used up in an agent\'s run: the todo waits for the stated reset however long, without an error in its conversation', async () => {
  const repo = mkRepo('repo-agent');
  const { body: p } = await call('POST', '/projects', { path: repo });
  const real = runtimes.demo.run;
  const waits = srv.runner.capacityWaitMs;
  srv.runner.capacityWaitMs = []; // no patience at all for limits without a reset time: a stated reset does not need it
  let refuse = 2;
  let resetAt = 0;
  runtimes.demo.run = async (a) => {
    if (/Limited agent/.test(a.title) && refuse-- > 0) {
      const text = limitError(1200);
      resetAt = Number(text.split('|')[1]) * 1000;
      throw new Error(text);
    }
    return real(a);
  };
  try {
    const { body: t } = await call('POST', '/todos', { title: 'Limited agent', projectId: p.id, start: true });
    const waiting = await waitFor(async () => {
      const x = await todoOf(t.number);
      return x.capacity && x;
    });
    assert.equal(waiting.phase, 'queued');
    assert.equal(Date.parse(waiting.capacity.until), resetAt);
    assert.ok(!waiting.messages.some((m) => m.error), 'no error in the conversation');
    assert.equal((await stateOf()).quota[0]?.until, new Date(resetAt).toISOString());
    await waitFor(async () => (await phaseOf(t.number)) === 'review');
    const done = await todoOf(t.number);
    assert.equal(done.messages.filter((m) => m.kind === 'capacity').length, 2, 'it waited out two resets');
    assert.ok(!done.messages.some((m) => m.error) && !done.capacity && !done.error);
    await call('POST', `/todos/${t.number}/action`, { action: 'close' });
  } finally {
    runtimes.demo.run = real;
    srv.runner.capacityWaitMs = waits;
  }
});

test('quota used up with no reset time in an agent\'s run: the board says when the next try is, and the waiting todo can be stopped by hand', async () => {
  const real = runtimes.demo.run;
  const waits = srv.runner.capacityWaitMs;
  srv.runner.capacityWaitMs = [600];
  let refused = 0;
  runtimes.demo.run = async (a) => {
    if (/Stoppable/.test(a.title)) throw (refused++, new Error("You've hit your limit"));
    return real(a);
  };
  try {
    const { body: t } = await call('POST', '/todos', { title: 'Stoppable', start: true });
    const waiting = await waitFor(async () => {
      const x = await todoOf(t.number);
      return x.capacity && x;
    });
    assert.equal(waiting.phase, 'queued');
    const note = (await stateOf()).quota[0];
    assert.ok(note.state === 'paused' && !note.exact && note.until === waiting.capacity.until, 'the board shows the waiting line with the time of the next try');
    assert.equal((await call('POST', `/todos/${t.number}/action`, { action: 'stop' })).status, 200);
    assert.equal(await phaseOf(t.number), 'todo');
    await sleep(900); // past the pause: a stopped todo is not tried again
    assert.equal(await phaseOf(t.number), 'todo');
    assert.equal(refused, 1);
    await call('POST', `/todos/${t.number}/action`, { action: 'close' });
  } finally {
    runtimes.demo.run = real;
    srv.runner.capacityWaitMs = waits;
  }
});

test('quota running low: what only needs verification runs before anything new, nothing new starts, and at most two new todos start at once', async () => {
  const repo = mkRepo('repo-low');
  const { body: p } = await call('POST', '/projects', { path: repo });
  const order = [];
  const real = runtimes.demo.run;
  runtimes.demo.run = async (a) => (order.push(a.title), real(a));
  const reading = (utilization, ms) => limitEvents.emit('info', 'demo', { status: utilization >= 0.8 ? 'allowed_warning' : 'allowed', utilization, resetsAt: Math.ceil((Date.now() + ms) / 1000), rateLimitType: 'five_hour' });
  try {
    // One todo that has been at Review: all it still needs is a fix and its verification.
    const near = await runTodo(p.id, 'Near done', 'n.txt');
    await waitFor(async () => (await phaseOf(near.number)) === 'review');
    assert.ok((await todoOf(near.number)).reachedReview);

    // 1. The runtime reports 12% left: new work holds back, the one at verification still moves.
    reading(0.88, 60_000);
    const low = (await stateOf()).quota;
    assert.equal(low.length, 1);
    assert.equal(low[0].state, 'low');
    assert.ok(Math.abs(low[0].remaining - 0.12) < 1e-9);
    const { body: fresh } = await call('POST', '/todos', { title: 'Brand new', projectId: p.id, start: true });
    await call('POST', `/todos/${near.number}/messages`, { text: 'one small fix' });
    await waitFor(async () => (await todoOf(near.number)).messages.filter((m) => m.role === 'agent').length >= 2 && (await phaseOf(near.number)) === 'review');
    assert.equal(await phaseOf(fresh.number), 'queued', 'nothing new starts while the quota is low');
    assert.ok(!order.includes('Brand new'));
    // The runtime reports a fresh window: the new todo starts by itself.
    reading(0.05, 60_000);
    assert.deepEqual((await stateOf()).quota, []);
    await waitFor(async () => (await phaseOf(fresh.number)) === 'review');
    await call('POST', `/todos/${fresh.number}/action`, { action: 'close' });

    // 2. Both wait in the queue, the new one first in line: after the pause the one closest to done goes first.
    await call('PATCH', '/settings', { concurrency: 1 });
    srv.quota.hit('demo', limitError(1500));
    order.length = 0;
    const { body: first } = await call('POST', '/todos', { title: 'New, first in line', projectId: p.id, start: true });
    await sleep(20);
    await call('POST', `/todos/${near.number}/messages`, { text: 'another small fix' });
    assert.equal(await phaseOf(first.number), 'queued');
    assert.equal(await phaseOf(near.number), 'queued');
    await waitFor(async () => (await phaseOf(first.number)) === 'review' && (await phaseOf(near.number)) === 'review');
    assert.deepEqual(order, ['Near done', 'New, first in line']);
    await call('POST', `/todos/${first.number}/action`, { action: 'close' });
    await call('POST', `/todos/${near.number}/action`, { action: 'close' });

    // 3. Room for three, but only two may be on their first turn at the same time.
    await call('PATCH', '/settings', { concurrency: 3 });
    const three = [];
    for (const title of ['New one', 'New two', 'New three']) three.push((await call('POST', '/todos', { title, projectId: p.id, start: true })).body);
    await waitFor(async () => (await Promise.all(three.map((t) => phaseOf(t.number)))).filter((x) => x === 'building').length === 2);
    assert.equal(await phaseOf(three[2].number), 'queued');
    for (const t of three) await waitFor(async () => (await phaseOf(t.number)) === 'review');
    for (const t of three) await call('POST', `/todos/${t.number}/action`, { action: 'close' });
  } finally {
    runtimes.demo.run = real;
    await call('PATCH', '/settings', { concurrency: 2 });
  }
});

test('quota running low in one window: a roomy weekly window does not hide a nearly spent five hours', async () => {
  const reading = (type, utilization, ms) => limitEvents.emit('info', 'demo', { status: utilization >= 0.8 ? 'allowed_warning' : 'allowed', utilization, resetsAt: Math.ceil((Date.now() + ms) / 1000), rateLimitType: type });
  reading('five_hour', 0.88, 1500);
  const fiveHourEnds = srv.store.data.quota.demo.readings.five_hour.resetsAt;
  reading('seven_day', 0.1, 60_000); // the week has 90% left: this used to replace the reading above
  const low = (await stateOf()).quota;
  assert.equal(low.length, 1);
  assert.equal(low[0].state, 'low');
  assert.ok(Math.abs(low[0].remaining - 0.12) < 1e-9, 'the window with the least left is the one shown');
  assert.equal(low[0].until, new Date(fiveHourEnds).toISOString());
  const { body: t } = await call('POST', '/todos', { title: 'New while five hours are low', start: true });
  await sleep(300);
  assert.equal(await phaseOf(t.number), 'queued', 'nothing new starts');
  assert.ok(Date.now() < fiveHourEnds);
  // The five-hour window resets: by itself, without another reading, the todo starts.
  await waitFor(async () => ['building', 'review'].includes(await phaseOf(t.number)));
  assert.ok(Date.now() >= fiveHourEnds);
  assert.deepEqual((await stateOf()).quota, []);
  await waitFor(async () => ['review', 'done'].includes(await phaseOf(t.number)));
  await call('POST', `/todos/${t.number}/action`, { action: 'close' });
  // A reading from before windows were kept apart is still read, as it is.
  srv.store.data.quota.old = { reading: { at: Date.now(), status: 'allowed_warning', remaining: 0.1, resetsAt: Date.now() + 60_000 } };
  assert.equal(srv.quota.throttled('old'), 'low');
  delete srv.store.data.quota.old;
});

/** What the conversation holds for one topic: the customer's own lines and the chief's. */
const topicOf = (tp) => srv.store.data.chief.filter((m) => m.topicId === tp.id);
const waitingOf = (tp) => (srv.store.data.chiefWaiting || []).filter((x) => x.topicId === tp.id);

test('quota used up while the lead plans a request: nothing is said or filed, what the customer writes meanwhile queues up, and after the reset each is handled once, in order', async () => {
  // A stand-in for a real runtime, so the lead's planning call (not the demo's simple split) is what runs.
  detectRuntimes().push({ id: 'fake', name: 'Fake', available: true, path: null, version: 'test' });
  const prompts = [];
  let refuse = 1;
  runtimes.fake = {
    async run({ prompt }) {
      const request = prompt.match(/Request:\n(.*)/)?.[1] || '';
      prompts.push(request);
      if (refuse-- > 0) throw new Error(limitError(1500));
      return { text: JSON.stringify({ reply: `Planned: ${request}`, todos: [{ title: `Planned ${request}`, description: 'x' }] }), sessionId: null, usage: {} };
    },
  };
  srv.store.data.settings.chiefRuntime = 'fake';
  try {
    const { body: tp } = await call('POST', '/topics', { title: 'Planning under a limit' });
    const todosBefore = srv.store.data.todos.length;
    await call('POST', '/chief', { text: 'Build the first thing', topicId: tp.id });
    await waitFor(() => waitingOf(tp).length === 1);
    assert.deepEqual(topicOf(tp).map((m) => [m.role, m.text]), [['user', 'Build the first thing']], 'only the customer\'s own line');
    assert.equal(srv.store.data.todos.length, todosBefore, 'nothing was filed from a rough split');
    const note = (await stateOf()).quota.find((q) => q.runtime === 'fake');
    assert.ok(note?.state === 'paused' && note.exact, 'the board has the line with the reset time');
    // Two more while it is paused: they queue behind it, and the runtime is not even tried.
    await call('POST', '/chief', { text: 'Build the second thing', topicId: tp.id });
    await call('POST', '/chief', { text: 'Build the third thing', topicId: tp.id });
    await waitFor(() => waitingOf(tp).length === 3);
    await sleep(200);
    assert.deepEqual(prompts, ['Build the first thing']);
    assert.deepEqual(topicOf(tp).filter((m) => m.role !== 'user'), []);
    assert.equal(srv.store.data.todos.length, todosBefore);
    assert.ok(fs.readFileSync(path.join(srv.store.dir, 'db.json'), 'utf8').includes('Build the third thing') || (srv.store.flush(), fs.readFileSync(path.join(srv.store.dir, 'db.json'), 'utf8').includes('"chiefWaiting"')), 'the waiting list is kept on disk');
    // The reset: all three go through the normal planning, in the order they came, each once.
    await waitFor(() => topicOf(tp).filter((m) => m.role === 'chief').length === 3);
    await sleep(300);
    assert.deepEqual(prompts, ['Build the first thing', 'Build the first thing', 'Build the second thing', 'Build the third thing']);
    assert.deepEqual(topicOf(tp).filter((m) => m.role === 'chief').map((m) => m.text.split('\n')[0]), ['Planned: Build the first thing', 'Planned: Build the second thing', 'Planned: Build the third thing']);
    assert.equal(topicOf(tp).filter((m) => m.role === 'user').length, 3, 'the customer\'s lines are not repeated');
    const filed = srv.store.data.todos.slice(todosBefore).map((t) => t.title);
    assert.deepEqual(filed, ['Planned Build the first thing', 'Planned Build the second thing', 'Planned Build the third thing']);
    assert.deepEqual(waitingOf(tp), []);
    for (const t of srv.store.data.todos.slice(todosBefore)) await call('POST', `/todos/${t.number}/action`, { action: 'close' });
  } finally {
    srv.store.data.settings.chiefRuntime = 'demo';
    delete runtimes.fake;
    detectRuntimes().splice(detectRuntimes().findIndex((r) => r.id === 'fake'), 1);
  }
});

test('quota used up while the analyst reads a request: it is not replaced by a rough split, and goes to the analyst after the reset', async () => {
  const repo = mkRepo('repo-analyst');
  const { body: p } = await call('POST', '/projects', { path: repo });
  const project = srv.store.project(p.id);
  project.analyst = true;
  const waits = srv.quota.waitMs;
  srv.quota.waitMs = [400];
  let calls = 0;
  // No reset time in what the runtime says, twice: it keeps waiting, still without a word.
  srv.chief.analyze = async () => {
    if (++calls <= 2) throw new Error("You've hit your 5-hour limit");
    return JSON.stringify({ reply: '这是小改，已经直接开工。', small: true, requirement: null, todos: [{ title: 'Fix the typo the analyst found', description: 'z' }] });
  };
  const mine = () => srv.store.data.todos.filter((t) => t.projectId === p.id);
  try {
    const { body: tp } = await call('POST', '/topics', { title: 'Analyst under a limit' });
    await call('POST', '/chief', { text: 'Fix the typo; tidy the footer', projectId: p.id, topicId: tp.id });
    await waitFor(() => calls >= 2 && waitingOf(tp).length === 1);
    assert.deepEqual(topicOf(tp).map((m) => m.role), ['user']);
    assert.deepEqual(mine(), [], 'the simple split would have filed two todos here');
    assert.equal((srv.store.data.requirements || []).filter((r) => r.topicId === tp.id).length, 0);
    await waitFor(() => topicOf(tp).some((m) => m.role === 'chief'));
    await sleep(600);
    assert.equal(calls, 3);
    assert.deepEqual(topicOf(tp).filter((m) => m.role === 'chief').map((m) => m.text.split('\n')[0]), ['这是小改，已经直接开工。']);
    assert.deepEqual(mine().map((t) => t.title), ['Fix the typo the analyst found']);
    assert.deepEqual(waitingOf(tp), []);
    // Any other failure keeps its old way: a note and the simple split.
    srv.chief.analyze = async () => {
      throw new Error('the CLI crashed');
    };
    await call('POST', '/chief', { text: 'Add a sitemap', projectId: p.id, topicId: tp.id });
    await waitFor(() => mine().some((t) => /sitemap/i.test(t.title)));
    assert.ok(srv.store.data.chief.some((m) => /could not answer as the analyst.*the CLI crashed/.test(m.text)));
    for (const t of mine()) await call('POST', `/todos/${t.number}/action`, { action: 'close' });
  } finally {
    srv.chief.analyze = null;
    project.analyst = false;
    srv.quota.waitMs = waits;
  }
});
