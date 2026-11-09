import { useState } from 'react';
import { actions, ago, COLUMNS, Phase, State, Todo } from './api';
import { Dict, useLang, useT } from './i18n';
import { Avatar, Icon } from './icons';

export function PhaseBadge({ phase }: { phase: Phase }) {
  const t = useT();
  return <span className={`phase phase-${phase}`}>{t[`ph_${phase}` as keyof Dict]}</span>;
}

function Card({ todo, state, onOpen }: { todo: Todo; state: State; onOpen: (id: string) => void }) {
  const lang = useLang();
  const t = useT();
  const agent = state.agents.find((a) => a.id === todo.agentId);
  const project = state.projects.find((p) => p.id === todo.projectId);
  const running = todo.phase === 'planning' || todo.phase === 'building';
  return (
    <article
      className={`card ${running ? 'running' : ''}`}
      draggable
      tabIndex={0}
      onDragStart={(e) => e.dataTransfer.setData('text/todo', todo.id)}
      onClick={() => onOpen(todo.id)}
      onKeyDown={(e) => e.key === 'Enter' && onOpen(todo.id)}
    >
      <div className="card-title">{todo.title}</div>
      <div className="card-meta">
        <span className="num">#{todo.number}</span>
        {todo.labels.map((l) => (
          <span key={l} className={`label label-${l}`}>
            {l}
          </span>
        ))}
        {todo.stage ? (
          <span className="phase phase-building">{t[`stage_${todo.stage}` as keyof Dict]}</span>
        ) : (
          !['todo', 'done'].includes(todo.phase) && <PhaseBadge phase={todo.phase} />
        )}
        {todo.phase === 'review' && todo.checks && <span className={`label ${todo.checks.passed ? 'label-infra' : 'label-bug'}`}>{todo.checks.passed ? '✓' : '✗'} {t.checks}</span>}
        {todo.phase === 'review' && todo.review && todo.review.findings.some((f) => !f.fixed && f.severity !== 'low') && <span className="label label-bug">AI ⚠</span>}
      </div>
      <div className="card-foot">
        <span className="muted small">
          {project ? `${project.name} · ` : ''}
          {ago(todo.updatedAt, lang)}
        </span>
        <Avatar name={agent?.name} color={agent?.color} size={18} />
      </div>
      {running && <div className="progress-bar" />}
    </article>
  );
}

export function Board({ state, filter, projectId, onOpen }: { state: State; filter: string; projectId: string | null; onOpen: (id: string) => void }) {
  const t = useT();
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState('');
  const q = filter.trim().toLowerCase();
  const todos = state.todos
    .filter((x) => !projectId || x.projectId === projectId)
    .filter((x) => !q || `#${x.number} ${x.title} ${x.labels.join(' ')} ${state.agents.find((a) => a.id === x.agentId)?.name || ''}`.toLowerCase().includes(q))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const weekAgo = Date.now() - 7 * 864e5;

  const drop = async (col: (typeof COLUMNS)[number], id: string) => {
    setOver(null);
    const todo = state.todos.find((x) => x.id === id);
    if (!todo || col.phases.includes(todo.phase)) return;
    try {
      setError('');
      await actions.act(id, 'phase', { phase: col.drop });
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <div className="board-wrap">
      {error && (
        <div className="toast err" onClick={() => setError('')}>
          {error}
        </div>
      )}
      <div className="board">
        {COLUMNS.map((col) => {
          let items = todos.filter((x) => col.phases.includes(x.phase));
          if (col.key === 'done') items = items.filter((x) => Date.parse(x.updatedAt) > weekAgo);
          return (
            <section
              key={col.key}
              className={`column ${over === col.key ? 'over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(col.key);
              }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => drop(col, e.dataTransfer.getData('text/todo'))}
            >
              <header>
                <span className="dot" style={{ background: col.dot }} />
                <span>{t[`col_${col.key}` as keyof Dict]}</span>
                <span className="count">{items.length}</span>
                {col.key === 'done' && <span className="muted small grow-right">7d</span>}
              </header>
              <div className="cards">
                {items.length === 0 && <p className="empty">{t[`empty_${col.key}` as keyof Dict]}</p>}
                {items.map((x) => (
                  <Card key={x.id} todo={x} state={state} onOpen={onOpen} />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function NewTodo({ state, projectId, onClose, onCreated }: { state: State; projectId: string | null; onClose: () => void; onCreated: (id: string) => void }) {
  const t = useT();
  const [form, setForm] = useState({
    title: '',
    description: '',
    agentId: '',
    projectId: projectId || state.projects[0]?.id || '',
    labels: '',
    mode: state.settings.planFirst ? 'plan' : 'run',
  });
  const [error, setError] = useState('');
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const submit = async (start: boolean) => {
    try {
      const todo = await actions.createTodo({
        title: form.title,
        description: form.description,
        agentId: form.agentId || undefined,
        projectId: form.projectId || null,
        labels: form.labels.split(/[,\s]+/).filter(Boolean),
        mode: form.mode as 'plan' | 'run',
        start,
      } as any);
      onCreated(todo.id);
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="modal"
        onSubmit={(e) => {
          e.preventDefault();
          submit(true);
        }}
      >
        <h2>{t.newTodo}</h2>
        <input autoFocus placeholder={t.title} value={form.title} onChange={(e) => set('title', e.target.value)} />
        <textarea placeholder={t.description} rows={4} value={form.description} onChange={(e) => set('description', e.target.value)} />
        <div className="grid2">
          <label>
            {t.agent}
            <select value={form.agentId} onChange={(e) => set('agentId', e.target.value)}>
              <option value="">{t.auto}</option>
              {state.agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.project}
            <select value={form.projectId} onChange={(e) => set('projectId', e.target.value)}>
              <option value="">{t.noProject}</option>
              {state.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.labels}
            <input placeholder="feature, bug" value={form.labels} onChange={(e) => set('labels', e.target.value)} />
          </label>
          <label>
            {t.mode}
            <div className="seg">
              {(['run', 'plan'] as const).map((m) => (
                <button type="button" key={m} className={form.mode === m ? 'on' : ''} onClick={() => set('mode', m)}>
                  {m === 'plan' ? t.planFirst : t.runNow}
                </button>
              ))}
            </div>
          </label>
        </div>
        {error && <div className="error-line">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            {t.cancel}
          </button>
          <button type="button" className="btn" disabled={!form.title.trim()} onClick={() => submit(false)}>
            {t.create}
          </button>
          <button type="submit" className="btn primary" disabled={!form.title.trim()}>
            <Icon name="play" size={13} /> {t.createStart}
          </button>
        </div>
      </form>
    </div>
  );
}
