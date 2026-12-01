'use strict';
// ============================================================================
// rag/index.js —— v3.78.0：RAG 私有知识库问答（用户需求：面板内悬浮按钮，按库检索回答）
//
// 对接对象：《智能客服 Widget 接入文档》（D:\project\RAG 私有知识库\Widget接入文档.md）
//   · 后端 POST {apiBase}/api/widget/chat —— 免登录 SSE 流式（message/sources/error 事件）；
//   · kbId 限定知识库范围；不传 → 查全部「启用」状态知识库。
//
// 架构裁定（三条，与既有先例逐条对齐）：
//   ① 主进程 fetch（ai/index.js 先例）：file:// 渲染层直调会被 CSP default-src 'self' 拦、
//      且后端 CORS 白名单未必放行 file:// 源 —— 主进程 Node fetch 无 CORS 概念，任意 apiBase 零配置可用。
//   ② 模块自注册（cloud/desktop-bubble 同款）：2 条 handle 全在本文件 register(ipcMain) 内，
//      main.js 的 `ipcMain.handle(` 计数保持 38 不变；渲染层经 preload ragChat/ragAbort/onRagStream 消费。
//   ③ 纯逻辑区（desktop-bubble 同款 PURE 哨兵）：SSE 解析/配置归一不依赖 electron，门禁可真跑。
//
// 流式协议（与 widget.js 逐字同口径）：
//   响应 body 按「\n\n」切块 → 块内逐行 `event: <名>` / `data: <json>`（data 可多行拼接）→
//   message{delta} 增量回答 · sources{sources[]} 引用溯源 · error{msg} · meta/done 透传不消费。
//   非 SSE 响应（!ok 或 content-type 不符）→ 读 JSON {msg} 作为错误文案。
//
// 通道（2 条 handle + 1 条 on）：
//   rag:chat    (reqId, {apiBase, question, kbId}) → { ok, answer, sources } | { ok:false, error }
//               过程中以 rag:stream 事件逐块推送 { reqId, kind:'delta'|'sources'|'meta'|'error', ... }
//   rag:abort   (reqId) → { ok }（AbortController 摘除）
// ============================================================================

/* RAG_PURE_BEGIN */
// ---- 纯逻辑区（不依赖 electron / 网络，供门禁 require 真跑） ----

/** apiBase 归一：去首尾空白、去末尾斜杠；非 http(s):// 开头 → ''（无效，调用方报错） */
function normalizeApiBase(s) {
  const t = String(s == null ? '' : s).trim().replace(/\/+$/, '');
  return /^https?:\/\/.+/.test(t) ? t : '';
}

/** kbId 归一：正整数 → Number；其余（null/undefined/''/0/负数/NaN）→ null（= 查全部启用库） */
function normalizeKbId(v) {
  const n = Number(v);
  return (Number.isFinite(n) && Number.isInteger(n) && n > 0) ? n : null;
}

/** 请求体：kbId 为 null 时**不带 kb_id 键**（后端语义 = 查全部启用库；与文档 §5.1 口径一致） */
function buildChatBody(question, kbId) {
  const body = { question: String(question) };
  const kb = normalizeKbId(kbId);
  if (kb !== null) body.kb_id = kb;
  return body;
}

/** 解析一个 SSE 块（\n\n 分割后的块）→ { event, data(已 JSON.parse) } | null（无 data 或解析失败） */
function parseSseBlock(block) {
  let ev = 'message', data = '';
  for (const line of String(block).split('\n')) {
    if (line.indexOf('event:') === 0) ev = line.slice(6).trim();
    else if (line.indexOf('data:') === 0) data += line.slice(5).trim();
  }
  if (!data) return null;
  try { return { event: ev, data: JSON.parse(data) }; } catch (_) { return null; }
}

/** 引用溯源归一：容忍字段名漂移（doc_name/name/document/file + page/score），片段截 120 字 */
function normalizeSource(s) {
  if (!s || typeof s !== 'object') return null;
  const name = s.doc_name || s.document || s.name || s.file || '';
  const page = (s.page !== undefined && s.page !== null) ? String(s.page) : '';
  const score = (typeof s.score === 'number') ? Number(s.score.toFixed(3)) : null;
  const snippet = String(s.snippet || s.text || '').slice(0, 120);
  if (!name && !snippet) return null;
  return { name, page, score, snippet };
}
/* RAG_PURE_END */

