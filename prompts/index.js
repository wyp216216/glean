'use strict';
// prompts/index.js —— v2.15 M2：自定义 Prompt 模板（可复用提示词）
//
// 挂载方式与 sync/ai/history 同口径：main.js 只 `require('./prompts/index').register(ipcMain, ctx)`，
// 因此 **main.js 的 `ipcMain.handle(` 计数保持 33 不变**（3 条通道全在本模块内 register）。
//
// 存储：<userDataDir>/prompts.json —— 一个数组，元素 { id, name, text, createdAt, updatedAt }。
//   · id = Date.now().toString(36) + 3 位随机（同毫秒防撞）；纯函数生成
//   · 上限 PROMPT_MAX(50) 条：新增超限**报错**（不静默丢弃）；按 id 更新不计入上限
//
// 3 条通道（统一响应 { ok, ... }）：
//   prompts:list   → { ok, prompts:[...] }
//   prompts:save   { id?, name, text } → { ok, prompt, prompts }（无 id = 新增；有 id = 按 id 更新）
//   prompts:delete { id } | '<id>'     → { ok, prompts }
//
// 纯逻辑与 IO 分离：校验 / 增改删 / 归一 全在「纯区」（不依赖 fs/path），IO 只在 register 内做，
// 便于门禁 new Function / require 直跑真值单测。

const fs = require('fs');
const path = require('path');

/* v2.15_M2_PROMPTS_PURE_BEGIN */
// ---- 纯逻辑区（不依赖 fs / path / 模块外变量，供门禁 new Function / require 抽取真跑）----
const NAME_MAX = 30;    // name 去空白后 1..30 字
const TEXT_MAX = 2000;  // text 1..2000 字
const PROMPT_MAX = 50;  // 最多 50 条（超出报错，不静默丢弃）

function _str(v) { return String(v == null ? '' : v); }

// 入参校验：name 去空白后 1..30；text 去首尾空白后非空且 ≤2000（正文原样保留，仅折叠首尾）
function validatePromptInput(input) {
  const name = _str(input && input.name).trim();
  const text = _str(input && input.text);
  if (!name) return { ok: false, error: '名称不能为空' };
  if (name.length > NAME_MAX) return { ok: false, error: '名称最多 ' + NAME_MAX + ' 个字' };
  if (!text.trim()) return { ok: false, error: '内容不能为空' };
  if (text.length > TEXT_MAX) return { ok: false, error: '内容最多 ' + TEXT_MAX + ' 个字' };
  return { ok: true, name: name, text: text };
}

// 生成不与 existing 冲突的 id（Date.now 基数 + 3 位随机，防同毫秒重复）
function newPromptId(existing) {
  const used = new Set((existing || []).map((p) => p && p.id));
  for (let i = 0; i < 50; i++) {
    const id = Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36).padStart(3, '0');
    if (!used.has(id)) return id;
  }
  return Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36);
}

// 归一持久化列表：丢非对象/缺 id 项，字段强制字符串，截断到上限（防手改 json 撑爆）
function normalizeList(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((p) => p && typeof p === 'object' && typeof p.id === 'string' && p.id)
    .map((p) => ({
      id: String(p.id),
      name: _str(p.name),
      text: _str(p.text),
      createdAt: _str(p.createdAt),
      updatedAt: _str(p.updatedAt),
    }))
    .slice(0, PROMPT_MAX);
}

// 新增或按 id 更新；返回 { ok, list, prompt } 或 { ok:false, error }
function upsertPrompt(list, input, nowIso) {
  const v = validatePromptInput(input);
  if (!v.ok) return { ok: false, error: v.error };
  const arr = Array.isArray(list) ? list.slice() : [];
  const id = (input && typeof input.id === 'string' && input.id) ? input.id : '';
  if (id) {
    const idx = arr.findIndex((p) => p && p.id === id);
    if (idx < 0) return { ok: false, error: 'Prompt 不存在：' + id };
    const prev = arr[idx];
    const next = {
      id: id, name: v.name, text: v.text,
      createdAt: (prev && prev.createdAt) || nowIso, updatedAt: nowIso,
    };
    arr[idx] = next;
    return { ok: true, list: arr, prompt: next };
  }
  if (arr.length >= PROMPT_MAX) {
    return { ok: false, error: '最多保存 ' + PROMPT_MAX + ' 条 Prompt，请先删除后再新增' };
  }
  const next = { id: newPromptId(arr), name: v.name, text: v.text, createdAt: nowIso, updatedAt: nowIso };
  arr.push(next);
  return { ok: true, list: arr, prompt: next };
}

// 按 id 删除；返回 { ok, list } 或 { ok:false, error }
function deletePrompt(list, id) {
  const arr = Array.isArray(list) ? list.slice() : [];
  const key = _str(id);
  const idx = arr.findIndex((p) => p && p.id === key);
  if (idx < 0) return { ok: false, error: 'Prompt 不存在：' + key };
  arr.splice(idx, 1);
  return { ok: true, list: arr };
}
/* v2.15_M2_PROMPTS_PURE_END */

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag('[prompts] ' + msg); } catch {} };
  const file = () => path.join(ctx.userDataDir(), 'prompts.json');

  function readAll() {
    try {
      return normalizeList(JSON.parse(fs.readFileSync(file(), 'utf-8')));
    } catch {
      return []; // 无文件 / 坏 JSON = 空列表（不崩）
    }
  }
  function writeAll(list) {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(list, null, 2), 'utf-8');
  }

  ipcMain.handle('prompts:list', () => ({ ok: true, prompts: readAll() }));

  ipcMain.handle('prompts:save', (_e, input) => {
    const r = upsertPrompt(readAll(), input || {}, new Date().toISOString());
    if (!r.ok) return { ok: false, error: r.error };
    try { writeAll(r.list); } catch (e) {
      return { ok: false, error: '保存失败：' + ((e && e.message) || String(e)) };
    }
    diag('已保存 Prompt「' + r.prompt.name + '」（共 ' + r.list.length + ' 条）');
    return { ok: true, prompt: r.prompt, prompts: r.list };
  });

  ipcMain.handle('prompts:delete', (_e, args) => {
    const id = (args && typeof args === 'object') ? args.id : args;
    const r = deletePrompt(readAll(), id);
    if (!r.ok) return { ok: false, error: r.error };
    try { writeAll(r.list); } catch (e) {
      return { ok: false, error: '删除失败：' + ((e && e.message) || String(e)) };
    }
    return { ok: true, prompts: r.list };
  });

  diag('已挂载（3 通道：list / save / delete）');
}

module.exports = {
  register,
  NAME_MAX, TEXT_MAX, PROMPT_MAX,
  validatePromptInput, newPromptId, normalizeList, upsertPrompt, deletePrompt,
};
