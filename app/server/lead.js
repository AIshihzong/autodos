// The dev lead: sits between the agents and the person. Agents' questions, open review findings and
// failures come to the lead first; it settles the technical ones itself and only hands the person
// what is genuinely theirs to decide (what they get, money, accounts, irreversible steps outside the repo).
import fs from 'node:fs';
import path from 'node:path';
import { runtimes, resolveRuntime } from './runtimes.js';
import { memoryBlock } from './quality.js';
import { now } from './store.js';

export const LEAD_ROUNDS = 3; // per todo: after this many lead turns the person decides
const FILE_CAP = 14_000;
const TOTAL_CAP = 45_000;

/** The project's background files (project.knowledge: files or folders of .md/.txt), read and capped. */
export function knowledgeFiles(project) {
  const out = [];
  for (const raw of project?.knowledge || []) {
    let p = String(raw || '').trim().replace(/^~(?=\/)/, process.env.HOME || '~');
    if (!p) continue;
    if (!path.isAbsolute(p) && project.path) p = path.join(project.path, p); // a path from autodos.json is relative to the repository
    try {
      const st = fs.statSync(p);
      if (st.isDirectory()) {
        for (const f of fs.readdirSync(p).sort()) if (/\.(md|txt)$/i.test(f)) out.push(path.join(p, f));
      } else out.push(p);
    } catch {}
  }
  return out;
}

