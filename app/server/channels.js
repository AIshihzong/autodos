// Notification channels: chat-bot webhooks (Feishu/Lark, DingTalk, WeCom, Slack) or any JSON webhook.
import crypto from 'node:crypto';

export const CHANNEL_KINDS = ['feishu', 'dingtalk', 'wecom', 'slack', 'webhook'];

function payload(ch, text, extra) {
  const ts = Math.floor(Date.now() / 1000);
  switch (ch.kind) {
    case 'feishu': {
      const body = { msg_type: 'text', content: { text } };
      if (ch.secret) {
        // Feishu custom bot signing: HMAC-SHA256 keyed by "timestamp\nsecret" over an empty message.
        body.timestamp = String(ts);
        body.sign = crypto.createHmac('sha256', `${ts}\n${ch.secret}`).update('').digest('base64');
      }
      return { url: ch.url, body };
    }
    case 'dingtalk': {
      let url = ch.url;
      if (ch.secret) {
        const ms = Date.now();
        const sign = crypto.createHmac('sha256', ch.secret).update(`${ms}\n${ch.secret}`).digest('base64');
        url += `${url.includes('?') ? '&' : '?'}timestamp=${ms}&sign=${encodeURIComponent(sign)}`;
      }
      return { url, body: { msgtype: 'text', text: { content: text } } };
    }
    case 'wecom':
      return { url: ch.url, body: { msgtype: 'text', text: { content: text } } };
    case 'slack':
      return { url: ch.url, body: { text } };
    default:
      return { url: ch.url, body: { text, ...extra } };
  }
}

export async function send(ch, text, extra = {}) {
  const { url, body } = payload(ch, text, extra);
  if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error('Channel URL must be https');
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  const out = await res.text().catch(() => '');
  // Feishu and DingTalk answer 200 with an error code in the body.
  let code = 0;
  try {
    const j = JSON.parse(out);
    code = j.code ?? j.errcode ?? j.StatusCode ?? 0;
  } catch {}
  if (!res.ok || code) throw new Error(`${ch.kind} answered ${res.status}${code ? ` code ${code}` : ''}: ${out.slice(0, 200)}`);
  return true;
}

/** Wire the runner's gate events to every enabled channel. */
export function attachChannels(store, runner) {
  const text = (t) => {
    const url = store.data.settings.publicUrl ? `\n${store.data.settings.publicUrl.replace(/\/$/, '')}/#todo=${t.number}` : '';
    const head = `#${t.number} ${t.title}`;
    switch (t.phase) {
      case 'asking':
        return `❓ ${head}\n${t.question?.text || ''}${t.question?.options?.length ? '\n' + t.question.options.map((o, i) => `${i + 1}. ${o}`).join('\n') : ''}${url}`;
      case 'confirm':
        return `📝 ${head}: plan ready to confirm${url}`;
      case 'review':
        return `✅ ${head}: ready for review${t.checks ? (t.checks.passed ? ' · checks passed' : ' · checks failing') : ''}${url}`;
      case 'failed':
        return `⚠️ ${head} failed: ${t.error || ''}${url}`;
      default:
        return null;
    }
  };
  runner.on('phase', (t) => {
    if (t.tell === 'never') return;
    const msg = text(t);
    if (!msg) return;
    for (const ch of store.data.channels || []) {
      if (!ch.enabled) continue;
      send(ch, msg, { todo: t.number, phase: t.phase }).then(
        () => ((ch.lastError = null), (ch.lastSentAt = new Date().toISOString())),
        (e) => (ch.lastError = e.message),
      ).finally(() => store.changed());
    }
  });
}
