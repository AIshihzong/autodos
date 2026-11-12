// The acceptance checklist: what a task has to show before it counts as delivered.
// Before work starts the task's acceptance points become numbered items (A1, A2…) in the agent's
// instructions. The agent ends its delivery with proof for every item (a test output, an API response,
// a screenshot file). Whether each item has proof is checked by code, never by a model: an item without
// proof goes back to the agent by name. Only a complete delivery reaches the content review.
import { safeName } from './evidence.js';

const MAX_ITEMS = 12;
const zh = (s) => /[一-鿿]/.test(String(s || ''));
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 400);
const number = (texts) => texts.map(clean).filter(Boolean).slice(0, MAX_ITEMS).map((text, i) => ({ id: `A${i + 1}`, text }));

const HEADER = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?\s*(?:验收(?:标准|要点|检查|条件|项)?|acceptance(?:\s+(?:criteria|checks?|points?))?)\s*(?:\*\*|__)?\s*(?:[:：]\s*(.*))?(?:\*\*|__)?\s*$/i;
const BULLET = /^\s*(?:[-*•·]|\d+[.)、]|[(（]\d+[)）])\s*(.+)$/;

/** The acceptance points written in a task description under "验收：" / "Acceptance:", one per item. */
export function parseAcceptance(description) {
  const lines = String(description || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(HEADER);
    if (!m) continue;
    const inline = (m[1] || '').replace(/(?:\*\*|__)\s*$/, '').trim();
    const items = [];
    let plain = false;
    let gap = false;
    const section = (l) => /^\s*[^\s:：]{1,16}[:：]/.test(l) || HEADER.test(l); // "约束：…": the next part of the description
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j];
      if (!l.trim()) {
        if (items.length) break;
        gap = true;
        continue;
      }
      const b = l.match(BULLET);
      if (b && !plain) items.push(b[1]);
      else if (items.length && !plain && /^\s+\S/.test(l)) items[items.length - 1] += ` ${l.trim()}`; // a wrapped bullet
      else if ((plain || (!items.length && !inline && !gap)) && !section(l)) (plain = true), items.push(l); // plain lines right under the heading, up to the next blank one
      else break;
    }
    // "验收: a; b" on one line (the form a requirement card leaves on its todos).
    const out = items.length ? (inline ? [inline, ...items] : items) : inline.split(/\s*[;；]\s*/);
    const list = number(out);
    if (list.length) return list;
  }
  return [];
}

/**
 * The checklist of a todo: the acceptance points of the requirement card the customer confirmed, else the
 * "验收" section of its description. Neither: no checklist, and the todo runs as it always did.
 */
export function buildChecklist(t, requirements = []) {
  const card = t.requirementId && requirements.find((r) => r.id === t.requirementId);
  const fromCard = number(card?.acceptance || []);
  if (fromCard.length) return { source: 'requirement', ref: `R${card.number}`, items: fromCard };
  const fromText = parseAcceptance(t.description);
  if (fromText.length) return { source: 'description', items: fromText };
  return null;
}

const FENCE = '```';

