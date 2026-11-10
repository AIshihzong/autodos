import { useEffect, useState } from 'react';
import { actions, Agent, ago, Commit, duration, FileEntry, Project, Retro, Rule, State } from './api';
import { Dict, Lang, useLang, useT } from './i18n';
import { Avatar, Icon } from './icons';

function PageHead({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <header className="page-head">
      <h1>{title}</h1>
      {children}
    </header>
  );
}

export function useError() {
  const [error, setError] = useState('');
  const guard = (fn: () => Promise<unknown>) => async () => {
    setError('');
    try {
      await fn();
    } catch (e: any) {
      setError(e.message);
    }
  };
  return { error, guard };
}

export function RuntimeSelect({ value, state, onChange, global = false, machine = '' }: { value: string; state: State; onChange: (v: string) => void; global?: boolean; machine?: string }) {
  const t = useT();
  const remote = machine ? state.workers.find((w) => w.id === machine) : null;
  // On another machine, what counts is what that machine reported, not what this Mac has.
  const available = (id: string) => (remote ? !remote.runtimes || remote.runtimes.includes(id) : !!state.runtimes.find((r) => r.id === id)?.available);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="auto">{global ? t.autoBest : t.auto}</option>
      {state.runtimes.map((r) => (
        <option key={r.id} value={r.id} disabled={!available(r.id)}>
          {r.name}
          {available(r.id) ? '' : ` (${t.notInstalled})`}
        </option>
      ))}
    </select>
  );
}

