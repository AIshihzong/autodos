// The todo lifecycle: queue -> planning -> confirm -> building -> review -> done.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { id, now } from './store.js';
import { runtimes, resolveRuntime } from './runtimes.js';
import { ensureWorktree, commitAll, mergeBranch, removeWorktree, diffStat } from './git.js';

export const PHASES = ['todo', 'queued', 'planning', 'confirm', 'building', 'review', 'done', 'failed', 'closed'];
export const ACTIVE = new Set(['planning', 'building']);

export class Runner extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    this.running = new Map(); // todoId -> AbortController
    // Anything that was mid-run when the app quit goes back to the queue.
    store.update((d) => {
      for (const t of d.todos) if (ACTIVE.has(t.phase)) t.phase = 'queued';
    });
    setImmediate(() => this.pump());
  }

  setPhase(t, phase) {
    const from = t.phase;
    t.phase = phase;
    t.updatedAt = now();
    if (from !== phase) this.emit('phase', t, from);
  }

  addMessage(t, role, text, extra = {}) {
    const m = { id: id('m'), role, text, at: now(), ...extra };
    t.messages.push(m);
    t.updatedAt = now();
    return m;
  }

  // ---------- user actions ----------

  start(t, mode) {
    if (mode) t.mode = mode;
    t.error = null;
    this.setPhase(t, 'queued');
    this.store.changed();
    this.pump();
  }

  confirm(t) {
    if (t.phase !== 'confirm') throw new Error('Only a todo waiting at Confirm can be confirmed');
    t.planApproved = true;
    this.setPhase(t, 'queued');
    this.store.changed();
    this.pump();
  }

  /** A message from the person. At a gate it triggers a revision turn; otherwise it waits for the next turn. */
  reply(t, text) {
    this.addMessage(t, 'user', text, { pending: true });
    if (t.phase === 'confirm' || t.phase === 'review' || t.phase === 'failed') {
      t.revision = t.phase === 'confirm' ? 'plan' : 'build';
      this.setPhase(t, 'queued');
      this.pump();
    } else if (t.phase === 'todo' && this.store.data.settings.autoStart) {
      this.start(t);
    }
    this.store.changed();
  }

  stop(t) {
    this.running.get(t.id)?.abort();
    this.setPhase(t, 'todo');
    this.store.changed();
  }

  close(t) {
    this.running.get(t.id)?.abort();
    this.setPhase(t, 'closed');
    this.store.changed();
  }

  async complete(t, { merge = true } = {}) {
    if (ACTIVE.has(t.phase)) throw new Error("A todo that is still running can't be marked done");
    const project = this.store.project(t.projectId);
    if (merge && t.worktree && project) {
      try {
        await commitAll(t.worktree, `#${t.number} ${t.title}`);
        await mergeBranch(project.path, t.branch, `Merge #${t.number}: ${t.title}`);
        this.addMessage(t, 'system', `Merged ${t.branch} into the project's current branch.`);
        await removeWorktree(project.path, t.worktree, t.branch, true);
        t.worktree = null;
      } catch (e) {
        this.addMessage(t, 'system', `Merge failed, so the todo stays in Review. ${e.message}`, { error: true });
        this.setPhase(t, 'review');
        this.store.changed();
        throw new Error('Merge failed: ' + e.message);
      }
    } else if (!merge) {
      this.addMessage(t, 'system', 'Marked done without merging. The changes stay on their branch.');
    }
    this.setPhase(t, 'done');
    this.store.changed();
  }

  // ---------- the queue ----------

  pump() {
    const d = this.store.data;
    const limit = Math.max(1, Number(d.settings.concurrency) || 1);
    const queued = d.todos.filter((t) => t.phase === 'queued').sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    for (const t of queued) {
      if (this.running.size >= limit) break;
      this.#turn(t);
    }
  }

  async #turn(t) {
    const d = this.store.data;
    const agent = this.store.agent(t.agentId) || d.agents[0];
    const kind = t.revision === 'plan' || (t.mode === 'plan' && !t.planApproved) ? 'plan' : 'build';
    const runtimeId = resolveRuntime(agent?.runtime && agent.runtime !== 'auto' ? agent.runtime : d.settings.defaultRuntime);
    const ctrl = new AbortController();
    this.running.set(t.id, ctrl);
    this.setPhase(t, kind === 'plan' ? 'planning' : 'building');
    t.live = '';
    t.runtime = runtimeId;
    const started = Date.now();
    this.store.changed();

    const pending = t.messages.filter((m) => m.pending);
    pending.forEach((m) => delete m.pending);

    try {
      const cwd = await this.#workdir(t);
      const prompt = this.#prompt(t, agent, kind, pending, runtimeId);
      const res = await runtimes[runtimeId].run({
        prompt,
        cwd,
        kind,
        title: t.title,
        sessionId: runtimeId === 'claude' ? t.sessionId : null,
        model: agent?.model,
        signal: ctrl.signal,
        settings: d.settings,
        onText: (chunk) => {
          t.live = (t.live + chunk).slice(-20000);
          this.emit('delta', t.id, chunk);
        },
      });
      t.sessionId = res.sessionId || t.sessionId;
      t.live = '';
      this.#recordRun(t, agent, runtimeId, kind, started, res.usage, true);
      if (kind === 'plan') {
        t.plan = res.text;
        t.revision = null;
        this.addMessage(t, 'agent', res.text, { agentId: agent?.id, kind: 'plan', durationMs: Date.now() - started });
        this.setPhase(t, 'confirm');
      } else {
        t.revision = null;
        this.addMessage(t, 'agent', res.text || '(no summary)', { agentId: agent?.id, durationMs: Date.now() - started });
        const project = this.store.project(t.projectId);
        if (t.worktree && project) {
          // Commit each finished turn on the todo's branch so Review shows the real change set.
          await commitAll(t.worktree, `#${t.number} ${t.title}`).catch(() => {});
          t.diffStat = await diffStat(project.path, t.branch).catch(() => '');
        }
        this.setPhase(t, 'review');
      }
    } catch (e) {
      t.live = '';
      if (ctrl.signal.aborted) {
        this.addMessage(t, 'system', 'Stopped.');
        // stop()/close() already set the phase
      } else {
        this.#recordRun(t, agent, runtimeId, kind, started, null, false);
        t.error = e.message;
        this.addMessage(t, 'system', e.message, { error: true });
        this.setPhase(t, 'failed');
      }
    } finally {
      this.running.delete(t.id);
      this.store.changed();
      this.pump();
    }
  }

  async #workdir(t) {
    const d = this.store.data;
    const project = this.store.project(t.projectId);
    if (project && fs.existsSync(project.path)) {
      if (d.settings.useWorktrees) {
        if (t.worktree && fs.existsSync(t.worktree)) return t.worktree;
        const wt = await ensureWorktree(project.path, path.join(this.store.dir, 'worktrees', project.id), t.number).catch((e) => {
          this.addMessage(t, 'system', `Could not create a worktree, running in the project folder instead. ${e.message}`);
          return null;
        });
        if (wt) {
          t.worktree = wt.dir;
          t.branch = wt.branch;
          return wt.dir;
        }
      }
      return project.path;
    }
    const scratch = path.join(this.store.dir, 'scratch', `todo-${t.number}`);
    fs.mkdirSync(scratch, { recursive: true });
    return scratch;
  }

  #prompt(t, agent, kind, pending, runtimeId) {
    const notes = pending.map((m) => m.text).join('\n\n');
    // A resumed Claude session already remembers the conversation.
    if (t.sessionId && runtimeId === 'claude' && notes) {
      return kind === 'plan'
        ? `${notes}\n\nRevise the plan accordingly. Do not change any files yet.`
        : `${notes}\n\nMake these changes, then finish with a short summary of what you changed.`;
    }
    const who = agent ? `You are ${agent.name} on a small software team (${agent.role}).` : '';
    const task = `Task #${t.number}: ${t.title}${t.description ? `\n\n${t.description}` : ''}`;
    const history = t.messages
      .filter((m) => !pending.includes(m) && m.role !== 'system')
      .slice(-8)
      .map((m) => `${m.role === 'user' ? 'Person' : 'You'}: ${m.text}`)
      .join('\n\n');
    const parts = [who, task];
    if (history && runtimeId !== 'claude') parts.push(`Conversation so far:\n${history}`);
    if (kind === 'plan') {
      parts.push(notes ? `Feedback on the plan:\n${notes}` : '');
      parts.push('Write a short, concrete plan (numbered steps, files you expect to touch, how you will verify it). Do not change any files yet.');
    } else {
      if (t.plan && t.planApproved) parts.push(`Carry out this approved plan:\n${t.plan}`);
      if (notes) parts.push(`Notes from the person:\n${notes}`);
      parts.push('Do the work in the current directory. When finished, reply with a short summary of what you changed and how you checked it.');
    }
    return parts.filter(Boolean).join('\n\n');
  }

  #recordRun(t, agent, runtime, kind, started, usage, ok) {
    const runs = this.store.data.runs;
    runs.push({
      id: id('run'),
      todoId: t.id,
      number: t.number,
      agentId: agent?.id,
      runtime,
      kind,
      ok,
      startedAt: new Date(started).toISOString(),
      durationMs: Date.now() - started,
      inputTokens: Math.round(usage?.inputTokens || 0),
      outputTokens: Math.round(usage?.outputTokens || 0),
      costUsd: usage?.costUsd || 0,
    });
    if (runs.length > 5000) runs.splice(0, runs.length - 5000);
  }
}