export function knowledgeBlock(project, cap = TOTAL_CAP) {
  let left = cap;
  const parts = [];
  for (const f of knowledgeFiles(project)) {
    if (left <= 0) break;
    let text = '';
    try {
      text = fs.readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    const take = text.slice(0, Math.min(FILE_CAP, left));
    left -= take.length;
    parts.push(`### ${path.basename(f)}${take.length < text.length ? ' (shortened)' : ''}\n${take}`);
  }
  return parts.length ? `Project background (from the project's knowledge files; facts about the product, people and history):\n\n${parts.join('\n\n')}` : '';
}

/** One line for agent prompts: where the background is, so they read what they need. */
export function knowledgePointer(project) {
  const files = knowledgeFiles(project);
  return files.length ? `Background about this project (product, people, decisions so far) is in: ${files.join(', ')}. Read what is relevant before deciding something the task leaves open.` : '';
}

function extractJson(text) {
  const s = text.indexOf('{');
  const e = text.lastIndexOf('}');
  if (s < 0 || e < s) return null;
  try {
    return JSON.parse(text.slice(s, e + 1));
  } catch {
    return null;
  }
}

const zh = (s) => /[一-鿿]/.test(s || '');

export class Lead {
  constructor(store, runner) {
    this.store = store;
    this.runner = runner;
  }

  enabled() {
    return this.store.data.settings.leadFirst !== false;
  }

  /** Should the lead look at this gate before the person sees it? */
  wants(t, phase) {
    if (!this.enabled() || t.leadPending) return false;
    if ((t.leadRounds || 0) >= LEAD_ROUNDS) return false;
    if (phase === 'asking') return !!t.question;
    if (phase === 'failed') return !!t.error && !t.budgetStop && !/^Stopped/.test(t.error);
    if (phase === 'review') {
      if (t.autoAccepting) return false;
      const open = (t.review?.findings || []).filter((f) => f.severity !== 'low').length;
      return open > 0 || t.checks?.passed === false;
    }
    return false;
  }

  /** Runs in the background; the todo shows "the lead is on it" until it returns. */
  async triage(t, phase, from) {
    const token = (t.leadPending = { phase, at: now() });
    t.stage = 'lead';
    this.store.changed();
    let decision = null;
    try {
      decision = await this.#ask(t, phase);
    } catch (e) {
      decision = { action: 'escalate', why: `the lead could not look at it (${String(e.message).slice(0, 120)})` };
    }
    // The person (or anything else) moved the todo meanwhile: their move wins.
    if (t.leadPending !== token || t.phase !== phase) return;
    t.leadPending = null;
    t.stage = null;
    t.leadRounds = (t.leadRounds || 0) + 1;
    const act = decision?.action;
    const msg = String(decision?.message || '').trim();
    const project = this.store.project(t.projectId);
    if (decision?.remember && project && String(decision.remember).trim()) {
      project.memory ||= { decisions: [], declined: [] };
      const text = String(decision.remember).trim().slice(0, 300);
      if (!project.memory.decisions.some((d) => d.text === text)) project.memory.decisions.push({ text, at: now(), by: 'lead' });
    }
    if (act === 'move' && msg) {
      const target = this.store.data.projects.find((p) => p.name === String(decision.project || '').trim());
      if (target && target.id !== t.projectId) {
        try {
          await this.runner.moveTo(t, target);
          this.runner.leadReply(t, msg, phase);
          return;
        } catch {}
      }
    }
    const resolves = { asking: ['answer'], review: ['revise'], failed: ['retry', 'revise'] }[phase] || [];
    if (resolves.includes(act) && msg) {
      this.runner.leadReply(t, msg, phase);
      return;
    }
    // Hand it to the person, in plain words.
    const client = String(decision?.client || '').trim();
    const options = Array.isArray(decision?.options) ? decision.options.map(String).filter(Boolean).slice(0, 4) : [];
    if (phase === 'asking' && client) t.question = { ...t.question, text: client, options: options.length ? options : t.question?.options || [], original: t.question?.text };
    const note = client || msg || decision?.why;
    if (note) this.runner.addMessage(t, 'lead', note, { kind: 'lead-escalate' });
    this.runner.emit('phase', t, from);
    this.store.changed();
  }

  async #ask(t, phase) {
    const d = this.store.data;
    const runtimeId = resolveRuntime(d.settings.leadRuntime || d.settings.chiefRuntime);
    const project = this.store.project(t.projectId);
    const cn = zh(t.title + ' ' + (t.description || ''));
    const agent = this.store.agent(t.agentId);
    const recent = t.messages
      .filter((m) => !m.hidden)
      .slice(-6)
      .map((m) => `[${m.role}${m.kind ? '/' + m.kind : ''}] ${String(m.text).slice(0, 1500)}`)
      .join('\n\n');
    let situation = '';
    if (phase === 'asking') situation = `The agent stopped with a question:\n${t.question?.text || ''}\nOptions:\n${(t.question?.options || []).map((o) => `- ${o}`).join('\n') || '(none)'}`;
    else if (phase === 'review') {
      const f = (t.review?.findings || []).filter((x) => x.severity !== 'low');
      situation = `The change is at review. Checks: ${t.checks ? (t.checks.passed ? 'passed' : 'FAILED') : 'none'}.\n${t.checks && !t.checks.passed ? `Check output (end):\n${(t.checks.results || []).filter((r) => !r.ok).map((r) => `$ ${r.command}\n${String(r.output || '').slice(-1500)}`).join('\n')}\n` : ''}AI review (${t.review?.reviewer || '—'}): ${t.review?.summary || ''}\nOpen findings:\n${f.map((x) => `- [${x.severity}] ${x.file || ''}${x.line ? ':' + x.line : ''} ${x.title}: ${x.detail || ''}`).join('\n') || '(none)'}\nFiles changed: ${(t.files || []).slice(0, 40).join(', ')}`;
    } else situation = `The run failed:\n${String(t.error || '').slice(-2500)}`;
    const prompt = `You are the dev lead (开发主管) of a professional software team made of AI agents. The person you work for is the CLIENT: they bring ideas, problems and product decisions. They do not want to be asked about environments, repositories, branches, tools, dependencies, test setup, file layout, implementation choices, or how to read a requirement that the project background already answers. Those are yours to settle.

Hand a matter to the client ONLY when it is genuinely theirs: what the product does or looks like for its users and the choice cannot be inferred from the background or memory; spending money (paid APIs, purchases) beyond what is already agreed; accounts, passwords, keys or access only they hold; irreversible steps outside the repository (deploying, deleting real data, publishing, messaging people). When you hand it over, write ONE short question in plain, non-technical words (no file names, no jargon) with 2-4 options, and say which option you recommend.

${phase === 'asking' ? 'If you can answer the question, action "answer" with a clear instruction for the agent.' : phase === 'review' ? 'If the findings are real and fixable, action "revise" with precise instructions for the author. If a finding is wrong or not worth fixing, still use "revise" and tell the author to explain why in its summary and leave the code, so the next review sees the reasoning. Never accept or merge: that stays with the review gate.' : 'If it is a fixable technical problem (environment, dependency, flaky step, wrong command, a mistake in the change), action "retry" with instructions for the agent. Do not retry a budget stop.'} If the agent keeps hitting the same wall, escalate instead of repeating yourself.

If the todo was filed under the wrong project (for example the agent asks which repository to use and the background makes the answer clear), action "move" with "project" set to the exact project name and a "message" for the agent; it restarts there.

Projects on this board (the todo is in: ${project ? project.name : 'none'}):
${this.store.data.projects.map((p) => `- ${p.name}: ${p.path}${p.baseBranch ? ` (base ${p.baseBranch})` : ''}${knowledgeFiles(p).length ? ` · background: ${knowledgeFiles(p).map((f) => path.basename(f)).join(', ')}` : ''}`).join('\n')}

Team member on this todo: ${agent ? `${agent.name} (${agent.role})` : '—'}
Todo #${t.number}: ${t.title}
${t.description ? t.description.slice(0, 3000) : ''}

${memoryBlock(project)}

${knowledgeBlock(project)}

Recent messages on the todo:
${recent}

Situation:
${situation}

Answer with JSON only, no prose and no code fence:
{"action": "${phase === 'asking' ? 'answer' : phase === 'review' ? 'revise' : 'retry'}" | "move" | "escalate", "project": "only for move", "message": "instruction to the agent, in ${cn ? 'Chinese' : 'the task language'}", "client": "only for escalate: the plain question for the client, in ${cn ? 'Chinese' : 'their language'}", "options": ["only for escalate"], "remember": "optional: one-line technical decision worth keeping for future todos, else empty", "why": "one short reason"}`;
    const res = await runtimes[runtimeId].run({ prompt, kind: 'chief', cwd: project?.path || this.store.dir, settings: d.settings, title: t.title });
    const json = extractJson(res.text || '');
    if (!json?.action) return { action: 'escalate', why: 'no decision from the lead' };
    return json;
  }
}