// ---------------- Projects ----------------
function ProjectDetail({ project, state, onBack }: { project: Project; state: State; onBack: () => void }) {
  const t = useT();
  const lang = useLang();
  const [tab, setTab] = useState<'files' | 'history' | 'checks' | 'memory'>('files');
  const [dir, setDir] = useState('');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [file, setFile] = useState<{ path: string; text: string; binary: boolean; truncated: boolean } | null>(null);
  const [commits, setCommits] = useState<Commit[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    actions.projectFiles(project.id, dir).then(setEntries, (e) => setError(e.message));
  }, [project.id, dir]);
  useEffect(() => {
    if (tab === 'history') actions.projectHistory(project.id).then(setCommits, (e) => setError(e.message));
  }, [project.id, tab, state.todos.filter((x) => x.phase === 'done').length]);
  const crumbs = dir ? dir.split('/') : [];
  const todos = state.todos.filter((x) => x.projectId === project.id);
  return (
    <div className="page wide-page">
      <PageHead title={project.name}>
        <button className="btn" onClick={onBack}>
          {t.back}
        </button>
      </PageHead>
      <div className="seg tabs">
        <button className={tab === 'files' ? 'on' : ''} onClick={() => setTab('files')}>
          {t.files}
        </button>
        <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>
          {t.history}
        </button>
        <button className={tab === 'checks' ? 'on' : ''} onClick={() => setTab('checks')}>
          {t.projectSettings}
        </button>
        <button className={tab === 'memory' ? 'on' : ''} onClick={() => setTab('memory')}>
          {t.memory} {(project.memory?.decisions.length || 0) + (project.memory?.declined.length || 0) || ''}
        </button>
      </div>
      {error && <div className="error-line">{error}</div>}
      {tab === 'checks' ? (
        <ChecksEditor project={project} />
      ) : tab === 'memory' ? (
        <MemoryEditor project={project} />
      ) : tab === 'files' ? (
        <div className="explorer">
          <div className="file-list">
            <div className="crumbs small">
              <button className="ref" onClick={() => setDir('')}>
                {project.name}
              </button>
              {crumbs.map((c, i) => (
                <span key={i}>
                  {' / '}
                  <button className="ref" onClick={() => setDir(crumbs.slice(0, i + 1).join('/'))}>
                    {c}
                  </button>
                </span>
              ))}
            </div>
            {entries.map((e) => (
              <button
                key={e.path}
                className={`file-row ${file?.path === e.path ? 'on' : ''}`}
                onClick={() => (e.dir ? (setDir(e.path), setFile(null)) : actions.projectFile(project.id, e.path).then(setFile, (er) => setError(er.message)))}
              >
                <Icon name={e.dir ? 'folder' : 'file'} size={14} /> <span className="ellipsis">{e.name}</span>
              </button>
            ))}
          </div>
          <div className="file-view">
            {!file && <p className="muted pad">{t.pickFile}</p>}
            {file && (
              <>
                <div className="file-view-head mono small">
                  {file.path}
                  {file.truncated && <span className="muted"> · {t.truncatedFile}</span>}
                </div>
                {file.binary ? <p className="muted pad">{t.binaryFile}</p> : <pre className="code">{file.text}</pre>}
              </>
            )}
          </div>
        </div>
      ) : (
        <table className="table">
          <tbody>
            {commits.map((c) => (
              <tr key={c.hash}>
                <td className="num">{c.hash}</td>
                <td>
                  <RichTextLite text={c.subject} />
                </td>
                <td className="muted">{c.author}</td>
                <td className="muted">{ago(c.date, lang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted small">
        {todos.length} {t.todos.toLowerCase()}
      </p>
    </div>
  );
}

const RichTextLite = ({ text }: { text: string }) => <span>{text}</span>;

function ChecksEditor({ project }: { project: Project }) {
  const t = useT();
  const initial = { checks: (project.checks || []).join('\n'), preview: project.preview || '', delivery: project.delivery || 'merge' };
  const [v, setV] = useState(initial);
  const { error, guard } = useError();
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  return (
    <div className="settings">
      <label className="col-label">
        {t.checks}
        <textarea className="checks-edit" rows={4} value={v.checks} placeholder={'npm run lint\nnpm test'} onChange={(e) => setV({ ...v, checks: e.target.value })} />
      </label>
      <label className="col-label">
        {t.previewCmd}
        <input className="mono" value={v.preview} placeholder="npm run dev -- --port {port}" onChange={(e) => setV({ ...v, preview: e.target.value })} />
      </label>
      <div className="setting">
        <span>{t.delivery}</span>
        <div className="seg">
          {(['merge', 'pr'] as const).map((k) => (
            <button key={k} className={v.delivery === k ? 'on' : ''} onClick={() => setV({ ...v, delivery: k })}>
              {k === 'merge' ? t.deliverMerge : t.deliverPr}
            </button>
          ))}
        </div>
      </div>
      <div className="row-foot">
        {error && <span className="error-line">{error}</span>}
        <span className="grow" />
        <button
          className="btn"
          onClick={guard(async () => {
            const [checks, preview] = await Promise.all([actions.detectChecks(project.id), actions.detectPreview(project.id)]);
            setV({ ...v, checks: v.checks || checks.join('\n'), preview: v.preview || preview.command });
          })}
        >
          {t.detect}
        </button>
        <button
          className="btn primary"
          disabled={!dirty}
          onClick={guard(() => actions.save('projects', { id: project.id, checks: v.checks.split('\n').map((x) => x.trim()).filter(Boolean), preview: v.preview.trim(), delivery: v.delivery }))}
        >
          {t.save}
        </button>
      </div>
    </div>
  );
}

function MemoryEditor({ project }: { project: Project }) {
  const t = useT();
  const [draft, setDraft] = useState({ decisions: '', declined: '' });
  const { error, guard } = useError();
  const mem = { decisions: project.memory?.decisions || [], declined: project.memory?.declined || [] };

  return (
    <div>
      {error && <div className="error-line">{error}</div>}
      {(['decisions', 'declined'] as const).map((k) => (
        <div key={k}>
          <h2>{t[k]}</h2>
          <div className="mem-list">
            {mem[k].map((m, i) => (
              <div key={i} className="mem-item">
                <span className="grow">{m.text}</span>
                {m.todo && <span className="num">#{m.todo}</span>}
                <button className="icon-btn" title={t.delete} onClick={guard(() => actions.forget(project, k, m.text))}>
                  <Icon name="x" size={13} />
                </button>
              </div>
            ))}
          </div>
          <form
            className="add-row"
            onSubmit={(e) => {
              e.preventDefault();
              const v = draft[k].trim();
              if (!v) return;
              guard(async () => {
                await actions.remember(project, k, v);
                setDraft((d) => ({ ...d, [k]: '' }));
              })();
            }}
          >
            <input value={draft[k]} placeholder={k === 'decisions' ? t.addDecision : t.addDeclined} onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))} />
            <button className="btn" disabled={!draft[k].trim()}>
              <Icon name="plus" size={13} />
            </button>
          </form>
        </div>
      ))}
    </div>
  );
}

export function ProjectsPage({ state }: { state: State }) {
  const t = useT();
  const [mode, setMode] = useState<'import' | 'create'>('import');
  const [path, setPath] = useState('');
  const [check, setCheck] = useState<{ exists: boolean; git: boolean } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const { error, guard } = useError();
  useEffect(() => {
    if (!path.trim()) return setCheck(null);
    const h = setTimeout(() => actions.checkPath(path.trim()).then(setCheck).catch(() => setCheck(null)), 250);
    return () => clearTimeout(h);
  }, [path]);
  const pickFolder = (window as any).crewboard?.pickFolder;
  const opened = state.projects.find((p) => p.id === openId);
  if (opened) return <ProjectDetail project={opened} state={state} onBack={() => setOpenId(null)} />;
  const canSubmit = mode === 'import' ? !!check?.exists : path.trim().startsWith('/') && !check?.exists;
  return (
    <div className="page">
      <PageHead title={t.projects} />
      <div className="seg tabs">
        <button className={mode === 'import' ? 'on' : ''} onClick={() => setMode('import')}>
          {t.importExisting}
        </button>
        <button className={mode === 'create' ? 'on' : ''} onClick={() => setMode('create')}>
          {t.newEmpty}
        </button>
      </div>
      <form
        className="add-row"
        onSubmit={(e) => {
          e.preventDefault();
          guard(async () => {
            const p: any = await actions.save('projects', { path: path.trim(), create: mode === 'create' });
            setPath('');
            if (p?.id) setOpenId(p.id);
          })();
        }}
      >
        <input placeholder={mode === 'import' ? `${t.folder}  (/Users/you/code/my-app)` : `${t.newFolderHint}  (/Users/you/code/new-app)`} value={path} onChange={(e) => setPath(e.target.value)} />
        {pickFolder && (
          <button type="button" className="btn" onClick={async () => setPath((await pickFolder()) || path)}>
            <Icon name="folder" size={14} />
          </button>
        )}
        <button className="btn primary" disabled={!canSubmit}>
          <Icon name="plus" size={14} /> {mode === 'import' ? t.addProject : t.newEmpty}
        </button>
      </form>
      {error && <div className="error-line">{error}</div>}
      <div className="rows">
        {state.projects.map((p: Project) => {
          const n = state.todos.filter((x) => x.projectId === p.id);
          return (
            <div key={p.id} className="row-card row-inline clickable" onClick={() => setOpenId(p.id)}>
              <Icon name="folder" size={18} />
              <div className="grow">
                <strong>{p.name}</strong>
                <div className="muted small mono">{p.path}</div>
              </div>
              <span className="label">{p.git ? t.gitRepo : t.plainFolder}</span>
              <span className="muted small">
                {n.length} {t.todos.toLowerCase()}
              </span>
              <button
                className="icon-btn"
                title={t.delete}
                onClick={(e) => {
                  e.stopPropagation();
                  guard(() => actions.remove('projects', p.id))();
                }}
              >
                <Icon name="trash" size={15} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------- Rules ----------------
function whenText(r: Rule, state: State, t: Dict) {
  if (r.when.cron) return `${t.cron} ${r.when.cron}`;
  if (r.when.every) return `${t.every} ${r.when.every} ${t.minutesShort}`;
  const src = state.sources.find((s) => s.id === r.when.source);
  return `${t.onEvent} ${src?.name || r.when.source} · ${r.when.types?.length ? r.when.types.join(', ') : '*'}`;
}

function RuleEditor({ rule, state, onDone }: { rule: Partial<Rule>; state: State; onDone: () => void }) {
  const t = useT();
  const [r, setR] = useState<Partial<Rule>>({ mode: 'run', tell: 'gates', enabled: true, title: '', prompt: '', ...rule, when: { ...(rule.when || { every: 60 }) } });
  const trig = r.when?.source !== undefined ? 'event' : r.when?.cron !== undefined ? 'cron' : 'interval';
  const setTrig = (k: string) => setR({ ...r, when: k === 'event' ? { source: state.sources[0]?.id || '', types: [] } : k === 'cron' ? { cron: '0 9 * * 1-5' } : { every: 60 } });
  const { error, guard } = useError();
  return (
    <div className="row-card">
      <input className="strong-input" placeholder={t.name} value={r.name || ''} onChange={(e) => setR({ ...r, name: e.target.value })} />
      <div className="grid4">
        <label>
          {t.trigger}
          <select value={trig} onChange={(e) => setTrig(e.target.value)}>
            <option value="interval">{t.interval}</option>
            <option value="cron">{t.cron}</option>
            <option value="event">{t.event}</option>
          </select>
        </label>
        {trig === 'interval' && (
          <label>
            {t.every} ({t.minutesShort})
            <input type="number" min={1} value={r.when?.every || 60} onChange={(e) => setR({ ...r, when: { every: Math.max(1, Number(e.target.value)) } })} />
          </label>
        )}
        {trig === 'cron' && (
          <label>
            {t.cron} (m h d M w)
            <input className="mono" value={r.when?.cron || ''} onChange={(e) => setR({ ...r, when: { cron: e.target.value } })} />
          </label>
        )}
        {trig === 'event' && (
          <>
            <label>
              {t.source}
              <select value={r.when?.source || ''} onChange={(e) => setR({ ...r, when: { ...r.when, source: e.target.value } })}>
                {state.sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t.types}
              <input placeholder={t.typesHint} value={(r.when?.types || []).join(', ')} onChange={(e) => setR({ ...r, when: { ...r.when, types: e.target.value.split(/[,\s]+/).filter(Boolean) } })} />
            </label>
          </>
        )}
        <label>
          {t.agent}
          <select value={r.agentId || ''} onChange={(e) => setR({ ...r, agentId: e.target.value })}>
            {state.agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.project}
          <select value={r.projectId || ''} onChange={(e) => setR({ ...r, projectId: e.target.value || null })}>
            <option value="">{t.noProject}</option>
            {state.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.mode}
          <select value={r.mode} onChange={(e) => setR({ ...r, mode: e.target.value as 'run' | 'plan' })}>
            <option value="run">{t.runNow}</option>
            <option value="plan">{t.planFirst}</option>
          </select>
        </label>
        <label>
          {t.tell}
          <select value={r.tell} onChange={(e) => setR({ ...r, tell: e.target.value as 'gates' | 'never' })}>
            <option value="gates">{t.tellGates}</option>
            <option value="never">{t.tellNever}</option>
          </select>
        </label>
      </div>
      <label className="col-label">
        {t.titleTpl}
        <input value={r.title || ''} placeholder={trig === 'event' ? '{title}' : r.name} onChange={(e) => setR({ ...r, title: e.target.value })} />
      </label>
      <label className="col-label">
        {t.instructions}
        <textarea rows={3} value={r.prompt || ''} onChange={(e) => setR({ ...r, prompt: e.target.value })} />
      </label>
      <div className="row-foot">
        {error && <span className="error-line">{error}</span>}
        <span className="grow" />
        <button className="btn ghost" onClick={onDone}>
          {t.cancel}
        </button>
        <button className="btn primary" disabled={!r.name?.trim()} onClick={guard(async () => (await actions.saveRule(r), onDone()))}>
          {t.save}
        </button>
      </div>
    </div>
  );
}

function SourcesPanel({ state }: { state: State }) {
  const t = useT();
  const lang = useLang();
  const [kind, setKind] = useState('github-poll');
  const [name, setName] = useState('');
  const [repo, setRepo] = useState('');
  const [made, setMade] = useState<{ key: string | null; path: string } | null>(null);
  const { error, guard } = useError();
  const origin = state.settings.publicUrl?.replace(/\/$/, '') || location.origin;
  return (
    <>
      <h2>{t.sources}</h2>
      <form
        className="add-row"
        onSubmit={(e) => {
          e.preventDefault();
          guard(async () => {
            const s = await actions.addSource({ kind, name: name || (kind === 'github-poll' ? repo : kind), repo });
            setMade({ key: s.key, path: s.path });
            setName('');
            setRepo('');
          })();
        }}
      >
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="github-poll">{t.srcGithubPoll}</option>
          <option value="github">{t.srcGithub}</option>
          <option value="webhook">{t.srcWebhook}</option>
        </select>
        {kind === 'github-poll' ? <input placeholder={t.repo} value={repo} onChange={(e) => setRepo(e.target.value)} /> : <input placeholder={t.name} value={name} onChange={(e) => setName(e.target.value)} />}
        <button className="btn primary" disabled={kind === 'github-poll' ? !/^[\w.-]+\/[\w.-]+$/.test(repo) : false}>
          <Icon name="plus" size={13} /> {t.addSource}
        </button>
      </form>
      {error && <div className="error-line">{error}</div>}
      {made?.key && (
        <div className="row-card key-card">
          <strong>{t.keyOnce}</strong>
          <CopyLine text={`${origin}${made.path}`} />
          <CopyLine text={made.key} />
        </div>
      )}
      <div className="rows">
        {state.sources.map((s) => (
          <div key={s.id} className="row-card row-inline">
            <Icon name={s.kind === 'webhook' ? 'globe' : 'branch'} size={16} />
            <div className="grow">
              <strong>{s.name}</strong>{' '}
              <span className="muted small mono">
                {s.kind === 'github-poll' ? `gh · ${s.repo} · ${s.everyMinutes}m` : `/hooks/${s.id}`}
              </span>
              {s.kind === 'github-poll' && (
                <div className="small muted">
                  {t.lastPoll}: {s.lastPollAt ? ago(s.lastPollAt, lang) : '—'}
                  {s.lastError && <span className="error-line"> · {s.lastError}</span>}
                </div>
              )}
            </div>
            <span className="label">{s.kind}</span>
            {s.kind === 'github-poll' && (
              <button className="btn small" onClick={guard(() => actions.pollSource(s.id))}>
                {t.pollNow}
              </button>
            )}
            <button className="icon-btn" title={t.delete} onClick={guard(() => actions.deleteSource(s.id))}>
              <Icon name="trash" size={14} />
            </button>
          </div>
        ))}
      </div>
      <h2>{t.recentEvents}</h2>
      {state.events.length === 0 && <p className="muted small">{t.noEvents}</p>}
      <table className="table">
        <tbody>
          {state.events
            .slice(-20)
            .reverse()
            .map((ev) => (
              <tr key={ev.id}>
                <td className="muted">{ago(ev.at, lang)}</td>
                <td>{ev.sourceName}</td>
                <td className="mono small">{ev.type}</td>
                <td>{ev.url ? <a href={ev.url} target="_blank" rel="noreferrer">{ev.title}</a> : ev.title}</td>
                <td className="muted small">
                  {ev.todoIds.length ? `${t.startedTodos} ${ev.todoIds.map((id) => '#' + (state.todos.find((x) => x.id === id)?.number ?? '?')).join(' ')}` : '—'}
                </td>
              </tr>
            ))}
        </tbody>
      </table>
    </>
  );
}

export function SchedulesPage({ state }: { state: State }) {
  const t = useT();
  const lang = useLang();
  const [editing, setEditing] = useState<Partial<Rule> | null>(null);
  const { error, guard } = useError();
  const paused = (r: Rule) => !!r.pausedUntil && (r.pausedUntil === 'forever' || Date.parse(r.pausedUntil) > Date.now());
  return (
    <div className="page">
      <PageHead title={t.schedules}>
        <button className="btn primary" onClick={() => setEditing({ name: '', agentId: state.agents[0]?.id, projectId: state.projects[0]?.id || null })}>
          <Icon name="plus" size={14} /> {t.addRule}
        </button>
      </PageHead>
      {error && <div className="error-line">{error}</div>}
      <div className="rows">
        {editing && !editing.id && <RuleEditor rule={editing} state={state} onDone={() => setEditing(null)} />}
        {state.rules.map((r) =>
          editing?.id === r.id ? (
            <RuleEditor key={r.id} rule={r} state={state} onDone={() => setEditing(null)} />
          ) : (
            <div key={r.id} className={`row-card ${!r.enabled || paused(r) ? 'dim' : ''}`}>
              <div className="row-inline">
                <label className="switch" title={t.enabled}>
                  <input type="checkbox" checked={r.enabled} onChange={guard(() => actions.saveRule({ id: r.id, enabled: !r.enabled }))} />
                </label>
                <div className="grow">
                  <strong>{r.name}</strong>
                  <div className="small muted">
                    {whenText(r, state, t)} → {state.agents.find((a) => a.id === r.agentId)?.name || '—'}
                    {r.projectId ? ` · ${state.projects.find((p) => p.id === r.projectId)?.name || ''}` : ''}
                  </div>
                </div>
                <button className="btn small" onClick={guard(() => actions.runRule(r.id))}>
                  <Icon name="play" size={12} /> {t.runRuleNow}
                </button>
                {paused(r) ? (
                  <button className="btn small" onClick={guard(() => actions.saveRule({ id: r.id, pausedUntil: null, pauseReason: null } as any))}>
                    {t.resume}
                  </button>
                ) : (
                  <button className="btn small" onClick={guard(() => actions.saveRule({ id: r.id, pausedUntil: 'forever' }))}>
                    {t.pause}
                  </button>
                )}
                <button className="btn small ghost" onClick={() => setEditing(r)}>
                  {t.edit}
                </button>
                <button className="icon-btn" title={t.delete} onClick={guard(() => actions.deleteRule(r.id))}>
                  <Icon name="trash" size={14} />
                </button>
              </div>
            </div>
          ),
        )}
      </div>
      <SourcesPanel state={state} />
    </div>
  );
}

// ---------------- Usage ----------------
function RetroPanel() {
  const t = useT();
  const lang = useLang();
  const [r, setR] = useState<Retro | null>(null);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    actions.retro(7).then(setR, () => {});
  }, []);
  if (!r) return null;
  const pct = (x: number | null) => (x == null ? '—' : `${Math.round(x * 100)}%`);
  return (
    <>
      <h2>{t.retro}</h2>
      <div className="stats">
        {[
          [t.doneN, r.done],
          [t.reworkRate, pct(r.reworkRate)],
          [t.firstPass, pct(r.checksFirstPass)],
          [t.leadTime, r.medianLeadMs == null ? '—' : duration(r.medianLeadMs)],
        ].map(([k, v]) => (
          <div key={String(k)} className="stat">
            <span className="muted small">{k}</span>
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      <button className="btn" disabled={sent} onClick={() => actions.say(lang === 'zh' ? '周回顾' : 'retro').then(() => setSent(true))}>
        <Icon name="spark" size={13} /> {t.retroWrite}
      </button>
    </>
  );
}

export function UsagePage({ state }: { state: State }) {
  const t = useT();
  const lang = useLang();
  const [range, setRange] = useState<7 | 30 | 365>(7);
  const since = Date.now() - range * 864e5;
  const runs = state.runs.filter((r) => Date.parse(r.startedAt) >= since);
  const sum = (f: (r: (typeof runs)[number]) => number, rs = runs) => rs.reduce((s, r) => s + f(r), 0);
  const fmt = (n: number) => new Intl.NumberFormat(lang === 'zh' ? 'zh-CN' : 'en', { notation: 'compact' }).format(n);
  // Bars: one per day for 7/30 days, one per month for a year.
  const buckets =
    range === 365
      ? [...Array(12)].map((_, i) => {
          const d = new Date();
          d.setDate(1);
          d.setHours(0, 0, 0, 0);
          d.setMonth(d.getMonth() - (11 - i));
          const end = new Date(d);
          end.setMonth(end.getMonth() + 1);
          return { start: d.getTime(), end: end.getTime(), label: String(d.getMonth() + 1) };
        })
      : [...Array(range)].map((_, i) => {
          const d = new Date();
          d.setHours(0, 0, 0, 0);
          d.setDate(d.getDate() - (range - 1 - i));
          return { start: d.getTime(), end: d.getTime() + 864e5, label: String(d.getDate()) };
        });
  const bars = buckets.map((b) => {
    const rs = runs.filter((r) => Date.parse(r.startedAt) >= b.start && Date.parse(r.startedAt) < b.end);
    return { ...b, ms: sum((r) => r.durationMs, rs), n: rs.length };
  });
  const max = Math.max(1, ...bars.map((d) => d.ms));
  return (
    <div className="page">
      <PageHead title={t.usage}>
        <div className="seg">
          {([7, 30, 365] as const).map((r) => (
            <button key={r} className={range === r ? 'on' : ''} onClick={() => setRange(r)}>
              {r === 7 ? t.last7 : r === 30 ? t.last30 : t.lastYear}
            </button>
          ))}
        </div>
      </PageHead>
      <div className="stats">
        <div className="stat">
          <span className="muted small">{t.modelCalls}</span>
          <strong>{runs.length}</strong>
        </div>
        <div className="stat">
          <span className="muted small">{t.time}</span>
          <strong>{duration(sum((r) => r.durationMs))}</strong>
        </div>
        <div className="stat">
          <span className="muted small">{t.tokens}</span>
          <strong>{fmt(sum((r) => r.inputTokens + r.outputTokens))}</strong>
        </div>
        <div className="stat">
          <span className="muted small">{t.cost}</span>
          <strong>${sum((r) => r.costUsd).toFixed(2)}</strong>
        </div>
      </div>
      <div className="chart" role="img" aria-label="Agent time per period">
        {bars.map(({ start, label, ms, n }) => (
          <div key={start} className="bar-col" title={`${new Date(start).toLocaleDateString()} · ${n} · ${duration(ms)}`}>
            <div className="bar" style={{ height: `${(ms / max) * 100}%` }} />
            <span className="muted tiny">{label}</span>
          </div>
        ))}
      </div>
      <RetroPanel />
      <h2>{t.byAgent}</h2>
      <table className="table">
        <thead>
          <tr>
            <th>{t.agent}</th>
            <th>{t.runs}</th>
            <th>{t.time}</th>
            <th>{t.tokens}</th>
            <th>{t.cost}</th>
          </tr>
        </thead>
        <tbody>
          {state.agents.map((a) => {
            const rs = runs.filter((r) => r.agentId === a.id);
            return (
              <tr key={a.id}>
                <td>
                  <span className="inline">
                    <Avatar name={a.name} color={a.color} size={18} /> {a.name}
                  </span>
                </td>
                <td>{rs.length}</td>
                <td>{duration(sum((r) => r.durationMs, rs))}</td>
                <td>{fmt(sum((r) => r.inputTokens + r.outputTokens, rs))}</td>
                <td>${sum((r) => r.costUsd, rs).toFixed(2)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <h2>{t.recent}</h2>
      {runs.length === 0 && <p className="muted">{t.noRuns}</p>}
      <table className="table">
        <tbody>
          {runs
            .slice(-30)
            .reverse()
            .map((r) => (
              <tr key={r.id}>
                <td className="num">#{r.number}</td>
                <td>{state.agents.find((a) => a.id === r.agentId)?.name || '—'}</td>
                <td>
                  <span className={`label ${r.ok ? '' : 'label-bug'}`}>{r.kind}</span>
                </td>
                <td className="muted">{r.runtime}</td>
                <td>{duration(r.durationMs)}</td>
                <td>{fmt(r.inputTokens + r.outputTokens)}</td>
                <td>${r.costUsd.toFixed(3)}</td>
                <td className="muted">{ago(r.startedAt, lang)}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------- Settings ----------------
export function CopyLine({ text }: { text: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <div className="copy-line">
      <code className="mono">{text}</code>
      <button
        className="btn"
        onClick={() =>
          navigator.clipboard?.writeText(text).then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          })
        }
      >
        <Icon name="copy" size={13} /> {done ? t.copied : t.copy}
      </button>
    </div>
  );
}

export const FONT_SIZES = ['90', '100', '110', '120', '135'];
