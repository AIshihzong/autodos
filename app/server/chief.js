// The Lead: one standing conversation that turns requests into todos and reports back.
import { id, now } from './store.js';
import { runtimes, resolveRuntime } from './runtimes.js';

const zh = (s) => /[一-鿿]/.test(s);

const ROLE_HINTS = [
  [/devops|deploy|ci\b|pipeline|docker|domain|infra|release|server setup|部署|上线|域名|流水线|运维/i, 'devops'],
  [/front|ui\b|page|css|style|layout|mobile|button|component|theme|页面|前端|样式|界面|按钮|布局|手机/i, 'frontend'],
  [/back|api|server|database|db\b|endpoint|parse|render markdown|sort|query|auth|后端|接口|数据库|排序|解析/i, 'backend'],
];

export function pickAgent(agents, text) {
  for (const [re, key] of ROLE_HINTS) {
    if (re.test(text)) {
      const a = agents.find((x) => new RegExp(key, 'i').test(x.name + ' ' + x.role));
      if (a) return a;
    }
  }
  // Otherwise the agent with the best word overlap with its role, else the first.
  const words = new Set(text.toLowerCase().split(/\W+/).filter((w) => w.length > 3));
  let best = agents[0];
  let score = 0;
  for (const a of agents) {
    const s = a.role.toLowerCase().split(/\W+/).filter((w) => words.has(w)).length;
    if (s > score) (best = a), (score = s);
  }
  return best;
}

export function labelsFor(text) {
  const l = [];
  if (/\b(fix|bug|broken|crash|wrong|error)\b|修复|错误|崩溃|不对/i.test(text)) l.push('bug');
  else if (/deploy|ci\b|pipeline|docker|infra|部署|上线/i.test(text)) l.push('infra');
  else l.push('feature');
  if (/mobile|phone|手机|移动端/i.test(text)) l.push('mobile');
  return l;
}

/** Heuristic split used when no AI runtime is available for the Lead. */
export function splitRequest(text) {
  let clean = text.trim();
  // Drop a short lead-in such as "I want my own blog:" when a list of work follows it.
  const colon = clean.search(/[:：]/);
  if (colon > 0 && colon < 60 && /[;；\n,，]/.test(clean.slice(colon))) clean = clean.slice(colon + 1).trim();
  let items = clean
    .split(/\n+/)
    .map((s) => s.replace(/^\s*(?:[-*•]|\d+[.)、]|[一二三四五六七八九十]+[、.])\s*/, '').trim())
    .filter(Boolean);
  if (items.length === 1) {
    items = clean
      .split(/[;；]|。(?=.)|\.\s+(?=[A-Z])|,?\s+and then\s+|，然后|，再|并且/)
      .map((s) => s.trim().replace(/[。.]$/, ''))
      .filter((s) => s.length > 1);
  }
  if (!items.length) items = [clean];
  return items.slice(0, 8).map((s) => {
    const title = s.length > 90 ? s.slice(0, 87) + '…' : s;
    return { title: title.charAt(0).toUpperCase() + title.slice(1), description: s.length > 90 ? s : '' };
  });
}

function extractJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

