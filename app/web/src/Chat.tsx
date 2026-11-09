import { useEffect, useRef, useState } from 'react';
import { actions, State } from './api';
import { useLang, useT } from './i18n';
import { Icon } from './icons';
import type { Page } from './Palette';

/** Renders text, turning "#123" into links that open that todo. */
export function RichText({ text, state, onOpen }: { text: string; state: State; onOpen: (id: string) => void }) {
  const parts = text.split(/(#\d{1,6}\b|`[^`]+`)/g);
  return (
    <>
      {parts.map((p, i) => {
        if (/^#\d+$/.test(p)) {
          const t = state.todos.find((x) => x.number === Number(p.slice(1)));
          if (t)
            return (
              <button key={i} className="ref" onClick={() => onOpen(t.id)}>
                {p}
              </button>
            );
        }
        if (/^`[^`]+`$/.test(p)) return <code key={i}>{p.slice(1, -1)}</code>;
        return <span key={i}>{p}</span>;
      })}
    </>
  );
}

const pref = (k: string) => {
  try {
    return localStorage.getItem('crewboard.' + k);
  } catch {
    return null;
  }
};
const setPref = (k: string, v: string) => {
  try {
    localStorage.setItem('crewboard.' + k, v);
  } catch {}
};

/** First-run checklist: what is still missing before the team can work. */
function Setup({ state, onGo }: { state: State; onGo: (p: Page) => void }) {
  const t = useT();
  const [hidden, setHidden] = useState(pref('setupHidden') === '1');
  const realRuntime = state.runtimes.some((r) => r.available && r.id !== 'demo');
  const steps = [
    { done: realRuntime || state.settings.defaultRuntime === 'demo', label: t.setupRuntime, hint: realRuntime ? '' : t.setupRuntimeHint, go: 'settings' as Page },
    { done: state.agents.length > 0, label: t.setupTeam, go: 'agents' as Page },
    { done: state.projects.length > 0, label: t.setupProject, go: 'projects' as Page },
    { done: state.todos.length > 0, label: t.setupFirst, go: null },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (!left || hidden) return null;
  return (
    <div className="setup">
      <div className="setup-head">
        <strong>{t.setupTitle}</strong>
        <span className="muted small">
          {steps.length - left}/{steps.length}
        </span>
        <span className="grow" />
        <button className="icon-btn" title={t.hide} onClick={() => (setPref('setupHidden', '1'), setHidden(true))}>
          <Icon name="x" size={14} />
        </button>
      </div>
      <div className="setup-bar">
        <span style={{ width: `${((steps.length - left) / steps.length) * 100}%` }} />
      </div>
      {steps.map((s, i) => (
        <button key={i} className={`setup-step ${s.done ? 'done' : ''}`} disabled={!s.go} onClick={() => s.go && onGo(s.go)}>
          <span className="tick">{s.done ? <Icon name="check" size={12} /> : i + 1}</span>
          <span className="grow">
            {s.label}
            {!s.done && s.hint && <small className="muted"> · {s.hint}</small>}
          </span>
        </button>
      ))}
    </div>
  );
}

function Starters({ state, onSend, onGo }: { state: State; onSend: (text: string) => void; onGo: (p: Page) => void }) {
  const t = useT();
  const realRuntime = state.runtimes.some((r) => r.available && r.id !== 'demo');
  const items: { icon: string; label: string; sub: string; run: () => void }[] = [
    { icon: 'folder', label: t.starterImport, sub: t.starterImportSub, run: () => onGo('projects') },
    { icon: 'spark', label: t.starterGame, sub: t.starterGameSub, run: () => onSend(t.starterGamePrompt) },
    { icon: 'clock', label: t.starterDigest, sub: t.starterDigestSub, run: () => onSend(t.starterDigestPrompt) },
  ];
  if (!realRuntime || state.settings.defaultRuntime !== 'demo')
    items.push({ icon: 'play', label: t.starterDemo, sub: t.starterDemoSub, run: () => actions.settings({ defaultRuntime: 'demo', chiefRuntime: 'demo' }) });
  return (
    <div className="starters">
      <p className="hint">{t.leadEmpty}</p>
      {items.map((it) => (
        <button key={it.label} className="starter" onClick={it.run}>
          <Icon name={it.icon} size={16} />
          <span>
            <strong>{it.label}</strong>
            <small className="muted">{it.sub}</small>
          </span>
        </button>
      ))}
    </div>
  );
}

export function Chat({ state, projectId, onOpen, onGo }: { state: State; projectId: string | null; onOpen: (id: string) => void; onGo: (p: Page) => void }) {
  const t = useT();
  const lang = useLang();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [topicId, setTopicId] = useState<string | null>(pref('topic'));
  const [showTopics, setShowTopics] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const agentByName = Object.fromEntries(state.agents.map((a) => [a.name, a]));

  const open = state.topics.filter((x) => !x.archived).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const archived = state.topics.filter((x) => x.archived);
  // A topic id of "new" means a fresh, not-yet-created topic.
  const topic = topicId === 'new' ? null : state.topics.find((x) => x.id === topicId) || open[0] || null;
  const messages = topic ? state.chief.filter((m) => m.topicId === topic.id) : [];
  const choose = (id: string) => {
    setTopicId(id);
    setPref('topic', id);
    setShowTopics(false);
  };

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [messages.length, state.chiefBusy, topic?.id]);

  const send = async (raw = text) => {
    const v = raw.trim();
    if (!v) return;
    setText('');
    setError('');
    try {
      let tid = topic?.id;
      if (!tid) {
        tid = (await actions.newTopic()).id;
        choose(tid);
      }
      await actions.say(v, projectId, tid);
    } catch (e: any) {
      setError(e.message);
      setText(v);
    }
  };

  const fmtDay = (iso: string) => new Date(iso).toLocaleDateString(lang === 'zh' ? 'zh-CN' : undefined, { month: 'short', day: 'numeric' });

  return (
    <section className="chat">
      <header className="panel-head">
        <span className="lead-badge">
          <Icon name="spark" size={14} />
        </span>
        <button className="topic-btn" onClick={() => setShowTopics((s) => !s)} title={t.topics}>
          <strong className="ellipsis">{topic?.title || t.newTopic}</strong>
          <span className="muted">▾</span>
        </button>
        <span className="grow" />
        <button className="icon-btn" title={t.newTopic} onClick={() => choose('new')}>
          <Icon name="plus" size={15} />
        </button>
        {topic && (
          <button className="icon-btn" title={t.archive} onClick={() => actions.updateTopic(topic.id, { archived: true }).then(() => choose(open.find((x) => x.id !== topic.id)?.id || 'new'))}>
            <Icon name="archive" size={15} />
          </button>
        )}
      </header>
      {showTopics && (
        <div className="topic-list">
          <button className="topic-item" onClick={() => choose('new')}>
            <Icon name="plus" size={14} /> {t.newTopic}
          </button>
          {open.map((x) => (
            <button key={x.id} className={`topic-item ${x.id === topic?.id ? 'on' : ''}`} onClick={() => choose(x.id)}>
              <span className="grow ellipsis">{x.title || t.newTopic}</span>
              <span className="muted small">{fmtDay(x.updatedAt)}</span>
            </button>
          ))}
          {archived.length > 0 && (
            <button className="topic-item muted" onClick={() => setShowArchived((s) => !s)}>
              <Icon name="archive" size={14} /> {t.archived} ({archived.length})
            </button>
          )}
          {showArchived &&
            archived.map((x) => (
              <div key={x.id} className="topic-item archived">
                <span className="grow ellipsis">{x.title || t.newTopic}</span>
                <button className="btn ghost small" onClick={() => actions.updateTopic(x.id, { archived: false }).then(() => choose(x.id))}>
                  {t.restore}
                </button>
                <button className="icon-btn" title={t.delete} onClick={() => confirm(`${t.delete}: ${x.title}?`) && actions.deleteTopic(x.id)}>
                  <Icon name="trash" size={14} />
                </button>
              </div>
            ))}
        </div>
      )}
      <div className="chat-list" ref={list}>
        <Setup state={state} onGo={onGo} />
        {messages.length === 0 && <Starters state={state} onSend={send} onGo={onGo} />}
        {messages.map((m) => (
          <div key={m.id} className={`bubble ${m.role} ${m.error ? 'err' : ''}`}>
            {m.text.split('\n').map((line, i) => {
              const assigned = line.match(/^(#\d+ .*) → (.*)$/);
              if (assigned) {
                const a = agentByName[assigned[2]];
                return (
                  <div key={i} className="assigned">
                    <span>
                      <RichText text={assigned[1]} state={state} onOpen={onOpen} />
                    </span>
                    <span className="who" style={{ color: a?.color }}>
                      {assigned[2]}
                    </span>
                  </div>
                );
              }
              return (
                <div key={i}>
                  <RichText text={line} state={state} onOpen={onOpen} />
                </div>
              );
            })}
            <time>{new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
          </div>
        ))}
        {state.chiefBusy && <div className="bubble chief typing">{t.thinking}</div>}
      </div>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          value={text}
          placeholder={t.askPlaceholder}
          rows={2}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        {error && <div className="error-line">{error}</div>}
        <div className="composer-row">
          <span className="hint small">⏎ {t.send} · ⇧⏎ {t.newline}</span>
          <button className="send" type="submit" disabled={!text.trim()} aria-label={t.send}>
            <Icon name="send" size={15} />
          </button>
        </div>
      </form>
    </section>
  );
}
