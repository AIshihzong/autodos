import { useEffect, useRef, useState } from 'react';
import { actions, State } from './api';
import { useT } from './i18n';
import { Icon } from './icons';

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

export function Chat({ state, projectId, onOpen }: { state: State; projectId: string | null; onOpen: (id: string) => void }) {
  const t = useT();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const agentByName = Object.fromEntries(state.agents.map((a) => [a.name, a]));

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [state.chief.length, state.chiefBusy]);

  const send = async () => {
    const v = text.trim();
    if (!v) return;
    setText('');
    setError('');
    try {
      await actions.say(v, projectId);
    } catch (e: any) {
      setError(e.message);
      setText(v);
    }
  };

  return (
    <section className="chat">
      <header className="panel-head">
        <span className="lead-badge">
          <Icon name="spark" size={14} />
        </span>
        <strong>{t.lead}</strong>
        <span className="grow" />
        {state.chief.length > 0 && (
          <button className="icon-btn" title={t.clearChat} onClick={() => actions.clearChat()}>
            <Icon name="trash" size={15} />
          </button>
        )}
      </header>
      <div className="chat-list" ref={list}>
        {state.chief.length === 0 && <p className="hint pad">{t.leadEmpty}</p>}
        {state.chief.map((m) => (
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
