// HTTP API + live events + static web app. Used by `npm start` and by the desktop app.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, id, now } from './store.js';
import { Runner, PHASES } from './runner.js';
import { Chief, newTodo, pickAgent, labelsFor } from './chief.js';
import { detectRuntimes } from './runtimes.js';
import { isGitRepo } from './git.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(here, '..', 'dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' };

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createApp({ dataDir } = {}) {
  const store = new Store(dataDir);
  const runner = new Runner(store);
  const chief = new Chief(store, runner);
  const clients = new Set();

  const broadcast = (event, data) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(msg);
  };
  let pending = null;
  store.on('change', () => {
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      broadcast('state', { at: Date.now() });
    }, 60);
  });
  runner.on('delta', (todoId, text) => broadcast('delta', { todoId, text }));

  // Schedules: create a fresh todo each time a rule comes due.
  const tick = () => {
    const d = store.data;
    const t0 = Date.now();
    for (const s of d.schedules) {
      if (!s.enabled || !s.nextAt || Date.parse(s.nextAt) > t0) continue;
      const t = newTodo(store, { title: s.title, description: s.description, labels: ['scheduled'], projectId: s.projectId, agentId: s.agentId, mode: s.mode, scheduleId: s.id });
      runner.start(t);
      s.lastAt = now();
      s.nextAt = new Date(t0 + s.everyMinutes * 60000).toISOString();
      store.changed();
    }
  };
  const ticker = setInterval(tick, 15000);

  const snapshot = () => {
    const d = store.data;
    return {
      settings: d.settings,
      projects: d.projects,
      agents: d.agents,
      todos: d.todos,
      chief: d.chief.slice(-200),
      chiefBusy: chief.busy,
      schedules: d.schedules,
      runs: d.runs.slice(-1000),
      runtimes: detectRuntimes(),
      dataDir: store.dir,
    };
  };

  const getTodo = (key) => {
    const t = store.todo(key);
    if (!t) throw new HttpError(404, 'No such todo');
    return t;
  };

  const crud = (collection, makeDefaults) => ({
    create(body) {
      const item = { id: id(collection.slice(0, 2)), ...makeDefaults(body), ...pick(body) };
      store.data[collection].push(item);
      store.changed();
      return item;
    },
    update(itemId, body) {
      const item = store.data[collection].find((x) => x.id === itemId);
      if (!item) throw new HttpError(404, 'Not found');
      Object.assign(item, pick(body));
      store.changed();
      return item;
    },
    remove(itemId) {
      store.data[collection] = store.data[collection].filter((x) => x.id !== itemId);
      store.changed();
      return { ok: true };
    },
  });
  const pick = (body) => Object.fromEntries(Object.entries(body || {}).filter(([k]) => k !== 'id'));

  const agents = crud('agents', (b) => ({ name: 'New agent', role: '', runtime: 'auto', model: '', color: store.nextColor() }));
  const projects = crud('projects', (b) => ({ name: path.basename(b.path || 'project'), path: '' }));
  const schedules = crud('schedules', (b) => ({ title: 'Scheduled todo', description: '', everyMinutes: 60, enabled: true, mode: 'run', nextAt: new Date(Date.now() + (b.everyMinutes || 60) * 60000).toISOString() }));

  async function route(method, url, body) {
    const p = url.pathname.replace(/\/+$/, '');
    const seg = p.split('/').slice(2); // after /api
    const [res, rid, sub] = seg;

    if (method === 'GET' && res === 'state') return snapshot();
    if (method === 'GET' && res === 'runtimes') return detectRuntimes(true);
    if (method === 'GET' && res === 'check-path') {
      const dir = url.searchParams.get('path') || '';
      return { exists: fs.existsSync(dir) && fs.statSync(dir).isDirectory(), git: await isGitRepo(dir) };
    }
    if (res === 'settings' && method === 'PATCH') {
      Object.assign(store.data.settings, body);
      store.changed();
      runner.pump();
      return store.data.settings;
    }
    if (res === 'chief' && method === 'POST') {
      if (!body.text?.trim()) throw new HttpError(400, 'Empty message');
      chief.handle(body.text.trim(), { projectId: body.projectId }); // runs in background; progress arrives as events
      return { ok: true };
    }
    if (res === 'chief' && method === 'DELETE') {
      store.data.chief = [];
      store.changed();
      return { ok: true };
    }

    if (res === 'todos') {
      if (method === 'GET' && !rid) return store.data.todos;
      if (method === 'POST' && !rid) {
        if (!body.title?.trim()) throw new HttpError(400, 'A todo needs a title');
        const text = `${body.title} ${body.description || ''}`;
        const t = newTodo(store, {
          ...body,
          labels: body.labels?.length ? body.labels : labelsFor(text),
          agentId: body.agentId || pickAgent(store.data.agents, text)?.id,
          projectId: body.projectId === undefined ? store.data.projects[0]?.id : body.projectId,
        });
        if (body.start) runner.start(t, body.mode);
        return t;
      }
      const t = getTodo(rid);
      if (method === 'GET') return t;
      if (method === 'PATCH') {
        for (const k of ['title', 'description', 'labels', 'agentId', 'projectId', 'mode']) if (k in body) t[k] = body[k];
        t.updatedAt = now();
        store.changed();
        return t;
      }
      if (method === 'DELETE') {
        runner.stop(t);
        store.data.todos = store.data.todos.filter((x) => x !== t);
        store.changed();
        return { ok: true };
      }
      if (method === 'POST' && sub === 'messages') {
        if (!body.text?.trim()) throw new HttpError(400, 'Empty message');
        runner.reply(t, body.text.trim());
        return t;
      }
      if (method === 'POST' && sub === 'action') {
        switch (body.action) {
          case 'start':
            runner.start(t, body.mode);
            break;
          case 'confirm':
            runner.confirm(t);
            break;
          case 'done':
            await runner.complete(t, { merge: body.merge !== false });
            break;
          case 'close':
            runner.close(t);
            break;
          case 'stop':
            runner.stop(t);
            break;
          case 'retry':
            if (runner.busy(t)) throw new HttpError(400, 'This todo is already queued or running');
            t.revision = t.mode === 'plan' && !t.planApproved ? 'plan' : null;
            runner.start(t);
            break;
          case 'reopen':
            runner.move(t, t.plan && !t.planApproved ? 'confirm' : 'review');
            break;
          case 'phase': // board drag between columns
            if (!PHASES.includes(body.phase)) throw new HttpError(400, 'Unknown phase');
            if (body.phase === 'done') await runner.complete(t, { merge: body.merge !== false });
            else if (body.phase === 'queued') runner.start(t);
            else if (body.phase === 'todo') runner.stop(t);
            else runner.move(t, body.phase);
            break;
          default:
            throw new HttpError(400, 'Unknown action');
        }
        return t;
      }
    }

    for (const [name, c] of [['agents', agents], ['projects', projects], ['schedules', schedules]]) {
      if (res !== name) continue;
      if (method === 'POST' && !rid) {
        if (name === 'projects') {
          if (!body.path || !fs.existsSync(body.path)) throw new HttpError(400, 'That folder does not exist');
          body.git = await isGitRepo(body.path);
        }
        return c.create(body);
      }
      if (method === 'PATCH') {
        if (name === 'schedules' && body.everyMinutes) body.nextAt = new Date(Date.now() + body.everyMinutes * 60000).toISOString();
        return c.update(rid, body);
      }
      if (method === 'DELETE') return c.remove(rid);
    }
    throw new HttpError(404, 'Not found');
  }

  async function handler(req, res) {
    const url = new URL(req.url, 'http://localhost');
    // DNS-rebinding guard: the API answers only to loopback host names.
    if (url.pathname.startsWith('/api/')) {
      const hostname = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
      if (!['localhost', '127.0.0.1', '::1'].includes(hostname)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Unexpected Host header' }));
      }
    }
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('event: state\ndata: {}\n\n');
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => (clients.delete(res), clearInterval(ping)));
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      let body = {};
      try {
        if (req.method !== 'GET') {
          // This API can start coding agents, so refuse cross-site requests from other web pages.
          const origin = req.headers.origin;
          if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Cross-origin request refused');
          if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'Use application/json');
          const raw = await new Promise((ok) => {
            let s = '';
            req.on('data', (c) => (s += c));
            req.on('end', () => ok(s));
          });
          body = raw ? JSON.parse(raw) : {};
        }
        const out = await route(req.method, url, body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(out ?? {}));
      } catch (e) {
        res.writeHead(e.status || 400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return;
    }
    // Static web app with SPA fallback.
    let file = path.join(DIST, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
    if (!fs.existsSync(file)) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('Web app not built yet. Run `npm run build`, or use `npm run dev` for development.');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  }

  const server = http.createServer(handler);
  server.on('close', () => {
    clearInterval(ticker);
    store.flush();
  });
  return { server, store, runner, chief };
}

export function startServer({ port = Number(process.env.PORT) || 4747, host = '127.0.0.1', dataDir } = {}) {
  const app = createApp({ dataDir });
  return new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(port, host, () => resolve({ ...app, port: app.server.address().port }));
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { port, store } = await startServer();
  console.log(`Crewboard is running at http://localhost:${port}  (data: ${store.dir})`);
  const bye = () => (store.flush(), process.exit(0));
  process.on('SIGINT', bye);
  process.on('SIGTERM', bye);
}
