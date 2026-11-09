import { useEffect, useState } from 'react';
import { actions, Agent, ago, Commit, duration, FileEntry, Project, Retro, Rule, State } from './api';
import { Dict, Lang, useLang, useT } from './i18n';
import { Avatar, Icon } from './icons';

function PageHead({ title, sub, children }: { title: string; sub: string; children?: React.ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        <p className="muted">{sub}</p>
      </div>
      {children}
    </header>
  );
}

function useError() {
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

function RuntimeSelect({ value, state, onChange, global = false, machine = '' }: { value: string; state: State; onChange: (v: string) => void; global?: boolean; machine?: string }) {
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

// ---------------- Agents ----------------
function AgentRow({ agent, state }: { agent: Agent; state: State }) {
  const t = useT();
  const [a, setA] = useState(agent);
  const { error, guard } = useError();
  useEffect(() => setA(agent), [agent]);
  const dirty = JSON.stringify(a) !== JSON.stringify(agent);
  const runs = state.runs.filter((r) => r.agentId === agent.id);
  return (
    <div className="row-card">
      <div className="row-main">
        <label className="color-pick" style={{ background: a.color }}>
          <input type="color" value={a.color} onChange={(e) => setA({ ...a, color: e.target.value })} />
          <Avatar name={a.name} color={a.color} size={34} />
        </label>
        <div className="row-fields">
          <input className="strong-input" value={a.name} placeholder={t.name} onChange={(e) => setA({ ...a, name: e.target.value })} />
          <input value={a.role} placeholder={t.role} onChange={(e) => setA({ ...a, role: e.target.value })} />
          <div className="grid2">
            <label>
              {t.runtime}
              <RuntimeSelect value={a.runtime} state={state} machine={a.machine} onChange={(v) => setA({ ...a, runtime: v })} />
            </label>
            <label>
              {t.model}
              <input value={a.model} placeholder={t.modelHint} onChange={(e) => setA({ ...a, model: e.target.value })} />
            </label>
            <label>
              {t.machine}
              <select value={a.machine || ''} onChange={(e) => setA({ ...a, machine: e.target.value })}>
                <option value="">{t.thisMac}</option>
                {state.workers.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} {w.online ? '●' : '○'}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      </div>
      <div className="row-foot">
        <span className="muted small">
          {runs.length} {t.runs.toLowerCase()} · {duration(runs.reduce((s, r) => s + r.durationMs, 0))}
        </span>
        <span className="grow" />
        {error && <span className="error-line">{error}</span>}
        <button className="btn ghost" onClick={guard(() => actions.remove('agents', agent.id))}>
          {t.delete}
        </button>
        <button className="btn primary" disabled={!dirty} onClick={guard(() => actions.save('agents', a))}>
          {t.save}
        </button>
      </div>
    </div>
  );
}

export function AgentsPage({ state }: { state: State }) {
  const t = useT();
  return (
    <div className="page">
      <PageHead title={t.agents} sub={t.agentsSub}>
        <button className="btn primary" onClick={() => actions.save('agents', { name: 'New agent', role: '' })}>
          <Icon name="plus" size={14} /> {t.addAgent}
        </button>
      </PageHead>
      <div className="rows">
        {state.agents.map((a) => (
          <AgentRow key={a.id} agent={a} state={state} />
        ))}
      </div>
    </div>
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
      <PageHead title={project.name} sub={project.path}>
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
          {t.checks} {project.checks?.length ? `· ${project.checks.length}` : ''}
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
  const [text, setText] = useState((project.checks || []).join('\n'));
  const { error, guard } = useError();
  const saved = (project.checks || []).join('\n');
  return (
    <div className="row-card">
      <p className="muted small" style={{ margin: 0 }}>
        {t.checksSub}
      </p>
      <textarea className="checks-edit" rows={5} value={text} placeholder={'npm run lint\nnpm test'} onChange={(e) => setText(e.target.value)} />
      <div className="row-foot">
        {error && <span className="error-line">{error}</span>}
        <span className="grow" />
        <button className="btn" onClick={guard(async () => setText((await actions.detectChecks(project.id)).join('\n')))}>
          {t.detect}
        </button>
        <button
          className="btn primary"
          disabled={text.trim() === saved.trim()}
          onClick={guard(() => actions.save('projects', { id: project.id, checks: text.split('\n').map((x) => x.trim()).filter(Boolean) }))}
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
      <p className="muted small">{t.memorySub}</p>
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
      <PageHead title={t.projects} sub={t.projectsSub} />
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
      <p className="small muted add-hint">
        {mode === 'import'
          ? check
            ? check.exists
              ? check.git
                ? `✓ ${t.gitRepo}`
                : `✓ ${t.plainFolder}`
              : t.missingFolder
            : ' '
          : check?.exists
            ? '✗ exists'
            : ' '}
      </p>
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
        {t.titleTpl} <small className="muted">{trig === 'event' ? t.titleTplHint : ''}</small>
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
      <p className="muted small">{t.sourcesSub}</p>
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
      <PageHead title={t.schedules} sub={t.rulesSub}>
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
                  <div className="tiny muted">
                    {paused(r) ? `${t.paused}` : r.nextAt ? `${t.nextRunAt}: ${new Date(r.nextAt).toLocaleString(lang === 'zh' ? 'zh-CN' : undefined)}` : ''}
                    {r.lastAt ? ` · ${t.last}: ${ago(r.lastAt, lang)}` : ''} · {r.runs || 0} {t.ruleRuns}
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
          [t.createdN, r.created],
          [t.openN, r.open],
          [t.reworkRate, pct(r.reworkRate)],
          [t.firstPass, pct(r.checksFirstPass)],
          [t.findingsN, `${r.findings.high} / ${r.findings.medium}`],
          [t.conflictsN, r.conflicts],
          [t.leadTime, r.medianLeadMs == null ? '—' : duration(r.medianLeadMs)],
        ].map(([k, v]) => (
          <div key={String(k)} className="stat">
            <span className="muted small">{k}</span>
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      {r.reworked.length > 0 && (
        <p className="small">
          <strong>{t.mostRework}:</strong> {r.reworked.map((x) => `#${x.number} ${x.title} (${x.rounds})`).join(' · ')}
        </p>
      )}
      {r.failures.length > 0 && (
        <p className="small">
          <strong>{t.problems}:</strong> {r.failures.map((f) => `${f.text} ×${f.count}`).join(' · ')}
        </p>
      )}
      <button className="btn" disabled={sent} onClick={() => actions.say(lang === 'zh' ? '周回顾' : 'retro').then(() => setSent(true))}>
        <Icon name="spark" size={13} /> {t.retroWrite}
      </button>
      {sent && <span className="muted small"> → {t.workspace}</span>}
    </>
  );
}

function Heatmap({ runs }: { runs: State['runs'] }) {
  const t = useT();
  const lang = useLang();
  const counts = new Map<string, number>();
  for (const r of runs) {
    const k = new Date(r.startedAt).toDateString();
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  // 53 columns of weeks ending this week, Monday first.
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(start.getDate() - ((today.getDay() + 6) % 7) - 52 * 7);
  const max = Math.max(1, ...counts.values());
  const weeks = [...Array(53)].map((_, w) =>
    [...Array(7)].map((_, d) => {
      const day = new Date(start);
      day.setDate(start.getDate() + w * 7 + d);
      const n = counts.get(day.toDateString()) || 0;
      return { day, n, future: day > today };
    }),
  );
  const level = (n: number) => (n === 0 ? 0 : Math.min(4, Math.ceil((n / max) * 4)));
  return (
    <div className="heatmap-wrap">
      <div className="heatmap">
        {weeks.map((wk, i) => (
          <div key={i} className="hm-col">
            {wk.map(({ day, n, future }) => (
              <span key={day.getTime()} className={`hm l${level(n)} ${future ? 'future' : ''}`} title={`${day.toLocaleDateString(lang === 'zh' ? 'zh-CN' : undefined)} · ${n}`} />
            ))}
          </div>
        ))}
      </div>
      <div className="hm-legend muted tiny">
        {t.less}
        {[0, 1, 2, 3, 4].map((l) => (
          <span key={l} className={`hm l${l}`} />
        ))}
        {t.more}
      </div>
    </div>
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
      <PageHead title={t.usage} sub={t.usageSub}>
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
        <div className="stat">
          <span className="muted small">{t.success}</span>
          <strong>{runs.length ? Math.round((runs.filter((r) => r.ok).length / runs.length) * 100) : 0}%</strong>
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
      <h2>{t.activity}</h2>
      <Heatmap runs={state.runs} />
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
function CopyLine({ text }: { text: string }) {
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

function MachinesPanel({ state }: { state: State }) {
  const t = useT();
  const lang = useLang();
  const [name, setName] = useState('');
  const [cap, setCap] = useState(2);
  const [made, setMade] = useState<{ id: string; key: string } | null>(null);
  const { error, guard } = useError();
  const hub = state.settings.publicUrl?.replace(/\/$/, '') || 'http://localhost:4747';
  const appDir = state.mcpPath.replace(/\/mcp\/server\.js$/, '');
  return (
    <>
      <h2>{t.machines}</h2>
      <p className="muted small">{t.machinesSub}</p>
      {state.workers.map((w) => (
        <div key={w.id} className="setting">
          <span className="inline-row" style={{ gap: 8 }}>
            <span className={`status-dot ${w.online ? 'ok' : ''}`} />
            <strong>{w.name}</strong>
            <span className="muted small">
              {w.online ? t.online : t.machineOffline}
              {w.host ? ` · ${w.host}` : ''}
              {w.runtimes?.length ? ` · ${w.runtimes.join(', ')}` : ''}
              {w.running || w.queued ? ` · ${w.running} ▶ ${w.queued} …` : ''}
              {!w.online && w.lastSeen ? ` · ${ago(w.lastSeen, lang)}` : ''}
            </span>
          </span>
          <span className="inline-row" style={{ gap: 6 }}>
            {t.capacity}
            <input type="number" min={1} max={20} defaultValue={w.capacity} onBlur={(e) => actions.updateWorker(w.id, Number(e.target.value))} style={{ width: 60 }} />
            <button className="icon-btn" title={t.delete} onClick={guard(() => actions.deleteWorker(w.id))}>
              <Icon name="trash" size={14} />
            </button>
          </span>
        </div>
      ))}
      <form
        className="channel-form"
        onSubmit={(e) => {
          e.preventDefault();
          guard(async () => {
            setMade(await actions.addWorker(name.trim(), cap));
            setName('');
          })();
        }}
      >
        <input placeholder={t.machineName} value={name} onChange={(e) => setName(e.target.value)} />
        <input type="number" min={1} max={20} value={cap} onChange={(e) => setCap(Number(e.target.value))} style={{ maxWidth: 80, minWidth: 0 }} />
        <button className="btn primary" disabled={!/^[\w.-]+$/.test(name.trim())}>
          <Icon name="plus" size={13} /> {t.addMachine}
        </button>
      </form>
      {error && <div className="error-line">{error}</div>}
      {made && (
        <div className="row-card key-card">
          <strong>{t.keyOnce}</strong>
          <span className="small muted">{t.runCmd}</span>
          <CopyLine text={`node worker/worker.js --hub ${hub} --key ${made.key}`} />
          <span className="tiny muted">
            {t.hubHint} ({appDir})
          </span>
        </div>
      )}
    </>
  );
}

function ChannelsPanel({ state }: { state: State }) {
  const t = useT();
  const [form, setForm] = useState({ kind: 'feishu', name: '', url: '', secret: '' });
  const [msg, setMsg] = useState('');
  const { error, guard } = useError();
  return (
    <>
      <h2>{t.channels}</h2>
      <p className="muted small">{t.channelsSub}</p>
      {state.channels.map((c) => (
        <div key={c.id} className="setting">
          <span className="inline-row" style={{ gap: 8 }}>
            <input type="checkbox" checked={c.enabled} onChange={guard(() => actions.updateChannel(c.id, { enabled: !c.enabled }))} />
            <strong>{c.name}</strong> <span className="label">{c.kind}</span>
            {c.lastError && <span className="error-line">{c.lastError}</span>}
          </span>
          <span className="inline-row" style={{ gap: 6 }}>
            <button className="btn small" onClick={guard(async () => (await actions.testChannel(c.id), setMsg('✓ ' + c.name)))}>
              {t.test}
            </button>
            <button className="icon-btn" title={t.delete} onClick={guard(() => actions.deleteChannel(c.id))}>
              <Icon name="trash" size={14} />
            </button>
          </span>
        </div>
      ))}
      <form
        className="channel-form"
        onSubmit={(e) => {
          e.preventDefault();
          guard(async () => {
            await actions.addChannel({ ...form, name: form.name || form.kind });
            setForm({ kind: form.kind, name: '', url: '', secret: '' });
          })();
        }}
      >
        <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
          <option value="feishu">飞书 / Lark</option>
          <option value="dingtalk">钉钉 DingTalk</option>
          <option value="wecom">企业微信 WeCom</option>
          <option value="slack">Slack</option>
          <option value="webhook">Webhook (JSON)</option>
        </select>
        <input placeholder={t.webhookUrl} value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
        {['feishu', 'dingtalk'].includes(form.kind) && <input placeholder={t.secretOpt} value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} />}
        <button className="btn primary" disabled={!form.url.startsWith('https://')}>
          <Icon name="plus" size={13} /> {t.addChannel}
        </button>
      </form>
      {(error || msg) && <div className={error ? 'error-line' : 'muted small'}>{error || msg}</div>}
      <label className="setting">
        <span>
          {t.publicUrl}
          <small className="muted">{t.publicUrlHint}</small>
        </span>
        <input defaultValue={state.settings.publicUrl || ''} placeholder="https://…" onBlur={(e) => actions.settings({ publicUrl: e.target.value.trim() })} />
      </label>
    </>
  );
}

export const FONT_SIZES = ['90', '100', '110', '120', '135'];

export function SettingsPage({ state, theme, setTheme, lang, setLang, font, setFont }: { state: State; theme: string; setTheme: (v: string) => void; lang: Lang; setLang: (l: Lang) => void; font: string; setFont: (v: string) => void }) {
  const t = useT();
  const s = state.settings;
  const set = (patch: Partial<typeof s>) => actions.settings(patch);
  return (
    <div className="page narrow">
      <PageHead title={t.settings} sub={t.settingsSub} />
      <div className="settings">
        <label className="setting">
          <span>
            {t.concurrency}
            <small className="muted">{t.concurrencyHint}</small>
          </span>
          <input type="number" min={1} max={20} value={s.concurrency} onChange={(e) => set({ concurrency: Math.max(1, Math.min(20, Number(e.target.value))) })} />
        </label>
        <label className="setting">
          <span>{t.defaultRuntime}</span>
          <RuntimeSelect global value={s.defaultRuntime} state={state} onChange={(v) => set({ defaultRuntime: v })} />
        </label>
        <label className="setting">
          <span>{t.leadRuntime}</span>
          <RuntimeSelect global value={s.chiefRuntime} state={state} onChange={(v) => set({ chiefRuntime: v })} />
        </label>
        <label className="setting">
          <span>
            {t.permission}
            <small className="muted">{t.permissionHint}</small>
          </span>
          <select value={s.claudePermissionMode} onChange={(e) => set({ claudePermissionMode: e.target.value })}>
            <option value="acceptEdits">acceptEdits</option>
            <option value="bypassPermissions">bypassPermissions</option>
          </select>
        </label>
        <label className="setting check">
          <input type="checkbox" checked={s.useWorktrees} onChange={(e) => set({ useWorktrees: e.target.checked })} />
          <span>{t.worktrees}</span>
        </label>
        <label className="setting check">
          <input type="checkbox" checked={s.autoStart} onChange={(e) => set({ autoStart: e.target.checked })} />
          <span>{t.autoStart}</span>
        </label>
        <label className="setting check">
          <input type="checkbox" checked={s.planFirst} onChange={(e) => set({ planFirst: e.target.checked })} />
          <span>{t.planFirstDefault}</span>
        </label>

        <h2>{t.quality}</h2>
        <label className="setting check">
          <input type="checkbox" checked={s.verify !== false} onChange={(e) => set({ verify: e.target.checked })} />
          <span>
            {t.verifySetting}
            <small className="muted">{t.noChecks}</small>
          </span>
        </label>
        <label className="setting">
          <span>{t.verifyAttempts}</span>
          <input type="number" min={0} max={5} value={s.verifyAttempts ?? 2} onChange={(e) => set({ verifyAttempts: Math.max(0, Math.min(5, Number(e.target.value))) })} />
        </label>
        <label className="setting">
          <span>
            {t.reviewerSetting}
            <small className="muted">{t.reviewerHint}</small>
          </span>
          <select value={s.reviewer || 'auto'} onChange={(e) => set({ reviewer: e.target.value })}>
            <option value="off">{t.reviewOff}</option>
            <option value="auto">{t.auto}</option>
            {state.runtimes.map((r) => (
              <option key={r.id} value={r.id} disabled={!r.available}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <label className="setting check">
          <input type="checkbox" checked={s.reviewAutoFix !== false} onChange={(e) => set({ reviewAutoFix: e.target.checked })} />
          <span>{t.reviewAutoFix}</span>
        </label>
        <div className="setting">
          <span>
            {t.budget}
            <small className="muted">{t.budgetHint}</small>
          </span>
          <span className="inline-row" style={{ gap: 6 }}>
            <input type="number" min={0} value={s.budgetMinutes ?? 30} onChange={(e) => set({ budgetMinutes: Math.max(0, Number(e.target.value)) })} /> {t.budgetMinutes}
            <input type="number" min={0} step={0.5} value={s.budgetUsd ?? 3} onChange={(e) => set({ budgetUsd: Math.max(0, Number(e.target.value)) })} /> {t.budgetUsd}
          </span>
        </div>

        <ChannelsPanel state={state} />
        <MachinesPanel state={state} />

        <h2>{t.runtimes}</h2>
        {state.runtimes.map((r) => (
          <div key={r.id} className="setting">
            <span className="inline-row">
              <span className={`status-dot ${r.available ? 'ok' : ''}`} /> {r.name}
            </span>
            <span className="muted small mono">{r.available ? r.version : t.notInstalled}</span>
          </div>
        ))}
        <button className="btn" onClick={() => actions.rescanRuntimes()}>
          <Icon name="retry" size={14} /> {t.rescan}
        </button>

        <h2>{t.appearance}</h2>
        <label className="setting">
          <span>{t.theme}</span>
          <div className="seg">
            {(['system', 'light', 'dark'] as const).map((k) => (
              <button key={k} className={theme === k ? 'on' : ''} onClick={() => setTheme(k)}>
                {t[k]}
              </button>
            ))}
          </div>
        </label>
        <label className="setting">
          <span>{t.language}</span>
          <div className="seg">
            {(['en', 'zh'] as const).map((k) => (
              <button key={k} className={lang === k ? 'on' : ''} onClick={() => setLang(k)}>
                {k === 'en' ? 'English' : '中文'}
              </button>
            ))}
          </div>
        </label>
        <label className="setting">
          <span>{t.fontSize}</span>
          <div className="seg">
            {FONT_SIZES.map((k) => (
              <button key={k} className={font === k ? 'on' : ''} onClick={() => setFont(k)} style={{ fontSize: `${(Number(k) / 100) * 12}px` }}>
                A
              </button>
            ))}
          </div>
        </label>
        <div className="setting">
          <span>{t.data}</span>
          <span className="muted small mono">{state.dataDir}</span>
        </div>
        <h2>{t.mcp}</h2>
        <p className="muted small">{t.mcpSub}</p>
        <CopyLine text={`claude mcp add crewboard -- node ${state.mcpPath}`} />
        <CopyLine text={`codex mcp add crewboard -- node ${state.mcpPath}`} />
        <h2>{t.shortcuts}</h2>
        <div className="shortcuts muted small">
          <span><kbd>⌘K</kbd> {t.search}</span>
          <span><kbd>⌘B</kbd> sidebar</span>
          <span><kbd>N</kbd> {t.newTodo}</span>
          <span><kbd>⌘,</kbd> {t.settings}</span>
          <span><kbd>esc</kbd> {t.cancel}</span>
        </div>
      </div>
    </div>
  );
}