export class Chief {
  constructor(store, runner) {
    this.store = store;
    this.runner = runner;
    this.busy = false;
    runner.on('phase', (t, from) => this.#onPhase(t, from));
  }

  say(text, extra = {}) {
    const m = { id: id('c'), role: 'chief', text, at: now(), ...extra };
    this.store.data.chief.push(m);
    if (this.store.data.chief.length > 500) this.store.data.chief.splice(0, 100);
    this.store.changed();
    return m;
  }

  async handle(text, { projectId } = {}) {
    const d = this.store.data;
    d.chief.push({ id: id('c'), role: 'user', text, at: now() });
    this.store.changed();
    const cn = zh(text);

    // A few direct commands, so you can drive the board from the conversation.
    if (/^(ship it|merge (them|all|it)|looks good|lgtm|全部合并|合并吧|上线吧|可以了)[\s.!。！]*$/i.test(text.trim())) {
      const ready = d.todos.filter((t) => t.phase === 'review');
      if (!ready.length) return this.say(cn ? '现在没有等待审核的任务。' : 'Nothing is waiting for review right now.');
      const done = [];
      for (const t of ready) {
        try {
          await this.runner.complete(t, { merge: true });
          done.push(`#${t.number}`);
        } catch (e) {
          this.say(`#${t.number}: ${e.message}`);
        }
      }
      return this.say(cn ? `✅ 已完成 ${done.join('、')}。` : `✅ Completed ${done.join(', ')}.`);
    }
    if (/^(status|progress|what'?s going on|进度|状态)\??$/i.test(text.trim())) return this.say(this.#status(cn));

    this.busy = true;
    this.store.changed();
    try {
      const plan = await this.#split(text, projectId);
      const created = plan.todos.map((p) => this.#create(p, projectId));
      const list = created.map((t) => `#${t.number} ${t.title} → ${this.store.agent(t.agentId)?.name || '—'}`).join('\n');
      const reply =
        plan.reply ||
        (created.length > 1
          ? cn
            ? `🔀 收到，我拆成了 ${created.length} 个任务并行处理：`
            : `🔀 On it. I split this into ${created.length} todos running in parallel:`
          : cn
            ? '收到，已建好任务：'
            : 'On it. Filed it as:');
      this.say(`${reply}\n${list}`, { todoIds: created.map((t) => t.id) });
    } catch (e) {
      this.say((cn ? '出错了：' : 'Something went wrong: ') + e.message, { error: true });
    } finally {
      this.busy = false;
      this.store.changed();
    }
  }

  #create(p, projectId) {
    const d = this.store.data;
    const agent = (p.agent && d.agents.find((a) => a.name.toLowerCase() === String(p.agent).toLowerCase())) || pickAgent(d.agents, `${p.title} ${p.description || ''}`);
    const t = newTodo(this.store, {
      title: p.title,
      description: p.description || '',
      labels: p.labels?.length ? p.labels : labelsFor(p.title + ' ' + (p.description || '')),
      agentId: agent?.id,
      projectId: projectId || d.projects[0]?.id || null,
      mode: d.settings.planFirst ? 'plan' : 'run',
    });
    if (d.settings.autoStart) this.runner.start(t);
    return t;
  }

  async #split(text, projectId) {
    const d = this.store.data;
    const runtimeId = resolveRuntime(d.settings.chiefRuntime);
    if (runtimeId === 'demo') return { todos: splitRequest(text) };
    const agents = d.agents.map((a) => `- ${a.name}: ${a.role}`).join('\n');
    const prompt = `You are the lead of a small software team. Turn the person's request into 1-6 independent todos that can run in parallel, and assign each to the best teammate.

Team:
${agents}

Request:
${text}

Answer with JSON only, no prose and no code fence:
{"reply": "one short sentence to the person, in the language they wrote in", "todos": [{"title": "imperative, under 80 chars", "description": "what done looks like", "agent": "exact teammate name", "labels": ["feature"|"bug"|"infra"|"docs"|...]}]}`;
    const project = this.store.project(projectId) || d.projects[0];
    try {
      const res = await runtimes[runtimeId].run({ prompt, kind: 'chief', cwd: project?.path || this.store.dir, settings: d.settings });
      const json = extractJson(res.text);
      if (json?.todos?.length) return json;
    } catch (e) {
      this.say(`(${runtimeId} could not plan this, falling back to a simple split: ${e.message.slice(0, 160)})`);
    }
    return { todos: splitRequest(text) };
  }

  #status(cn) {
    const d = this.store.data;
    const count = (ph) => d.todos.filter((t) => ph.includes(t.phase)).length;
    return cn
      ? `进行中 ${count(['queued', 'planning', 'building'])} 个，等你处理 ${count(['confirm', 'review', 'failed'])} 个，待开始 ${count(['todo'])} 个，已完成 ${count(['done'])} 个。`
      : `${count(['queued', 'planning', 'building'])} in progress, ${count(['confirm', 'review', 'failed'])} need you, ${count(['todo'])} in backlog, ${count(['done'])} done.`;
  }

  #onPhase(t, from) {
    const ref = `#${t.number} ${t.title}`;
    const cn = zh(t.title);
    if (t.phase === 'confirm') this.say(cn ? `📝 ${ref} 的计划写好了，等你确认。` : `📝 ${ref}: plan is ready for you to confirm.`, { todoIds: [t.id] });
    else if (t.phase === 'review') this.say(cn ? `✅ ${ref} 完成了，等你审核。` : `✅ ${ref} is ready for your review.`, { todoIds: [t.id] });
    else if (t.phase === 'failed') this.say(cn ? `⚠️ ${ref} 失败了：${t.error || ''}` : `⚠️ ${ref} failed: ${t.error || ''}`, { todoIds: [t.id], error: true });
    else if (t.phase === 'done' && from === 'review') {
      const open = this.store.data.todos.filter((x) => !['done', 'closed'].includes(x.phase)).length;
      if (!open) this.say(zh(t.title) ? '🚀 全部任务都完成了。' : '🚀 Everything is done.');
    }
  }
}

export function newTodo(store, fields) {
  const t = {
    id: id('t'),
    number: store.nextNumber(),
    title: fields.title?.trim() || 'Untitled',
    description: fields.description || '',
    labels: fields.labels || [],
    projectId: fields.projectId || null,
    agentId: fields.agentId || store.data.agents[0]?.id || null,
    phase: 'todo',
    mode: fields.mode || 'run',
    plan: '',
    planApproved: false,
    messages: [],
    live: '',
    createdAt: now(),
    updatedAt: now(),
    scheduleId: fields.scheduleId || null,
  };
  store.data.todos.push(t);
  store.changed();
  return t;
}
