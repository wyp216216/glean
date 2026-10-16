'use strict';
/* ==================================================================
 * ai/compact.js —— v2.19 A 批 A · ③ 上下文压缩与预算（纯函数，零副作用）
 *
 * 契约 1（轮原子性，见 2026-10-16_v2.19_A批A开工前门禁影响清单 §二）：
 *   C1-1 折叠单位 = **一整轮**：该轮的 assistant(tool_calls) + 其全部 tool 回填消息，
 *        **成组进出**（绝不单折其一，否则下一轮 OpenAI 400）。
 *   C1-2 **永远保留** system 与**最近 1 整轮**（无论超预算多少，最后一道防线不折）。
 *   C1-3 折叠动作必须**写进返回体**（compacted / folds，可解释，禁止静默折叠）。
 *
 * 预算口径：用**字符数近似 token**（守「零第三方依赖」红线，不引 tokenizer）。
 * 折叠策略：超预算按「**最旧优先**」折叠更早轮次的工具结果 → 单行摘要
 *   （工具名 + 成败 + 首 N 字）。
 *
 * 硬约束（与 tools/*.js 同款）：CommonJS；零第三方依赖；不 require('electron')；
 *   不写 stdout；纯函数（不改入参、无 IO）。
 *
 * 本文件为**纯函数模块**，可被 _check_v219_a.js 直接 require 断言，不触发 ai/index.js
 * 的 createAi/IPC 面（见清单 §2.4）。
 * ================================================================== */

// ---------- 常量（具名，供门禁锚定，避免裸值） ----------
const DEFAULT_BUDGET_CHARS = 24000;   // 默认预算（字符近似）
const DEFAULT_KEEP_RECENT_TURNS = 1;  // 默认保留最近整轮数（契约 1 C1-2 的「最近 1 整轮」）
const HARD_KEEP_RECENT_TURNS = 8;     // 保留轮数硬上限（防配置写大数导致永不折叠）
const SUMMARY_HEAD_CHARS = 120;       // 折叠摘要保留的首段字符数
const MIN_KEEP_TURNS = 1;             // 折叠率上限硬钉：至少保留 1 整轮（保留原文）

/** 单条消息的字符近似长度（content 字符串 + tool_calls 序列化） */
function charsOf(m) {
  if (!m || typeof m !== 'object') return 0;
  let n = 0;
  if (typeof m.content === 'string') n += m.content.length;
  else if (m.content != null) { try { n += JSON.stringify(m.content).length; } catch (_) {} }
  if (Array.isArray(m.tool_calls)) { try { n += JSON.stringify(m.tool_calls).length; } catch (_) {} }
  return n;
}

/** 估算整段会话字符数 */
function estimateChars(messages) {
  let n = 0;
  for (const m of (messages || [])) n += charsOf(m);
  return n;
}

/**
 * splitTurns(messages) -> { head, turns }
 *   head：开头的 system 消息（可能有 0..n 条）
 *   turns：其余消息按「轮」切分，每轮 = 一个 [assistant(可能带 tool_calls) + 其后连续 tool 消息]
 *          或以 user/assistant 文本消息为边界的单元。
 *   切分规则（成组）：一条 assistant 带 tool_calls → 其后紧跟的、tool_call_id 落在该 assistant
 *     的 tool_calls 集合内的 tool 消息，全部并入该轮。
 */
function splitTurns(messages) {
  const list = Array.isArray(messages) ? messages : [];
  const head = [];
  const turns = [];
  let i = 0;
  // 前导 system 归 head
  while (i < list.length && list[i] && list[i].role === 'system') { head.push(list[i]); i++; }
  while (i < list.length) {
    const m = list[i];
    if (m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const ids = new Set();
      for (const tc of m.tool_calls) if (tc && tc.id) ids.add(tc.id);
      const group = [m];
      let j = i + 1;
      // 成组：其后全部 tool 消息（且 tool_call_id 属于本轮）并入
      while (j < list.length && list[j] && list[j].role === 'tool' && ids.has(list[j].tool_call_id)) {
        group.push(list[j]); j++;
      }
      turns.push({ kind: 'tool-round', messages: group });
      i = j;
    } else {
      // 其余消息各自成「单元」（user 文本 / assistant 文本 / 无 tool_calls 的 assistant 等）
      turns.push({ kind: 'single', messages: [m] });
      i++;
    }
  }
  return { head: head, turns: turns };
}

