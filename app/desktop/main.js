// Electron shell: runs the Crewboard server in-process and shows it in a native window.
import { app, BrowserWindow, Menu, dialog, ipcMain, shell, Notification } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let server; // { port, store?, runner? } - store/runner only when this process owns the server
let win;
const PORT = Number(process.env.CREWBOARD_PORT) || 4747;

/** Reuse a Crewboard server that is already running (e.g. `npm start`), otherwise start one here. */
async function ensureServer() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/state`, { signal: AbortSignal.timeout(800) });
    if (r.ok && 'todos' in (await r.json())) return { port: PORT };
  } catch {}
  try {
    return await startServer({ port: PORT });
  } catch {
    return await startServer({ port: 0 }); // port taken by something else
  }
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => win && (win.isMinimized() && win.restore(), win.focus()));

async function createWindow() {
  if (!server) {
    // Same data folder as the web version, so both see the same board.
    server = await ensureServer();
    // Notify when a todo starts waiting on you.
    server.runner?.on('phase', (t) => {
      if (!['confirm', 'review', 'failed'].includes(t.phase) || win?.isFocused()) return;
      if (Notification.isSupported()) {
        const n = new Notification({ title: `#${t.number} ${t.title}`, body: { confirm: 'Plan ready to confirm', review: 'Ready for review', failed: 'Failed' }[t.phase] });
        n.on('click', () => win?.show());
        n.show();
      }
      app.dock?.setBadge(String(server.store.data.todos.filter((x) => ['confirm', 'review', 'failed'].includes(x.phase)).length || ''));
    });
  }
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 760,
    minHeight: 520,
    title: 'Crewboard',
    backgroundColor: '#0e0f11',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 14 },
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  win.on('focus', () => app.dock?.setBadge(''));
  // Links to other sites open in the default browser, never inside the app.
  const appOrigin = `http://127.0.0.1:${server.port}`;
  const openOutside = (url) => {
    try {
      if (['http:', 'https:'].includes(new URL(url).protocol)) shell.openExternal(url);
    } catch {}
  };
  win.webContents.setWindowOpenHandler(({ url }) => (openOutside(url), { action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    let origin = '';
    try {
      origin = new URL(url).origin;
    } catch {}
    if (origin !== appOrigin) (e.preventDefault(), openOutside(url));
  });
  await win.loadURL(`http://127.0.0.1:${server.port}/`);
  // Self-check used by `npm run check:desktop`: save a screenshot and quit.
  if (process.env.CREWBOARD_SMOKE) {
    setTimeout(async () => {
      const img = await win.webContents.capturePage();
      (await import('node:fs')).writeFileSync(process.env.CREWBOARD_SMOKE, img.toPNG());
      app.exit(0);
    }, 2500);
  }
}

ipcMain.handle('pick-folder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

const isMac = process.platform === 'darwin';
Menu.setApplicationMenu(
  Menu.buildFromTemplate([
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Open data folder', click: () => shell.openPath(path.join(app.getPath('home'), '.crewboard')) },
        { label: `Open in browser`, click: () => server && shell.openExternal(`http://127.0.0.1:${server.port}/`) },
      ],
    },
  ]),
);

app.whenReady().then(createWindow);
app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
app.on('window-all-closed', () => !isMac && app.quit());
app.on('before-quit', () => server?.store?.flush());