/** What the agent is told: the items, and how to prove each one at the end. */
export function checklistBlock(checklist, { reminder = false, cn = zh(checklist?.items?.map((x) => x.text).join('')) } = {}) {
  const items = checklist?.items || [];
  if (!items.length) return '';
  const list = items.map((x) => `${x.id}. ${x.text}`).join('\n');
  const example = `${FENCE}checklist\n[${items.slice(0, 2).map((x) => `{"id": "${x.id}", "result": "pass", "evidence": "<${cn ? '原文片段：测试输出、接口返回或命令输出' : 'verbatim excerpt: test output, API response or command output'}>", "files": []}`).join(',\n ')}${items.length > 2 ? ',\n …' : ''}]\n${FENCE}`;
  if (cn) {
    const from = checklist.source === 'requirement' ? `来自客户确认的需求 ${checklist.ref}` : '来自任务描述的“验收”段';
    return [
      reminder ? `验收清单（${from}）仍然有效，这次交付要重新逐条自证：` : `验收清单（${from}）。这是你自己的检查清单：开工前读一遍，收工前逐条自证。`,
      list,
      `收工时在回复的最后附上下面这样的块，每个编号一条，一条都不能少，块后面不要再写别的：\n${example}`,
      '规则：result 写 "pass" 或 "fail"，没做到就如实写 fail。evidence 写你实际运行或看到的原文片段（测试输出、接口返回、命令输出），不是“已完成”这类描述。有界面的条目把截图存进 .autodos/evidence/，在 files 里写文件名；没有界面的条目不需要截图。evidence 和 files 都为空的条目会被直接退回，并点名是哪一条。',
    ].join('\n\n');
  }
  const from = checklist.source === 'requirement' ? `from requirement ${checklist.ref} the customer confirmed` : 'from the acceptance section of this task';
  return [
    reminder ? `The acceptance checklist (${from}) still applies; prove every item again for this delivery:` : `Acceptance checklist (${from}). This is your own checklist: read it before you start, and prove every item before you finish.`,
    list,
    `End your final reply with a block like this, one entry for every id, none left out, and nothing after it:\n${example}`,
    'Rules: "result" is "pass" or "fail"; say fail honestly when an item is not met. "evidence" is a verbatim excerpt of what you actually ran or saw (test output, an API response, command output), not a statement such as "done". For an item with a user interface, save a screenshot in .autodos/evidence/ and name the file in "files"; an item without one needs no screenshot. An item whose "evidence" and "files" are both empty is sent straight back, by its id.',
  ].join('\n\n');
}

/** The ```checklist block at the end of a delivery. Null when there is none; `error` when it cannot be read. */
export function parseProof(text) {
  const s = String(text || '');
  const at = s.lastIndexOf(`${FENCE}checklist`);
  if (at < 0) return null;
  const rest = s.slice(at + `${FENCE}checklist`.length);
  const end = rest.lastIndexOf(FENCE);
  const body = (end >= 0 ? rest.slice(0, end) : rest).trim();
  const before = s.slice(0, at).trim();
  // Text after the closing fence stays part of the message.
  const after = end >= 0 ? rest.slice(end + FENCE.length).trim() : '';
  const message = [before, after].filter(Boolean).join('\n\n');
  try {
    const a = body.indexOf('[');
    const b = body.lastIndexOf(']');
    const j = JSON.parse(a >= 0 && b > a ? body.slice(a, b + 1) : body);
    const entries = (Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : []).filter((x) => x && typeof x === 'object');
    return { entries, message };
  } catch {
    return { entries: [], message, error: true };
  }
}

/** Words that stand where proof should be, and prove nothing. */
const EMPTY = /^(?:n\/?a|none|null|nil|todo|tbd|ok|done|pass(?:ed)?|yes|same|see above|as above|无|没有|暂无|略|同上|见上|见上文|如上|已完成|完成|通过|已通过|已验证)?$/i;
export const hasText = (s) => !EMPTY.test(String(s || '').replace(/^[\s\-—–.。…<>()（）]+|[\s\-—–.。…<>()（）]+$/g, ''));

/**
 * Hold the agent's proof against the checklist. Deterministic: an item is proven when it has evidence text
 * that is not a placeholder, or names a file that really is among the kept evidence files.
 */