/** 把一条 tool 消息折成单行摘要（工具名 + 成败 + 首 N 字） */
function safeStr(v) { try { return JSON.stringify(v); } catch (_) { return String(v); } }

/**
 * compactMessages(messages, opts) -> { messages, compacted, folds, chars }
 *   opts.budgetChars     : 字符预算（近似 token），非有限数 → 默认
 *   opts.keepRecentTurns : 保留最近整轮数（≥1，钳到硬上限），缺省 1
 *   纯函数：不修改入参；返回全新数组。
 */
/* v2.19_A_COMPACT_BEGIN */
function compactMessages(messages, opts) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  const list = Array.isArray(messages) ? messages.slice() : [];
  const budget = (typeof o.budgetChars === 'number' && Number.isFinite(o.budgetChars) && o.budgetChars > 0)
    ? o.budgetChars : DEFAULT_BUDGET_CHARS;
  let keepTurns = (typeof o.keepRecentTurns === 'number' && Number.isFinite(o.keepRecentTurns))
    ? Math.floor(o.keepRecentTurns) : DEFAULT_KEEP_RECENT_TURNS;
  keepTurns = Math.max(MIN_KEEP_TURNS, Math.min(HARD_KEEP_RECENT_TURNS, keepTurns));

  const { head, turns } = splitTurns(list);
  const folds = [];

  // 预算充足 → 不折（原样返回，compacted=false）
  if (estimateChars(list) <= budget) {
    return { messages: list, compacted: false, folds: [], chars: estimateChars(list) };
  }

  // 保留最近 keepTurns 轮原文；其前的「tool-round」按最旧优先折叠为单行摘要。
  const keepFrom = Math.max(0, turns.length - keepTurns);
  const outTurns = [];
  for (let t = 0; t < turns.length; t++) {
    const turn = turns[t];
    if (t >= keepFrom || turn.kind !== 'tool-round') {
      // 保留原文（最近 N 轮，或非工具轮单元）
      for (const m of turn.messages) outTurns.push(m);
      continue;
    }
    // 折叠：整轮替换为「一条 user-role 的摘要消息」（成组进出，不产生孤立 tool/tool_calls）
    const line = summarizeTurn(turn);
    folds.push({ turn: t, kind: turn.kind, from: turn.messages.length, summary: line });
    outTurns.push({ role: 'user', content: line });
  }

  const out = head.concat(outTurns);
  return { messages: out, compacted: folds.length > 0, folds: folds, chars: estimateChars(out) };
}
/* v2.19_A_COMPACT_END */

/** 把一整轮（assistant(tool_calls) + 其 tool 回填）折成单行摘要 */
function summarizeTurn(turn) {
  const parts = [];
  for (const m of turn.messages) {
    if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        const nm = (tc && tc.function && tc.function.name) || 'tool';
        parts.push(nm);
      }
    } else if (m.role === 'tool') {
      const text = (typeof m.content === 'string') ? m.content : safeStr(m.content);
      const failed = /^\[工具执行失败\]/.test(text) || /^工具执行失败/.test(text);
      const head = text.slice(0, SUMMARY_HEAD_CHARS);
      const last = parts.length ? parts[parts.length - 1] : '';
      parts[parts.length ? parts.length - 1 : 0] = (last || 'tool') + (failed ? '(失败)' : '(成功)');
      if (head) parts.push(head);
    }
  }
  return '[已折叠工具轮] ' + parts.join(' ');
}

module.exports = {
  compactMessages: compactMessages,
  splitTurns: splitTurns,
  estimateChars: estimateChars,
  DEFAULT_BUDGET_CHARS: DEFAULT_BUDGET_CHARS,
  DEFAULT_KEEP_RECENT_TURNS: DEFAULT_KEEP_RECENT_TURNS,
};
