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
export const toolPaths = (tools = [], cwd = process.cwd()) => toolNames(tools, cwd).map((x) => x.path);

/**
 * The same, with how each path was named: `edit` for a file an edit tool wrote (the agent's own write, no doubt),
 * `shell` for a path that merely appears in a command (it may have been read, listed or searched).
 */
export function toolNames(tools = [], cwd = process.cwd()) {
  const home = os.homedir();
  const out = new Map();
  let via = 'shell';
  const add = (p) => {
    let s = String(p || '').trim();
    if (!s) return;
    if (s === '~' || s.startsWith('~/')) s = path.join(home, s.slice(1));
    if (!path.isAbsolute(s)) return;
    const full = path.resolve(s.replace(/[.,:]+$/, ''));
    if (out.get(full) !== 'edit') out.set(full, via);
  };
  for (const tool of tools) {
    const input = tool?.input || {};
    via = WRITERS.test(tool?.name || '') ? 'edit' : 'shell';
    if (via === 'edit') {
      const p = input.file_path || input.notebook_path || input.path;
      if (p) add(path.isAbsolute(String(p)) || String(p).startsWith('~') ? p : path.join(cwd, String(p)));
    } else if (typeof input.command === 'string') {
      const cmd = input.command.replace(/\$\{?HOME\}?/g, home);
      for (const m of cmd.matchAll(/(?:^|[\s"'=(<>|;&:])((?:~\/|\/)[^\s"'`;|&<>()$*?{}\\]*|~(?=$|[\s"';|&)]))/g)) add(m[1]);
      // Relative paths that climb out (../new, a/../../x) are read from the turn's working directory. `cd` is not
      // followed: a folder a command changes into is a folder it names, and is looked into like any other.
      for (const m of cmd.matchAll(/(?:^|[\s"'=(<>|;&:])((?:\.\.\/|(?:[^\s"'`;|&<>()$*?{}\\\/~]+\/)+\.\.\/)[^\s"'`;|&<>()$*?{}\\]*)/g)) add(path.resolve(cwd, m[1]));
    }
  }
  return [...out].map(([p, how]) => ({ path: p, via: how }));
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
/** When the file came to be; -1 where the filesystem does not say (then it is never taken for new). */
const born = (p) => {
  try {
    return fs.statSync(p).birthtimeMs || -1;
  } catch {
    return -1;
  }
};

/** What changed in a project folder since then. A git checkout answers by itself (and leaves out what merges brought in). */
async function changedIn(dir, since, exact = since) {
  const status = await git(dir, ['status', '--porcelain', '-z', '-uall']).catch(() => null);
  if (status === null) return recent(dir, since).map((p) => ({ path: p }));
  const top = await git(dir, ['rev-parse', '--show-toplevel']).catch(() => dir);
  const here = (f) => path.join(top, f);
  const ok = (p) => within(dir, p) && !skipped(path.relative(dir, p));
  const open = status
    .split('\0')
    .map((l) => l.match(/^[ MADRCTU?!]{1,2} (.+)$/s)?.[1]) // "XY path"; the helper trims the first entry's leading blank
    .filter(Boolean)
    .map(here)
    .filter((p) => ok(p) && mtime(p) >= since);
  // Written and committed straight away leaves a clean status: the commits made on the checked-out branch since
  // then say it. Only that branch's own commits (first parent, no merges): what a merge brought in was reviewed elsewhere.
  // Commit times are whole seconds, so the file's own time settles it: a commit from the second before the turn does not count.
  const log = await git(dir, ['log', '--first-parent', '--no-merges', `--since=${new Date(exact - 2000).toISOString()}`, '--name-only', '--pretty=format:', '-z', 'HEAD']).catch(() => '');
  const committed = [...new Set(log.split(/[\0\n]/).map((f) => f.trim()).filter(Boolean))].map(here).filter((p) => ok(p) && mtime(p) >= exact && !open.includes(p));
  return [...open.map((p) => ({ path: p })), ...committed.map((p) => ({ path: p, committed: true }))];
}

/**
 * What this turn wrote outside its working directory.
 *   cwd      the working directory the todo was given
 *   tools    the turn's tool calls ({ name, input }), where the runtime reports them
 *   dirs     folders watched whatever the tool calls say: the project's main checkout, the board's other projects
 *   since    when the turn started (ms); older writes are not this turn's
 *   carried  what earlier turns left outside and that still lies there ({ path, source }); kept, with its source,
 *            for as long as the file is where it was
 *   shallow  folders (the one the project lives in) looked at one level deep for entries that are new this turn,
 *            and two levels into neighbours that changed this turn
 *   floor    nothing older than this counts at all (the todo's move to this project, see Runner.transfer)
 * Returns [{ path, source }], the agent's own writes first:
 *   'tool'  the agent wrote it, no doubt: an edit tool's file, or a file a shell command names that did not exist
 *           before this turn. These have to be moved back before the change can be accepted.
 *   'scan'  it changed while the turn ran, in a watched folder or at a path a command merely mentions (cat, ls):
 *           it may be someone else's. A hint for the lead, nothing more.
 */
export async function outsideWrites({ cwd, tools = [], dirs = [], since = 0, ignore = [], carried = [], floor = 0, shallow = [] }) {
  const home = real(cwd);
  const watched = [...new Set(dirs.filter(Boolean).map(real))].filter((d) => !within(d, home) && !within(home, d) && fs.existsSync(d));
  const from = Math.max(since, floor) - 1000; // file times are coarse
  const hits = new Map();
  // The stronger evidence wins: a path seen changing that a tool call also wrote is the agent's.
  const hit = (p, source, extra = {}) => {
    if (hits.has(p)) return void (source === 'tool' && (hits.get(p).source = 'tool'));
    if (hits.size < MAX_HITS) hits.set(p, { path: p, source, ...extra });
  };
  // Right beside the working directory counts even inside an excluded place: a worktree's neighbours live in Autodos's
  // own data folder, and `../new` from a worktree is as much a stray as ~/projects/new.
  const beside = path.dirname(home);
  const mine = (p) => !within(home, p) && !skipped(p) && (watched.some((d) => within(d, p)) || within(beside, p) || !ignore.some((r) => within(r, p)));
  // Folders a command names are only searched when they are a place of their own, not a parent of everything.
  const broad = (p) => within(p, home) || within(p, real(os.homedir())) || ignore.some((r) => within(p, r)) || watched.some((d) => within(p, d) && p !== d);
  // A path in a shell command proves a write only when the file is new this turn; one that was there before was perhaps only read.
  const shell = (f) => hit(f, born(f) >= from ? 'tool' : 'scan');

  for (const { path: raw, via } of toolNames(tools, cwd)) {
    const p = real(raw);
    if (!mine(p)) continue;
    let st;
    try {
      st = fs.statSync(p);
    } catch {
      continue; // named, never written (or already moved away)
    }
    if (st.isFile() && st.mtimeMs >= from) via === 'edit' ? hit(p, 'tool') : shell(p);
    else if (st.isDirectory() && !broad(p)) for (const f of recent(p, from, { depth: 4 })) mine(f) && shell(f);
  }
  // Still lying where an earlier turn left it: reported until it is moved or removed, as what it was found as.
  for (const c of carried) {
    const p = real(c.path || c);
    if (mine(p) && mtime(p) >= Math.max(floor - 1000, 0)) hit(p, c.source === 'scan' ? 'scan' : 'tool', c.committed ? { committed: true } : {});
  }
  for (const d of watched) for (const f of await changedIn(d, from, Math.max(since, floor))) hit(real(f.path), 'scan', f.committed ? { committed: true } : {});
  // Not every write shows in a tool call (Codex reports none; a script can write anywhere). The usual place is next
  // to the project (~/projects/new beside ~/projects/app): whatever is new there this turn, one level deep, is a
  // hint; and a neighbour folder that changed this turn is looked into two levels down for files new this turn.
  const budget = { left: 2000 };
  for (const parent of [...new Set(shallow.filter(Boolean).map(real))]) {
    if (parent === path.parse(parent).root || ignore.some((r) => within(r, parent))) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(parent, { withFileTypes: true });
    } catch {}
    for (const e of entries.slice(0, 2000)) {
      const p = path.join(parent, e.name);
      if (SKIP.has(e.name) || within(p, home) || watched.some((d) => within(p, d) || within(d, p)) || ignore.some((r) => within(r, p) || within(p, r))) continue;
      if (born(p) >= from) hit(p, 'scan');
      else if (e.isDirectory() && mtime(p) >= from) for (const f of recent(p, from, { depth: 2, budget })) !ignore.some((r) => within(r, f)) && born(f) >= from && hit(f, 'scan');
    }
  }
  return [...hits.values()].sort((x, y) => (x.source === 'tool' ? 0 : 1) - (y.source === 'tool' ? 0 : 1));
}

const zh = (s) => /[一-鿿]/.test(String(s || ''));
const listed = (paths, n = 15) => [...paths.slice(0, n).map((x) => `- ${x.path}`), ...(paths.length > n ? [`- … (+${paths.length - n})`] : [])].join('\n');

/** One line for system messages and gate reasons. */
export const outsideLine = (t) => {
  const paths = t.outside?.paths || [];
  return `it wrote outside its working directory (${paths.slice(0, 3).map((x) => x.path).join(', ')}${paths.length > 3 ? `, +${paths.length - 3} more` : ''})`;
};

/** What the agent is told every turn: where it works. On another machine the path is that machine's, so it is not spelled out. */
export function workdirLine(cwd, { remote = false } = {}) {
  const rest = "Everything this task creates or changes belongs inside it. Do not write the work anywhere else: not in the project's main checkout, not in another project's folder, not in a new folder under the home directory. Files written outside it are not part of what you deliver, and you will be asked to move them back.";
  if (remote || !cwd) return `The current directory is your working directory. ${rest}`;
  return `Your working directory is ${cwd} (it is the current directory). ${rest}`;
}

/** The instruction to bring stray work home, written by code: what the agent wrote itself, and apart from it what may not be its own. */
export function moveBackText(t, cwd = t.outside?.cwd || t.worktree || '') {
  const paths = t.outside?.paths || [];
  if (!paths.length) return '';
  const own = paths.filter((x) => x.source !== 'scan');
  const seen = paths.filter((x) => x.source === 'scan');
  if (zh(t.title + (t.description || ''))) {
    return [
      own.length ? `上一轮你把文件写到了分配的工作目录之外，必须搬回：\n${listed(own)}` : '',
      seen.length ? `${own.length ? '另外，' : ''}下面这些文件在上一轮期间在工作目录之外发生了变化，可能不是你的，确认属于本任务才搬，否则不要动：\n${listed(seen)}` : '',
      `这个任务的工作目录是 ${cwd || '当前目录'}。${own.length ? '把必须搬回的文件搬进工作目录（用移动，不要只复制；原位置不要留下副本），保持相对结构合理，然后在工作目录里重新验证。' : ''}在总结里说明哪些搬了、哪些不是你的没有动。之后所有改动都只写在工作目录里。`,
    ]
      .filter(Boolean)
      .join('\n\n');
  }
  return [
    own.length ? `The last turn left files outside the working directory this task was given. You wrote these, and they have to be moved back:\n${listed(own)}` : '',
    seen.length ? `${own.length ? 'Apart from those, these' : 'These'} files changed outside the working directory while the last turn ran. They may not be yours: move one only if you are sure it belongs to this task, otherwise do not touch it:\n${listed(seen)}` : '',
    `This task's working directory is ${cwd || 'the current directory'}. ${own.length ? 'Move what belongs to this task into the working directory (move, do not just copy: leave no copy behind where it was), in a sensible place there, and verify it again from inside the working directory. ' : ''}Say in your summary what you moved and what you left alone because it is not this task's. From now on write only inside the working directory.`,
  ]
    .filter(Boolean)
    .join('\n\n');
}