export function checkProof(checklist, parsed, files = []) {
  const kept = new Set((files || []).map((f) => f.name));
  const byId = new Map();
  for (const e of parsed?.entries || []) {
    const key = String(e.id ?? '').trim().toUpperCase();
    if (key) byId.set(key, e); // the last entry for an id is the one that counts
  }
  const items = (checklist?.items || []).map((x) => {
    const e = byId.get(x.id) || null;
    const raw = e ? (typeof e.evidence === 'string' ? e.evidence : e.evidence == null ? '' : JSON.stringify(e.evidence)) : '';
    const evidence = hasText(raw) ? raw.trim().slice(0, 4000) : '';
    const named = e ? (Array.isArray(e.files) ? e.files : e.files ? [e.files] : []).map((f) => safeName(String(f))).filter(Boolean) : [];
    const found = [...new Set(named.filter((f) => kept.has(f)))].slice(0, 10);
    const absent = [...new Set(named.filter((f) => !kept.has(f)))].slice(0, 10);
    return {
      id: x.id,
      text: x.text,
      result: e ? (/^(fail|failed|no|false|不通过|未通过|失败)$/i.test(String(e.result ?? '').trim()) || e.result === false ? 'fail' : 'pass') : '',
      evidence,
      files: found,
      ...(absent.length ? { absent } : {}),
      ok: !!evidence || found.length > 0,
    };
  });
  return { items, missing: items.filter((x) => !x.ok).map((x) => x.id), failed: items.filter((x) => x.ok && x.result === 'fail').map((x) => x.id), ...(parsed?.error ? { unreadable: true } : {}), ...(parsed ? {} : { absent: true }) };
}

/** Ids of checklist items the delivery leaves unproven. Empty when there is no checklist. */
export function missingProof(t) {
  const items = t.checklist?.items || [];
  if (!items.length) return [];
  if (!t.proof) return items.map((x) => x.id);
  const ok = new Set((t.proof.items || []).filter((x) => x.ok).map((x) => x.id));
  return items.filter((x) => !ok.has(x.id)).map((x) => x.id);
}

/** Ids the agent itself reports as not met (with proof). */
export function failedItems(t) {
  if (!t.checklist?.items?.length) return [];
  return (t.proof?.items || []).filter((x) => x.ok && x.result === 'fail').map((x) => x.id);
}

/** The send-back note for a delivery with unproven items: which ones, by id and text. Written by code. */
export function sendBackText(t, missing = missingProof(t)) {
  const items = (t.checklist?.items || []).filter((x) => missing.includes(x.id));
  const cn = zh(t.title + items.map((x) => x.text).join(''));
  const why = (x) => {
    const p = (t.proof?.items || []).find((y) => y.id === x.id);
    if (p?.absent?.length) return cn ? `（写了文件 ${p.absent.join('、')}，但 .autodos/evidence/ 里没有）` : ` (names ${p.absent.join(', ')}, which is not in .autodos/evidence/)`;
    return '';
  };
  const list = items.map((x) => `- ${x.id}. ${x.text}${why(x)}`).join('\n');
  const all = t.checklist.items.length;
  if (cn) {
    const head = !t.proof || t.proof.absent ? `交付里没有验收清单的自证块，${all} 条都缺证据：` : t.proof.unreadable ? `交付里的 checklist 块不是合法 JSON，读不出证据。缺证据的条目：` : `验收清单有 ${items.length} 条缺证据（共 ${all} 条），退回补齐：`;
    return `${head}\n${list}\n\n请逐条实际验证，然后在回复最后重新提交完整的 ${FENCE}checklist 块（每个编号都要有，不只是缺的这几条）。evidence 写测试输出、接口返回或命令输出的原文片段；截图存进 .autodos/evidence/ 并在 files 里写文件名。确实做不到的条目写 "result": "fail" 并附上说明原因的输出。`;
  }
  const head = !t.proof || t.proof.absent ? `The delivery has no checklist block, so all ${all} acceptance items lack evidence:` : t.proof.unreadable ? 'The checklist block in the delivery is not valid JSON, so no evidence could be read. Items without evidence:' : `${items.length} of ${all} acceptance items have no evidence. Sent back to complete:`;
  return `${head}\n${list}\n\nVerify each one for real, then end your reply with the full ${FENCE}checklist block again (every id, not only the missing ones). "evidence" is a verbatim excerpt of test output, an API response or command output; screenshots go in .autodos/evidence/ with the file name in "files". For an item that cannot be met, write "result": "fail" with the output that shows why.`;
}

/** One line naming the unproven items, for system messages and gate reasons. */
export const missingLine = (missing) => `checklist item${missing.length > 1 ? 's' : ''} ${missing.join(', ')} ${missing.length > 1 ? 'have' : 'has'} no evidence`;
