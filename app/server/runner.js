// The todo lifecycle: queue -> planning -> confirm -> building -> review -> done.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { id, now } from './store.js';
import { runtimes, resolveRuntime, detectRuntimes } from './runtimes.js';
import { runChecks, fixPrompt, reviewPrompt, parseReview, reviewFixPrompt, memoryBlock } from './quality.js';
import { ensureWorktree, commitAll, mergeBranch, removeWorktree, diffStat, diffText } from './git.js';

export const PHASES = ['todo', 'queued', 'planning', 'confirm', 'building', 'review', 'done', 'failed', 'closed'];
export const ACTIVE = new Set(['planning', 'building']);

export class Runner extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    this.running = new Map(); // todoId -> AbortController
    // Anything that was mid-run when the app quit goes back to the queue.
    store.update((d) => {
      for (const t of d.todos) {
        if (ACTIVE.has(t.phase)) t.phase = 'queued';
        delete t.completing;
      }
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

  /** True while an agent turn for this todo is in flight (including one that is still shutting down). */
  busy(t) {
    return this.running.has(t.id) || t.phase === 'queued' || !!t.completing;
  }

  start(t, mode) {
    if (this.busy(t)) throw new Error('This todo is already queued or running');
    if (mode) t.mode = mode;
    t.error = null;
    t.budgetFrom = now();
    this.setPhase(t, 'queued');
    this.store.changed();
    this.pump();
  }

  confirm(t) {
    if (t.phase !== 'confirm' || this.busy(t)) throw new Error('Only a todo waiting at Confirm can be confirmed');
    t.planApproved = true;
    t.budgetFrom = now();
    this.setPhase(t, 'queued');
    this.store.changed();
    this.pump();
  }

  /** A message from the person. At a gate it triggers a revision turn; otherwise it waits for the next turn. */
  reply(t, text) {
    this.addMessage(t, 'user', text, { pending: true });
    if (!this.busy(t) && (t.phase === 'confirm' || t.phase === 'review' || t.phase === 'failed')) {
      t.revision = t.phase === 'confirm' ? 'plan' : 'build';
      t.budgetFrom = now();
      this.setPhase(t, 'queued');
      this.pump();
    } else if (!this.busy(t) && t.phase === 'todo' && this.store.data.settings.autoStart) {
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

  /** Manual phase change from the board. Only resting phases can be set by hand. */
  move(t, phase) {
    if (this.busy(t)) throw new Error("A todo that is queued or running can't be moved; stop it first");
    if (!['todo', 'confirm', 'review', 'failed', 'closed'].includes(phase)) throw new Error(`Can't move a todo to ${phase} by hand`);
    if (phase === 'confirm' && !t.plan) throw new Error('This todo has no plan to confirm');
    this.setPhase(t, phase);
    this.store.changed();
  }

  async complete(t, { merge = true } = {}) {
    if (this.busy(t)) throw new Error("A todo that is queued or running can't be marked done; stop it first");
    const project = this.store.project(t.projectId);
    // Only a todo whose latest turn finished and is waiting at Review has a change set worth merging.
    const willMerge = merge && t.worktree && project;
    // Merging is only safe once the latest turn finished and its result waits at Review.
    if (willMerge && t.phase !== 'review') throw new Error('Only a todo at Review can be merged. Run it to Review first, or choose Done without merging.');
    t.completing = true;
    if (willMerge) {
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
      } finally {
        t.completing = false;
      }
    } else if (!merge) {
      this.addMessage(t, 'system', 'Marked done without merging. The changes stay on their branch.');
    }
    t.completing = false;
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
      if (this.running.has(t.id)) continue; // previous turn still shutting down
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

    const stopped = () => {
      if (ctrl.signal.aborted) throw new Error('Stopped');
    };
    try {
      const cwd = await this.#workdir(t);
      stopped();
      this.#armBudget(t, ctrl);
      const prompt = this.#prompt(t, agent, kind, pending, runtimeId);
      const res = await this.#agentTurn(t, { agent, runtimeId, kind, prompt, cwd, ctrl });
      t.revision = null;
      if (kind === 'plan') {
        t.plan = res.text;
        this.addMessage(t, 'agent', res.text, { agentId: agent?.id, kind: 'plan', durationMs: Date.now() - started });
        this.setPhase(t, 'confirm');
      } else {
        this.addMessage(t, 'agent', res.text || '(no summary)', { agentId: agent?.id, durationMs: Date.now() - started });
        await this.#qualityGates(t, { agent, runtimeId, cwd, ctrl });
        const project = this.store.project(t.projectId);
        stopped();
        if (t.worktree && project) {
          // Commit each finished turn on the todo's branch so Review shows the real change set.
          await commitAll(t.worktree, `#${t.number} ${t.title}`).catch(() => {});
          t.diffStat = await diffStat(project.path, t.branch).catch(() => '');
          t.diff = await diffText(project.path, t.branch).catch(() => '');
        }
        stopped();
        this.setPhase(t, 'review');
      }
    } catch (e) {
      t.live = '';
      t.stage = null;
      if (ctrl.overBudget) {
        t.error = ctrl.overBudget;
        this.addMessage(t, 'system', ctrl.overBudget, { error: true, budget: true });
        this.setPhase(t, 'failed');
      } else if (ctrl.signal.aborted) {
        this.addMessage(t, 'system', 'Stopped.');
        // stop()/close() already set the phase
      } else {
        this.#recordRun(t, agent, ctrl.lastRuntime || runtimeId, kind, ctrl.lastStart || started, null, false);
        t.error = e.message;
        this.addMessage(t, 'system', e.message, { error: true });
        this.setPhase(t, 'failed');
      }
    } finally {
      clearTimeout(ctrl.budgetTimer);
      t.stage = null;
      if (this.running.get(t.id) === ctrl) this.running.delete(t.id);
      // A reply sent while a stopped turn was still shutting down: run it now that the todo is free.
      if (t.phase === 'todo' && t.messages.some((m) => m.pending) && d.settings.autoStart) this.setPhase(t, 'queued');
      this.store.changed();
      this.pump();
    }
  }

  /** One call to an agent runtime: streams output, records usage, enforces the budget afterwards. */
  async #agentTurn(t, { agent, runtimeId, kind, prompt, cwd, ctrl, fresh = false, label }) {
    const d = this.store.data;
    const started = Date.now();
    ctrl.lastStart = started;
    ctrl.lastRuntime = runtimeId;
    t.live = '';
    const res = await runtimes[runtimeId].run({
      prompt,
      cwd,
      kind,
      title: t.title,
      sessionId: runtimeId === 'claude' && !fresh ? t.sessionId : null,
      model: kind === 'review' ? '' : agent?.model,
      signal: ctrl.signal,
      settings: d.settings,
      onText: (chunk) => {
        t.live = (t.live + chunk).slice(-20000);
        this.emit('delta', t.id, chunk);
      },
    });
    if (ctrl.signal.aborted) throw new Error('Stopped');
    if (!fresh) t.sessionId = res.sessionId || t.sessionId;
    t.live = '';
    this.#recordRun(t, label ? { id: label } : agent, runtimeId, kind, started, res.usage, true);
    this.#checkBudget(t, ctrl);
    return res;
  }

  /** Spend on this todo since the person last started it. */
  spent(t) {
    const from = Date.parse(t.budgetFrom || t.createdAt);
    const runs = this.store.data.runs.filter((r) => r.todoId === t.id && Date.parse(r.startedAt) >= from);
    return { usd: runs.reduce((s, r) => s + (r.costUsd || 0), 0), ms: runs.reduce((s, r) => s + r.durationMs, 0) };
  }

  #budgetMessage(t) {
    const s = this.store.data.settings;
    const sp = this.spent(t);
    return `Budget reached for this run: $${sp.usd.toFixed(2)} of $${Number(s.budgetUsd).toFixed(2)}, ${Math.round(sp.ms / 60000)} of ${s.budgetMinutes} min. Reply or Retry to give it another budget.`;
  }

  #checkBudget(t, ctrl) {
    const s = this.store.data.settings;
    const sp = this.spent(t);
    if ((s.budgetUsd > 0 && sp.usd > s.budgetUsd) || (s.budgetMinutes > 0 && sp.ms > s.budgetMinutes * 60000)) {
      ctrl.overBudget = this.#budgetMessage(t);
      throw new Error(ctrl.overBudget);
    }
  }

  /** Abort the running turn when the time budget runs out mid-turn. */
  #armBudget(t, ctrl) {
    const s = this.store.data.settings;
    if (!(s.budgetMinutes > 0)) return;
    const left = s.budgetMinutes * 60000 - this.spent(t).ms;
    clearTimeout(ctrl.budgetTimer);
    ctrl.budgetTimer = setTimeout(() => {
      ctrl.overBudget = this.#budgetMessage(t);
      ctrl.abort();
    }, Math.max(1000, left));
  }

  #reviewer(builder) {
    const s = this.store.data.settings;
    if (!s.reviewer || s.reviewer === 'off') return null;
    if (s.reviewer !== 'auto') return resolveRuntime(s.reviewer);
    if (builder === 'demo') return 'demo';
    // Prefer a different agent than the one that wrote the change.
    const other = detectRuntimes().find((r) => r.available && r.id !== 'demo' && r.id !== builder);
    return other ? other.id : builder;
  }

  /** Checks until green, then an independent review, before the person sees the change. */
  async #qualityGates(t, { agent, runtimeId, cwd, ctrl }) {
    const d = this.store.data;
    const s = d.settings;
    const project = this.store.project(t.projectId);
    const commands = (project?.checks || []).filter(Boolean);
    const stage = (x) => {
      t.stage = x;
      this.store.changed();
    };
    t.checks = null;
    t.review = null;

    const verify = async (maxFixes) => {
      stage('verifying');
      let results = await runChecks(cwd, commands, { signal: ctrl.signal });
      let fixes = 0;
      while (results.some((r) => !r.ok) && fixes < maxFixes) {
        fixes++;
        stage('fixing');
        const res = await this.#agentTurn(t, { agent, runtimeId, kind: 'build', prompt: fixPrompt(results), cwd, ctrl });
        this.addMessage(t, 'agent', res.text || '(no summary)', { agentId: agent?.id, kind: 'fix' });
        stage('verifying');
        results = await runChecks(cwd, commands, { signal: ctrl.signal });
      }
      const passed = results.every((r) => r.ok);
      t.checks = { results, passed, fixes, at: now() };
      this.addMessage(
        t,
        'system',
        passed ? `Checks passed (${results.length}/${results.length})${fixes ? ` after ${fixes} fix round${fixes > 1 ? 's' : ''}` : ''}.` : `Checks still failing after ${fixes} fix round${fixes === 1 ? '' : 's'}: ${results.filter((r) => !r.ok).map((r) => r.command).join(', ')}.`,
        { kind: 'checks', error: !passed },
      );
    };

    if (s.verify !== false && commands.length) await verify(Math.max(0, Number(s.verifyAttempts) || 0));

    const reviewer = this.#reviewer(runtimeId);
    if (reviewer) {
      let diff = '';
      if (t.worktree && project) {
        await commitAll(t.worktree, `#${t.number} ${t.title}`).catch(() => {});
        diff = await diffText(project.path, t.branch).catch(() => '');
      }
      if (!diff && reviewer !== 'demo') {
        this.addMessage(t, 'system', 'Skipped the AI review: there is no git diff to review (no project, a plain folder, or no changes).', { kind: 'review' });
      } else {
        stage('reviewing');
        const res = await this.#agentTurn(t, { agent, runtimeId: reviewer, kind: 'review', prompt: reviewPrompt(t, diff || '(no changes)'), cwd, ctrl, fresh: true, label: `reviewer:${reviewer}` });
        const parsed = parseReview(res.text) || { summary: res.text.slice(0, 600), findings: [] };
        const auto = s.reviewAutoFix !== false ? parsed.findings.filter((f) => f.fix === 'auto' && f.severity !== 'low') : [];
        if (auto.length) {
          stage('fixing');
          const fix = await this.#agentTurn(t, { agent, runtimeId, kind: 'build', prompt: reviewFixPrompt(auto), cwd, ctrl });
          this.addMessage(t, 'agent', fix.text || '(no summary)', { agentId: agent?.id, kind: 'fix' });
          auto.forEach((f) => (f.fixed = true));
          if (s.verify !== false && commands.length) await verify(1);
        }
        t.review = { reviewer, summary: parsed.summary, findings: parsed.findings, at: now() };
        const open = parsed.findings.filter((f) => !f.fixed && f.severity !== 'low').length;
        this.addMessage(
          t,
          'system',
          `${reviewer} reviewed the change: ${parsed.findings.length} finding${parsed.findings.length === 1 ? '' : 's'}${auto.length ? `, ${auto.length} fixed automatically` : ''}${open ? `, ${open} for you to decide` : ''}.`,
          { kind: 'review', error: open > 0 },
        );
      }
    }
    t.stage = null;
  }

  async #workdir(t) {
    const d = this.store.data;
    const project = this.store.project(t.projectId);
    if (project && fs.existsSync(project.path)) {
      if (d.settings.useWorktrees) {
        if (t.worktree && fs.existsSync(t.worktree)) return t.worktree;
        // A failure here stops the todo: falling back to the main checkout would let parallel todos collide there.
        const wt = await ensureWorktree(project.path, path.join(this.store.dir, 'worktrees', project.id), t.number).catch((e) => {
          throw new Error(`Could not create a worktree for this todo: ${e.message}. Fix it, or turn off worktrees in Settings to edit the project folder directly.`);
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
    const parts = [who, task, memoryBlock(this.store.project(t.projectId))];
    if (history && runtimeId !== 'claude') parts.push(`Conversation so far:\n${history}`);
    if (kind === 'plan') {
      parts.push(notes ? `Feedback on the plan:\n${notes}` : '');
      parts.push('Write a short, concrete plan (numbered steps, files you expect to touch, how you will verify it). Do not change any files yet.');
    } else {
      if (t.plan && t.planApproved) parts.push(`Carry out this approved plan:\n${t.plan}`);
      if (notes) parts.push(`Notes from the person:\n${notes}`);
      parts.push(
        'Do the work in the current directory. If the request leaves something open, pick a sensible default instead of stopping to ask. When finished, reply in the language the task is written in with: a short summary of what you changed, how you checked it, and any assumptions you made that the person may want to change.',
      );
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
