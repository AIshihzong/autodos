// Work written outside the working directory a todo was given. An agent that builds in ~/projects/new
// while its worktree stays empty has delivered nothing: the change set, the checks and the review all look
// at the worktree. So as each turn ends, code looks for what was written elsewhere while it ran: the paths
// the agent's own tool calls and commands name, and what changed in the project's main checkout and in the
// other projects on the board. Temp folders, caches and Autodos's own state do not count.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git } from './git.js';

const MAX_HITS = 40;
const SKIP = new Set(['node_modules', '.git', '.autodos', 'dist', 'build', '.next', 'target', '.venv', 'venv', '__pycache__', '.cache', '.DS_Store']);

const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
const within = (root, p) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
const skipped = (p) => p.split(path.sep).some((seg) => SKIP.has(seg));

/** Places where writing is nobody's delivery: temp folders, tool caches and settings, Autodos's own data. */
export function ignoredRoots(storeDir) {
  const home = os.homedir();
  return [
    os.tmpdir(),
    '/tmp',
    '/private/tmp',
    '/var/folders',
    '/private/var/folders',
    '/dev',
    '/proc',
    ...['Library', '.cache', '.npm', '.pnpm-store', '.yarn', '.bun', '.cargo', '.rustup', '.gradle', '.m2', '.claude', '.claude.json', '.codex', '.config', '.local', '.autodos', '.crewboard'].map((x) => path.join(home, x)),
    storeDir,
  ]
    .filter(Boolean)
    .map(real);
}

const WRITERS = /^(Write|Edit|MultiEdit|NotebookEdit)$/;

/** Absolute paths this turn's tool calls name: files the edit tools wrote, and every path a shell command mentions. */
export function toolPaths(tools = [], cwd = process.cwd()) {
  const home = os.homedir();
  const out = new Set();
  const add = (p) => {
    let s = String(p || '').trim();
    if (!s) return;
    if (s === '~' || s.startsWith('~/')) s = path.join(home, s.slice(1));
    if (!path.isAbsolute(s)) return;
    out.add(path.resolve(s).replace(/[.,:]+$/, ''));
  };
  for (const tool of tools) {
    const input = tool?.input || {};
    if (WRITERS.test(tool?.name || '')) {
      const p = input.file_path || input.notebook_path || input.path;
      if (p) add(path.isAbsolute(String(p)) || String(p).startsWith('~') ? p : path.join(cwd, String(p)));
    } else if (typeof input.command === 'string') {
      const cmd = input.command.replace(/\$\{?HOME\}?/g, home);
      for (const m of cmd.matchAll(/(?:^|[\s"'=(<>|;&:])((?:~\/|\/)[^\s"'`;|&<>()$*?{}\\]*|~(?=$|[\s"';|&)]))/g)) add(m[1]);
    }
  }
  return [...out];
}

/** Files under dir changed at or after `since`, a bounded walk. */
function recent(dir, since, { depth = 5, budget = { left: 4000 } } = {}) {
  const out = [];
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (budget.left-- <= 0) break;
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (depth > 0) out.push(...recent(p, since, { depth: depth - 1, budget }));
    } else if (e.isFile() && mtime(p) >= since) out.push(p);
  }
  return out;
}

const mtime = (p) => {
  try {
    return fs.statSync(p).mtimeMs;
  } catch {
    return -1;
  }
};

/** What changed in a project folder since then. A git checkout answers by itself (and leaves out what merges brought in). */
async function changedIn(dir, since) {
  const status = await git(dir, ['status', '--porcelain', '-z', '-uall']).catch(() => null);
  if (status === null) return recent(dir, since);
  const top = await git(dir, ['rev-parse', '--show-toplevel']).catch(() => dir);
  return status
    .split('\0')
    .map((l) => l.match(/^[ MADRCTU?!]{1,2} (.+)$/s)?.[1]) // "XY path"; the helper trims the first entry's leading blank
    .filter(Boolean)
    .map((f) => path.join(top, f))
    .filter((p) => within(dir, p) && !skipped(path.relative(dir, p)) && mtime(p) >= since);
}

