import { useCallback, useEffect, useState } from 'react';
import { State, useAppState, useOnline } from './api';
import { Board, NewTodo } from './Board';
import { Chat } from './Chat';
import { Lang, LangContext, dicts } from './i18n';
import { Icon } from './icons';
import { AgentsPage, ProjectsPage, SchedulesPage, SettingsPage, UsagePage } from './pages';
import { Page, PAGES, Palette } from './Palette';
import { TodoDrawer } from './TodoDrawer';

function usePref<T extends string>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      return (localStorage.getItem('crewboard.' + key) as T) || initial;
    } catch {
      return initial;
    }
  });
  const set = (x: T) => {
    setV(x);
    try {
      localStorage.setItem('crewboard.' + key, x);
    } catch {}
  };
  return [v, set];
}

export function App() {
  const state = useAppState();
  const online = useOnline();
  const [lang, setLang] = usePref<Lang>('lang', navigator.language.startsWith('zh') ? 'zh' : 'en');
  const [theme, setTheme] = usePref<string>('theme', 'system');
  const [page, setPage] = usePref<Page>('page', 'workspace');
  const [wide, setWide] = usePref<string>('sidebar', 'open');
  const [projectId, setProjectId] = usePref<string>('project', '');
  const [font, setFont] = usePref<string>('font', '100');
  const [chatOpen, setChatOpen] = usePref<string>('chat', 'open');
  const [mobileTab, setMobileTab] = useState<'chat' | 'board'>('board');
  const [open, setOpen] = useState<string | null>(null);
  const [palette, setPalette] = useState(false);
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState('');
  const [guide, setGuide] = useState(false);
  const t = dicts[lang];

  useEffect(() => {
    document.documentElement.dataset.theme = theme === 'system' ? '' : theme;
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    (document.body.style as any).zoom = String(Number(font) / 100);
  }, [theme, lang, font]);

  const openTodo = useCallback((id: string) => setOpen(id), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName);
      if (mod && e.key.toLowerCase() === 'k') (e.preventDefault(), setPalette((p) => !p));
      else if (mod && e.key.toLowerCase() === 'b') (e.preventDefault(), setWide(wide === 'open' ? 'closed' : 'open'));
      else if (mod && e.key === ',') (e.preventDefault(), setPage('settings'));
      else if (!typing && !mod && e.key === 'n' && !open && !palette) (e.preventDefault(), setPage('workspace'), setCreating(true));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [wide, open, palette]);

  if (!state) {
    return (
      <div className="boot">
        <span className="spinner" /> Crewboard
      </div>
    );
  }
  const project = state.projects.find((p) => p.id === projectId) ? projectId : '';
  const needs = state.todos.filter((x) => ['confirm', 'review', 'failed'].includes(x.phase)).length;

  return (
    <LangContext.Provider value={lang}>
      <div className={`app ${wide === 'open' ? 'wide' : ''}`}>
        <nav className="rail">
          <div className="brand">
            <img src="./icon.svg" alt="" width={22} height={22} />
            <span className="rail-label brand-name">crewboard</span>
          </div>
          <button className="rail-btn" onClick={() => setPalette(true)} title={`${t.search} ⌘K`}>
            <Icon name="search" size={18} />
            <span className="rail-label">{t.search}</span>
            <kbd className="rail-label">⌘K</kbd>
          </button>
          {PAGES.map((p) => (
            <button key={p.key} className={`rail-btn ${page === p.key ? 'on' : ''}`} onClick={() => setPage(p.key)} title={t[p.key]}>
              <Icon name={p.icon} size={18} />
              <span className="rail-label">{t[p.key]}</span>
              {p.key === 'workspace' && needs > 0 && <span className="pill">{needs}</span>}
            </button>
          ))}
          <span className="grow" />
          <button className="rail-btn" onClick={() => setTheme(document.documentElement.matches('[data-theme=dark]') || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'light' : 'dark')} title={t.theme}>
            <Icon name="sun" size={18} />
            <span className="rail-label">{t.theme}</span>
          </button>
          <button className="rail-btn" onClick={() => setLang(lang === 'en' ? 'zh' : 'en')} title={t.language}>
            <Icon name="globe" size={18} />
            <span className="rail-label">{lang === 'en' ? '中文' : 'English'}</span>
          </button>
          <button className="rail-btn" onClick={() => setWide(wide === 'open' ? 'closed' : 'open')} title="⌘B">
            <Icon name="sidebar" size={18} />
          </button>
        </nav>

        <main className="main">
          {!online && <div className="offline">{t.offline}</div>}
          {page === 'workspace' && (
            <div className={`workspace show-${mobileTab} ${chatOpen === 'open' ? '' : 'no-chat'}`}>
              {chatOpen === 'open' && <Chat state={state} projectId={project || null} onOpen={openTodo} onGo={setPage} />}
              <section className="board-panel">
                <header className="panel-head">
                  <div className="seg mobile-only">
                    <button className={mobileTab === 'chat' ? 'on' : ''} onClick={() => setMobileTab('chat')}>
                      {t.chat}
                    </button>
                    <button className={mobileTab === 'board' ? 'on' : ''} onClick={() => setMobileTab('board')}>
                      {t.board}
                    </button>
                  </div>
                  <strong className="desktop-only">{t.board}</strong>
                  <button className="icon-btn" title={t.guide} onClick={() => setGuide(true)}>
                    ?
                  </button>
                  <select className="project-select" value={project} onChange={(e) => setProjectId(e.target.value)}>
                    <option value="">{t.allProjects}</option>
                    {state.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <span className="grow" />
                  <div className="filter">
                    <Icon name="filter" size={14} />
                    <input value={filter} placeholder={t.filter} onChange={(e) => setFilter(e.target.value)} />
                  </div>
                  <button className="icon-btn desktop-only" onClick={() => setChatOpen(chatOpen === 'open' ? 'closed' : 'open')} title={chatOpen === 'open' ? t.collapseChat : t.expandChat}>
                    <Icon name="chat" size={16} />
                  </button>
                  <button className="btn primary" onClick={() => setCreating(true)} title={`${t.newTodo} (N)`}>
                    <Icon name="plus" size={14} />
                    <span className="desktop-only">{t.newTodo}</span>
                  </button>
                </header>
                <Board state={state} filter={filter} projectId={project || null} onOpen={openTodo} />
              </section>
            </div>
          )}
          {page === 'agents' && <AgentsPage state={state} />}
          {page === 'projects' && <ProjectsPage state={state} />}
          {page === 'schedules' && <SchedulesPage state={state} />}
          {page === 'usage' && <UsagePage state={state} />}
          {page === 'settings' && <SettingsPage state={state} theme={theme} setTheme={setTheme} lang={lang} setLang={setLang} font={font} setFont={setFont} />}
        </main>

        {open && <TodoDrawer state={state as State} id={open} onClose={() => setOpen(null)} onOpen={openTodo} />}
        {guide && (
          <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && setGuide(false)}>
            <div className="modal guide">
              <h2>{t.guide}</h2>
              {t.guideBody.split('||').map((sec) => {
                const [h, b] = sec.split('|');
                return (
                  <div key={h}>
                    <strong>{h}</strong>
                    <p className="muted">{b}</p>
                  </div>
                );
              })}
              <div className="modal-actions">
                <button className="btn primary" onClick={() => setGuide(false)}>
                  OK
                </button>
              </div>
            </div>
          </div>
        )}
        {palette && <Palette state={state} onClose={() => setPalette(false)} onOpen={openTodo} onGo={setPage} />}
        {creating && (
          <NewTodo
            state={state}
            projectId={project || null}
            onClose={() => setCreating(false)}
            onCreated={(id) => {
              setCreating(false);
              setOpen(id);
            }}
          />
        )}
      </div>
    </LangContext.Provider>
  );
}
