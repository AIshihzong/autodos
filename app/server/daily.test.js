// The daily run retro: figures counted by code, a plain write-up in the conversation, fixable problems filed once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from './index.js';
import { newTodo } from './chief.js';
import { classifyFailure, errorFeature, fingerprint, quotaStall, dailyStats, dailyText } from './daily.js';

let srv;
let base;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'autodos-daily-'));
const call = async (method, p, body) => {
  const res = await fetch(base + '/api' + p, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};

before(async () => {
  srv = await startServer({ port: 0, dataDir: path.join(tmp, 'data') });
  base = `http://127.0.0.1:${srv.port}`;
  await call('PATCH', '/settings', { defaultRuntime: 'demo', chiefRuntime: 'demo', autoStart: false });
});
after(() => {
  srv.server.close();
  srv.server.closeAllConnections?.();
});

const H = 3600e3;
const iso = (ms) => new Date(ms).toISOString();
const MODEL_ERROR = '[claude-code:unrecognized_model] {"model":"claude-x-9-9","query_source":"sdk"}';
const LIMIT_ERROR = "You've hit your 5-hour limit · resets 7:10am (America/Los_Angeles)";

/** A day on a board with two projects: quota waits, a budget stop, failing checks, a lead's send-back, a recurring runtime error. */
function day(end) {
  const at = (hoursAgo) => iso(end - hoursAgo * H);
  const msg = (role, text, hoursAgo, extra = {}) => ({ id: `m${Math.random()}`, role, text, at: at(hoursAgo), ...extra });
  const todo = (number, projectId, messages, extra = {}) => ({ id: `t${number}`, number, title: `任务 ${number}`, description: '', labels: [], projectId, agentId: 'ag_backend', phase: 'review', messages, createdAt: at(30), updatedAt: at(1), ...extra });
  const run = (number, hoursAgo, ok, costUsd, minutes = 5) => ({ id: `r${Math.random()}`, todoId: `t${number}`, number, agentId: 'ag_backend', runtime: 'claude', kind: 'build', ok, startedAt: at(hoursAgo), durationMs: minutes * 60000, costKnown: ok, inputTokens: ok ? 1000 : 0, outputTokens: ok ? 100 : 0, costUsd });
  return {
    settings: {},
    agents: [{ id: 'ag_backend', name: 'Backend engineer', role: 'APIs, data, server logic, tests' }],
    projects: [
      { id: 'p_self', name: 'Autodos', path: '', lead: { decide: true }, leadLog: [
        { at: at(5), todo: 1, title: '任务 1', gate: 'review', decision: 'send_back', why: '评审指出的两处问题属实' },
        { at: at(4), todo: 1, title: '任务 1', gate: 'review', decision: 'approve', why: '' },
        { at: at(40), todo: 1, title: '任务 1', gate: 'review', decision: 'send_back', why: '窗口之外' },
      ] },
      { id: 'p_other', name: '别的项目', path: '' },
    ],
    todos: [
      todo(1, 'p_self', [
        msg('system', MODEL_ERROR, 20, { error: true }),
        msg('agent', '做完了', 12),
        msg('agent', '按检查结果修了', 11, { kind: 'fix' }),
        msg('system', 'codex reviewed the change: 2 open findings for you to decide.', 10, { kind: 'review', error: true }),
        msg('user', '把两处问题修掉', 5, { lead: true }),
        msg('user', '标题再大一点', 3),
        msg('system', 'It conflicts with the latest self/main. Sent back to the agent to merge self/main and resolve the conflicts.', 2, { error: true }),
      ]),
      todo(2, 'p_self', [
        msg('system', '[claude-code:unrecognized_model] {"model":"claude-x-1-2","query_source":"sdk"}', 19, { error: true }),
        msg('system', LIMIT_ERROR, 10, { error: true }),
        // waited from 10h ago until its next run 7h ago
        msg('system', `The agent's runtime is at its usage limit until ${at(7)}. It carries on by itself after that; nothing is needed from you.`, 10, { kind: 'capacity' }),
        msg('system', 'Budget reached for this run: $3.10 of $3.00, 12 of 30 min. Reply or Retry to give it another budget.', 6, { error: true, budget: true }),
      ]),
      todo(3, 'p_other', [
        msg('system', LIMIT_ERROR, 9, { error: true }),
        // overlaps the wait above (the quota is shared): 9h ago until 6.5h ago
        msg('system', `The agent's runtime is at its usage limit until ${at(6.5)}. It carries on by itself after that; nothing is needed from you.`, 9, { kind: 'capacity' }),
        msg('system', 'Checks still failing after 2 fix rounds: bash scripts/check.sh.', 4, { kind: 'checks', error: true }),
        msg('system', 'Checks still failing after 2 fix rounds: bash scripts/check.sh.', 3, { kind: 'checks', error: true }),
        msg('system', 'claude is not signed in. Run `claude login` first.', 2, { error: true }),
        msg('system', 'claude is not signed in. Run `claude login` first.', 1, { error: true }),
      ]),
      todo(4, 'p_self', [msg('system', MODEL_ERROR, 30, { error: true })], { phase: 'done', updatedAt: at(2), createdAt: at(8) }),
    ],
    runs: [run(1, 20, false, 0), run(1, 13, true, 1.5), run(2, 19, false, 0), run(2, 10, false, 0), run(2, 7, true, 2.25), run(3, 9, false, 0), run(3, 5, true, 0.75), run(9, 30, true, 9)],
    chief: [],
    topics: [],
  };
}

test('failures are sorted into the six kinds by rules, without a model', () => {
  assert.equal(classifyFailure(LIMIT_ERROR), 'quota');
  assert.equal(classifyFailure('API Error: 429 too many requests'), 'quota');
  assert.equal(classifyFailure('Budget reached for this run: $3.10 of $3.00'), 'budget');
  assert.equal(classifyFailure('anything', { budget: true }), 'budget');
  assert.equal(classifyFailure('Checks still failing after 2 fix rounds: npm test.', { kind: 'checks' }), 'checks');
  assert.equal(classifyFailure('Checks fail on top of the latest main: npm test'), 'checks');
  assert.equal(classifyFailure('codex reviewed the change: 1 open finding for you to decide.', { kind: 'review' }), 'review');
  assert.equal(classifyFailure(MODEL_ERROR), 'runtime');
  assert.equal(classifyFailure('spawn claude ENOENT'), 'runtime');
  assert.equal(classifyFailure('Could not create a worktree for this todo: branch exists'), 'runtime');
  assert.equal(classifyFailure('The agent returned nothing'), 'other');
});

test('the same problem has the same fingerprint whatever its numbers, ids, times and folders', () => {
  const a = fingerprint('runtime', 'Could not create a worktree for this todo: /Users/a/.autodos/worktrees/pr_1/todo-12 exists at 2026-11-11T10:00:00.000Z');
  const b = fingerprint('runtime', 'Could not create a worktree for this todo: /home/b/data/worktrees/pr_2/todo-97 exists at 2026-12-01T03:20:10.000Z\nmore detail');
  assert.equal(a, b);
  assert.match(a, /^rf_[0-9a-f]{10}$/);
  assert.notEqual(a, fingerprint('other', 'Could not create a worktree for this todo: /x/y/todo-12 exists at 2026-11-11T10:00:00.000Z'));
  assert.notEqual(a, fingerprint('runtime', 'spawn claude ENOENT'));
  // names in quotes (a branch, a model) do not make it a different problem
  assert.equal(fingerprint('runtime', "fatal: 'self/101-x' is already checked out at '/a/b/todo-101'"), fingerprint('runtime', "fatal: 'self/102-y' is already checked out at '/c/d/e/todo-102'"));
  assert.equal(errorFeature("You've hit your 5-hour limit · resets 7:10am (America/Los_Angeles)"), "you've hit your n-hour limit · resets n:nam (america/los_angeles)");
  assert.equal(errorFeature('Task #12 failed after 3 tries (run_0123456789)'), 'task #n failed after n tries (<id>)');
});

test('a day is counted from todos, runs and the leads’ logs', () => {
  const end = Date.parse('2026-11-12T16:00:00.000Z');
  const s = dailyStats(day(end), { end, selfId: 'p_self' });
  assert.equal(s.active, true);
  assert.equal(s.runs, 7); // the run 30 hours ago is outside
  assert.equal(s.failedRuns, 4);
  // failures: 2 model errors, 2 limits, 1 budget, 2 checks, 2 sign-in, 1 lead send-back (the open findings it ruled on are not counted twice)
  assert.deepEqual(Object.fromEntries(['quota', 'budget', 'checks', 'review', 'runtime', 'other'].map((c) => [c, s.failures[c].count])), { quota: 2, budget: 1, checks: 2, review: 1, runtime: 4, other: 0 });
  assert.equal(s.failures.total, 10);
  assert.deepEqual(s.failures.quota.todos, [2, 3]);
  // rework: 1 send-back by the lead, 1 fix round, 1 merge conflict sent back, 1 change the person asked for
  assert.deepEqual({ ...s.rework, top: undefined }, { total: 4, leadBack: 1, fixRounds: 1, mergeBack: 1, person: 1, top: undefined });
  assert.deepEqual(s.rework.top[0], { number: 1, count: 4 });
  // the quota: 10h→7h ago and 9h→6.5h ago overlap, 3.5 hours in one stretch
  assert.equal(s.stall.known, true);
  assert.equal(s.stall.ms, 3.5 * H);
  assert.equal(s.stall.stretches, 1);
  assert.deepEqual(s.stall.todos, [2, 3]);
  assert.equal(s.cost.usd, 4.5);
  assert.equal(s.cost.unpriced, 4);
  assert.deepEqual(s.cost.byProject, [{ name: 'Autodos', usd: 3.75 }, { name: '别的项目', usd: 0.75 }]);
  assert.equal(s.leads.send_back, 1);
  assert.equal(s.leads.approve, 1);
});

test('only a recurring problem in our own code counts as fixable', () => {
  const end = Date.parse('2026-11-12T16:00:00.000Z');
  const s = dailyStats(day(end), { end, selfId: 'p_self' });
  const by = (re) => s.issues.find((i) => re.test(i.sample));
  assert.deepEqual(s.issues.filter((i) => i.fixable).map((i) => i.category), ['runtime']);
  const model = by(/unrecognized_model/);
  assert.equal(model.count, 2); // two model names, one problem
  assert.deepEqual(model.todos, [1, 2]);
  assert.equal(by(/5-hour limit/).reason, 'quota');
  assert.equal(by(/Budget reached/).reason, 'budget');
  assert.equal(by(/not signed in/).reason, 'credentials');
  assert.equal(by(/Checks still failing/).reason, 'project'); // another project's own checks
  assert.equal(by(/评审指出/).reason, 'review');
  // once is not a pattern
  const d = day(end);
  d.todos[1].messages.shift();
  assert.equal(dailyStats(d, { end, selfId: 'p_self' }).issues.find((i) => /unrecognized_model/.test(i.sample)).reason, 'once');
});

test('the quota stall is read from the wait records, never guessed', () => {
  const end = Date.parse('2026-11-12T16:00:00.000Z');
  const at = (h) => iso(end - h * H);
  const since = end - 24 * H;
  // the limit was hit, but nothing recorded a wait: no figure
  const bare = { todos: [{ id: 't1', number: 1, messages: [{ role: 'system', error: true, text: LIMIT_ERROR, at: at(3) }] }], runs: [] };
  assert.deepEqual(quotaStall(bare, since, end, 1), { known: false, ms: 0, stretches: 0, waits: 0, todos: [] });
  assert.match(dailyText(dailyStats({ ...bare, projects: [] }, { end }), undefined, true), /三、额度停摆时长：暂无记录/);
  // no limit and no record: nothing stalled
  assert.equal(quotaStall({ todos: [], runs: [] }, since, end, 0).known, true);
  // the runtime-wide pause that the quota keeper records (hitAt, until) is read the same way, and joins a todo's own wait
  const kept = {
    quota: { claude: { hitAt: at(5), until: end - 3 * H, open: false } },
    todos: [{ id: 't1', number: 1, messages: [{ role: 'system', kind: 'capacity', text: `The agent's runtime is at its usage limit, which resets at ${at(3)}. This goes on by itself then; nothing is needed from you.`, at: at(4) }] }],
    runs: [{ todoId: 't1', startedAt: at(2.9) }],
  };
  const k = quotaStall(kept, since, end, 1);
  assert.equal(k.ms, 2 * H);
  assert.equal(k.stretches, 1);
  // a wait that is still on counts up to now; one from before the window only for its part inside
  const on = { todos: [{ id: 't1', number: 1, messages: [{ role: 'system', kind: 'capacity', text: `…until ${iso(end + 2 * H)}.`, at: at(1) }, { role: 'system', kind: 'capacity', text: `…trying again at ${at(23)} (attempt 1 of 5)`, at: at(26) }] }], runs: [] };
  assert.equal(quotaStall(on, since, end, 1).ms, 2 * H);
});

test('the write-up names all four figures in plain words', () => {
  const end = Date.parse('2026-11-12T16:00:00.000Z');
  const s = dailyStats(day(end), { end, selfId: 'p_self' });
  const cn = dailyText(s, { created: [{ number: 140, issue: s.issues.find((i) => i.fixable) }], existing: [], deferred: 0, project: 'Autodos' }, true);
  assert.match(cn, /一、失败原因：共 10 次/);
  assert.match(cn, /- 额度上限：2 次（#2、#3）/);
  assert.match(cn, /- 预算停止：1 次/);
  assert.match(cn, /- 测试失败：2 次/);
  assert.match(cn, /- 评审打回：1 次/);
  assert.match(cn, /- 运行时或环境错误：4 次/);
  assert.match(cn, /二、返工次数：4 次/);
  assert.match(cn, /三、额度停摆时长：3 小时 30 分钟/);
  assert.match(cn, /四、估算花费：\$4\.50/);
  assert.match(cn, /能自己修的问题：1 个\n- 新建任务 #140：\[claude-code:unrecognized_model\]/);
  assert.match(cn, /只建不开工，等主管按额度安排/);
  assert.match(cn, /- 额度上限（2 次）：共用额度用完了/);
  assert.match(cn, /缺登录或凭证，只有你能提供/);
  const en = dailyText(s, { created: [], existing: [{ number: 140, issue: s.issues.find((i) => i.fixable) }], deferred: 0, project: 'Autodos' }, false);
  assert.match(en, /1\. Why runs failed: 10 times/);
  assert.match(en, /3\. Time stalled on the usage quota: 3 h 30 min/);
  assert.match(en, /4\. Estimated cost: \$4\.50/);
  assert.match(en, /Already filed as #140, not filed again/);
});

test('asking for a retro posts it in the Autodos conversation and files each fixable problem once, unstarted', async () => {
  const end = Date.now();
  const seed = day(end);
  srv.store.update((d) => {
    d.projects.push(...seed.projects);
    d.todos.push(...seed.todos);
    d.runs.push(...seed.runs);
    d.topics.push({ id: 'tp_else', title: '别的事', archived: false, createdAt: iso(end), updatedAt: iso(end) }, { id: 'tp_self', title: 'Autodos 的事', projectId: 'p_self', archived: false, createdAt: iso(end - H), updatedAt: iso(end - H) });
    d.chief.push({ id: 'c0', role: 'user', text: '记录一个问题', at: iso(end - H), topicId: 'tp_self' });
  });
  const todosBefore = srv.store.data.todos.length;

  const first = await call('POST', '/retro/daily', {});
  assert.equal(first.status, 200);
  assert.equal(first.body.posted, true);
  assert.equal(first.body.topicId, 'tp_self'); // the Autodos project's own conversation, not the newest one
  const said = srv.store.data.chief.find((m) => m.id === first.body.messageId);
  assert.equal(said.role, 'chief');
  assert.equal(said.topicId, 'tp_self');
  for (const part of [/一、失败原因：共 \d+ 次/, /二、返工次数：\d+ 次/, /三、额度停摆时长：3 小时 30 分钟/, /四、估算花费：\$4\.50/]) assert.match(said.text, part);

  // the one fixable problem is a todo in the Autodos project, carrying its fingerprint, and nothing started it
  assert.equal(first.body.filed.created.length, 1);
  assert.equal(srv.store.data.todos.length, todosBefore + 1);
  const t = srv.store.todo(first.body.filed.created[0].number);
  assert.equal(t.projectId, 'p_self');
  assert.equal(t.phase, 'todo');
  assert.equal(t.retroKey, first.body.filed.created[0].fingerprint);
  assert.ok(t.description.includes(`问题指纹：${t.retroKey}`));
  assert.ok(t.labels.includes('retro'));
  assert.ok(said.text.includes(`新建任务 #${t.number}`));
  assert.equal(srv.runner.busy(t), false);
  assert.equal(srv.store.data.runs.filter((r) => r.todoId === t.id).length, 0);

  // again: the same problem is not filed twice, the retro points at the todo that exists
  const second = await call('POST', '/retro/daily', {});
  assert.equal(second.body.filed.created.length, 0);
  assert.deepEqual(second.body.filed.existing, [{ number: t.number, fingerprint: t.retroKey }]);
  assert.equal(srv.store.data.todos.length, todosBefore + 1);
  assert.match(second.body.text, new RegExp(`已有任务 #${t.number}，不重复建`));

  // a todo that lost the field is still recognised by the fingerprint written in it
  delete t.retroKey;
  assert.equal((await call('POST', '/retro/daily', {})).body.filed.created.length, 0);
  // once that todo is finished and the problem is still there, it is a new problem to look at
  t.phase = 'done';
  const third = await call('POST', '/retro/daily', {});
  assert.equal(third.body.filed.created.length, 1);
  assert.notEqual(third.body.filed.created[0].number, t.number);
  srv.store.todo(third.body.filed.created[0].number).phase = 'closed';

  // the figures alone, without posting anything
  const posts = srv.store.data.chief.length;
  const peek = await call('GET', '/retro/daily');
  assert.equal(peek.body.failures.quota.count, 2);
  assert.equal(srv.store.data.chief.length, posts);
  // the weekly retro's figures are still where they were
  assert.equal((await call('GET', '/retro?days=7')).body.days, 7);
});

test('“每日复盘” in the conversation answers there with the retro, and is not taken for a schedule', async () => {
  const rules = srv.store.data.rules.length;
  const todos = srv.store.data.todos.length;
  await call('POST', '/chief', { text: '每日复盘', topicId: 'tp_else' });
  const last = srv.store.data.chief.at(-1);
  assert.equal(last.role, 'chief');
  assert.equal(last.topicId, 'tp_else');
  assert.match(last.text, /^运行复盘 · /);
  assert.match(last.text, /四、估算花费/);
  assert.equal(srv.store.data.rules.length, rules);
  // the fixable problem's todo was closed above, so this retro files it anew; nothing else is created
  assert.equal(srv.store.data.todos.length, todos + 1);
  srv.store.data.todos.at(-1).phase = 'closed';
});

test('it writes itself once a day from the set hour on, and stays quiet on a day without activity', () => {
  const d = srv.store.data;
  const at = (h, m = 0) => {
    const x = new Date();
    x.setHours(h, m, 0, 0);
    return x;
  };
  delete d.dailyRetro;
  d.settings.dailyRetroHour = 8;
  assert.equal(srv.daily.tick(at(7, 59)), null); // not yet
  // the hour has come, with the seeded day behind it: posted, in a conversation of the Autodos project
  d.settings.dailyRetroHour = 0;
  const posts = d.chief.length;
  const seen = srv.daily.tick(new Date());
  assert.equal(seen.posted, true);
  assert.equal(d.chief.length, posts + 1);
  assert.equal(d.topics.find((t) => t.id === d.chief.at(-1).topicId).projectId, 'p_self');
  assert.match(d.chief.at(-1).text, /一、失败原因/);
  d.todos.at(-1).phase = 'closed';
  assert.ok(d.dailyRetro.day);
  // the same day again: nothing
  assert.equal(srv.daily.tick(new Date()), null);
  assert.equal(srv.daily.tick(at(23, 59)), null);
  assert.equal(d.chief.length, posts + 1);

  // a day on which nothing happened: skipped, and not tried again that day
  const quiet = new Date(Date.now() + 40 * 86400e3);
  quiet.setHours(9, 0, 0, 0);
  const skipped = srv.daily.tick(quiet);
  assert.equal(skipped.posted, false);
  assert.equal(skipped.skipped, 'no activity');
  assert.equal(d.chief.length, posts + 1);
  assert.equal(srv.daily.tick(new Date(quiet.getTime() + 60000)), null);
  // asked by hand on such a day, it still answers
  const asked = srv.daily.run({ manual: true, end: quiet.getTime() });
  assert.equal(asked.posted, true);
  assert.match(asked.text, /没有可复盘的内容/);

  // switched off: never
  delete d.dailyRetro;
  d.settings.dailyRetro = false;
  assert.equal(srv.daily.tick(at(23, 59)), null);
  delete d.settings.dailyRetro;
});

test('without an Autodos project the retro is still written, and says no todos were filed', () => {
  const dir = path.join(tmp, 'lone');
  fs.mkdirSync(dir, { recursive: true });
  const end = Date.now();
  const seed = day(end);
  seed.projects[0].name = '我的产品';
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ ...seed, settings: { defaultRuntime: 'demo', chiefRuntime: 'demo' }, rules: [], sources: [], events: [], channels: [] }));
  return startServer({ port: 0, dataDir: dir }).then((lone) => {
    try {
      const n = lone.store.data.todos.length;
      const r = lone.daily.run({ manual: true, end });
      assert.equal(r.posted, true);
      assert.match(r.text, /能自己修的问题：1 个/);
      assert.match(r.text, /没有找到 Autodos 项目，所以这次没有建任务/);
      assert.equal(lone.store.data.todos.length, n);
      // told which project is Autodos, it files there
      lone.store.data.settings.dailyRetroProject = 'p_self';
      assert.equal(lone.daily.run({ manual: true, end }).filed.created.length, 1);
      assert.equal(lone.store.data.todos.at(-1).projectId, 'p_self');
      assert.equal(lone.store.data.todos.at(-1).phase, 'todo');
    } finally {
      lone.server.close();
      lone.server.closeAllConnections?.();
    }
  });
});

test('a retro files a few todos at a time', () => {
  const end = Date.parse('2026-11-12T16:00:00.000Z');
  const d = day(end);
  const more = ['spawn git ENOENT', 'Could not create a worktree for this todo: locked', 'socket hang up', 'fatal: bad object HEAD'];
  for (const text of more) for (const n of [0, 1]) d.todos[n].messages.push({ role: 'system', error: true, text, at: iso(end - H) });
  const s = dailyStats(d, { end, selfId: 'p_self' });
  assert.equal(s.issues.filter((i) => i.fixable).length, 5);
  const dir = path.join(tmp, 'many');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ ...d, settings: { defaultRuntime: 'demo', chiefRuntime: 'demo' }, rules: [], sources: [], events: [], channels: [] }));
  return startServer({ port: 0, dataDir: dir }).then((many) => {
    try {
      const r = many.daily.run({ manual: true, end });
      assert.equal(r.filed.created.length, 3);
      assert.equal(r.filed.deferred, 2);
      assert.match(r.text, /还有 2 个问题下次复盘再建/);
      // the next one files the rest and repeats none
      const next = many.daily.run({ manual: true, end });
      assert.equal(next.filed.created.length, 2);
      assert.equal(next.filed.existing.length, 3);
      assert.equal(new Set(many.store.data.todos.filter((t) => t.retroKey).map((t) => t.retroKey)).size, 5);
      assert.ok(many.store.data.todos.filter((t) => t.retroKey).every((t) => t.phase === 'todo'));
    } finally {
      many.server.close();
      many.server.closeAllConnections?.();
    }
  });
});

test('newTodo is what the retro files with: a todo it made rests at “todo”', () => {
  const t = newTodo(srv.store, { title: 'x', projectId: 'p_self' });
  assert.equal(t.phase, 'todo');
  t.phase = 'closed';
});