/**
 * What this turn wrote outside its working directory.
 *   cwd      the working directory the todo was given
 *   tools    the turn's tool calls ({ name, input }), where the runtime reports them
 *   dirs     folders watched whatever the tool calls say: the project's main checkout, the board's other projects
 *   since    when the turn started (ms); older writes are not this turn's
 *   carried  paths an earlier turn's tool calls wrote outside and that were not moved back yet
 *   floor    nothing older than this counts at all (the todo's move to this project, see Runner.transfer)
 * Returns [{ path, source: 'tool' | 'scan' }], tool-call paths first.
 */
export async function outsideWrites({ cwd, tools = [], dirs = [], since = 0, ignore = [], carried = [], floor = 0 }) {
  const home = real(cwd);
  const watched = [...new Set(dirs.filter(Boolean).map(real))].filter((d) => !within(d, home) && !within(home, d) && fs.existsSync(d));
  const from = Math.max(since, floor) - 1000; // file times are coarse
  const hits = new Map();
  const hit = (p, source) => !hits.has(p) && hits.size < MAX_HITS && hits.set(p, { path: p, source });
  const mine = (p) => !within(home, p) && !skipped(p) && (watched.some((d) => within(d, p)) || !ignore.some((r) => within(r, p)));
  // Folders a command names are only searched when they are a place of their own, not a parent of everything.
  const broad = (p) => within(p, home) || within(p, real(os.homedir())) || ignore.some((r) => within(p, r)) || watched.some((d) => within(p, d) && p !== d);

  for (const raw of toolPaths(tools, cwd)) {
    const p = real(raw);
    if (!mine(p)) continue;
    let st;
    try {
      st = fs.statSync(p);
    } catch {
      continue; // named, never written (or already moved away)
    }
    if (st.isFile() && st.mtimeMs >= from) hit(p, 'tool');
    else if (st.isDirectory() && !broad(p)) for (const f of recent(p, from, { depth: 4 })) mine(f) && hit(f, 'tool');
  }
  // Still lying where an earlier turn put it: asked to be moved back, and it was not.
  for (const c of carried) {
    const p = real(c.path || c);
    if (mine(p) && mtime(p) >= Math.max(floor - 1000, 0)) hit(p, 'tool');
  }
  for (const d of watched) for (const f of await changedIn(d, from)) hit(real(f), 'scan');
  return [...hits.values()];
}

const zh = (s) => /[一-鿿]/.test(String(s || ''));
const listed = (paths, n = 15) => [...paths.slice(0, n).map((x) => `- ${x.path}`), ...(paths.length > n ? [`- … (+${paths.length - n})`] : [])].join('\n');

/** One line for system messages and gate reasons. */
export const outsideLine = (t) => {
  const paths = t.outside?.paths || [];
  return `it wrote outside its working directory (${paths.slice(0, 3).map((x) => x.path).join(', ')}${paths.length > 3 ? `, +${paths.length - 3} more` : ''})`;
};

/** What the agent is told every turn: where it works, as an absolute path. */
export function workdirLine(cwd) {
  if (!cwd) return '';
  return `Your working directory is ${cwd} (it is the current directory). Everything this task creates or changes belongs inside it. Do not write the work anywhere else: not in the project's main checkout, not in another project's folder, not in a new folder under the home directory. Files written outside it are not part of what you deliver, and you will be asked to move them back.`;
}

/** The instruction to bring stray work home, written by code. */
export function moveBackText(t, cwd = t.outside?.cwd || t.worktree || '') {
  const paths = t.outside?.paths || [];
  if (!paths.length) return '';
  if (zh(t.title + (t.description || ''))) {
    return `上一轮有文件写到了分配的工作目录之外：\n${listed(paths)}\n\n这个任务的工作目录是 ${cwd}。请把其中属于这个任务的成果搬进工作目录（用移动，不要只复制；原位置不要留下副本），保持相对结构合理，然后在工作目录里重新验证。不属于这个任务的文件不要动，并在总结里说明是哪些。之后所有改动都只写在工作目录里。`;
  }
  return `The last turn left files outside the working directory this task was given:\n${listed(paths)}\n\nThis task's working directory is ${cwd}. Move what belongs to this task into the working directory (move, do not just copy: leave no copy behind where it was), in a sensible place there, and verify it again from inside the working directory. Leave alone anything that is not this task's work, and say in your summary which files those are. From now on write only inside the working directory.`;
}