/**
 * createRag(ctx)
 *   ctx.diag         : (msg) => void
 *   ctx.mainWindow   : () => BrowserWindow|null（rag:stream 推送目标；窗已关则静默丢弃）
 */
function createRag(ctx) {
  const diag = (msg) => { try { ctx.diag(msg); } catch (_) {} };
  const win = () => { try { return ctx.mainWindow(); } catch (_) { return null; } };
  const push = (reqId, payload) => {
    const w = win();
    if (!w || w.isDestroyed()) return;
    try { w.webContents.send('rag:stream', Object.assign({ reqId }, payload)); } catch (_) {}
  };

  const pending = new Map(); // reqId → AbortController

  function register(ipcMain) {
    ipcMain.handle('rag:chat', async (_e, reqId, payload) => {
      const p = (payload && typeof payload === 'object') ? payload : {};
      const question = String(p.question || '').trim();
      if (!question) return { ok: false, error: '问题为空' };
      const apiBase = normalizeApiBase(p.apiBase);
      if (!apiBase) return { ok: false, error: '请先在面板设置里填写 RAG 后端地址（如 http://localhost:8000）' };

      const ac = new AbortController();
      pending.set(reqId, ac);
      try {
        const res = await fetch(apiBase + '/api/widget/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildChatBody(question, p.kbId)),
          signal: ac.signal,
        });
        const ctype = (res.headers.get('content-type') || '');
        if (!res.ok || ctype.indexOf('text/event-stream') === -1) {
          // 非 SSE 响应：后端 JSON 错误体（限流 429 / 服务异常），文案与 widget.js 同口径
          let msg = '服务暂时不可用，请稍后再试';
          try { const j = await res.json(); if (j && j.msg) msg = String(j.msg); } catch (_) {}
          return { ok: false, error: msg };
        }
        // SSE 流式：与 widget.js pump() 同一套切块/解析，逐块转推 rag:stream
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '', full = '';
        const sources = [];
        while (true) {
          const r = await reader.read();
          if (r.done) break;
          buf += dec.decode(r.value, { stream: true });
          const parts = buf.split('\n\n');
          buf = parts.pop();
          for (const block of parts) {
            const ev = parseSseBlock(block);
            if (!ev) continue;
            if (ev.event === 'message') {
              const delta = String((ev.data && ev.data.delta) || '');
              if (delta) { full += delta; push(reqId, { kind: 'delta', delta }); }
            } else if (ev.event === 'sources') {
              const list = (ev.data && Array.isArray(ev.data.sources)) ? ev.data.sources : [];
              const norm = list.map(normalizeSource).filter(Boolean);
              sources.push(...norm);
              push(reqId, { kind: 'sources', sources: norm });
            } else if (ev.event === 'error') {
              const msg = String((ev.data && ev.data.msg) || '知识库检索失败');
              push(reqId, { kind: 'error', msg });
            } else if (ev.event === 'meta') {
              push(reqId, { kind: 'meta', retrieveHits: (ev.data && ev.data.retrieve_hits) });
            }
            // done：流尾信号，Promise resolve 即收尾，无需转推
          }
        }
        if (!full && !sources.length) return { ok: false, error: '未能获取回答，请稍后再试' };
        return { ok: true, answer: full, sources };
      } catch (err) {
        if (err && err.name === 'AbortError') return { ok: false, error: '已中止' };
        diag('rag:chat 失败: ' + ((err && err.message) || err));
        return { ok: false, error: '网络异常，请稍后再试' };
      } finally {
        pending.delete(reqId);
      }
    });

    ipcMain.handle('rag:abort', (_e, reqId) => {
      const ac = pending.get(reqId);
      if (!ac) return { ok: false };
      try { ac.abort(); } catch {}
      return { ok: true };
    });
  }

  return { register };
}

module.exports = { createRag, normalizeApiBase, normalizeKbId, buildChatBody, parseSseBlock, normalizeSource };
