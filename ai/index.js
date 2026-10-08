'use strict';
// ai/index.js —— v2.7 R2 编辑器 AI（OpenAI 兼容自定义接入）
//
// 拍板口径（docs/v2/17 §六）：baseURL + ApiKey + 模型名 三件套，通吃 OpenAI / DeepSeek /
// Kimi / 本地 Ollama 等一切 OpenAI 兼容端点；请求走主进程代理，渲染层不带 key。
//
// 红线（与 sync/vault.js 同源）：
//   - ApiKey 只进主进程内存，加密落盘（safeStorage / Windows DPAPI），明文绝不回传渲染层
//   - isEncryptionAvailable() 为 false → 拒存（1006），绝不降级明文
//   - 解密失败（换机 / 重装 / 手拷配置）→ 清 key 节（1006），引导重新填写
//   - 渲染层只拿 keyTail（后 4 位）与 hasKey，用于「已配置」展示
//
// 错误码分段（本模块 1xxx 配置域 / 2xxx 网络域）：
//   1001 配置缺失 · 1006 加密不可用或解密失败 · 1007 已中止 ·
//   2001 网络/连接失败 · 2002 服务端返回非 2xx

const fs = require('fs');
const path = require('path');

const CONFIG_FILE = 'ai-config.json';

function createAi({ userDataDir, safeStorage, getWindow, diag, activeLib, safeJoin, dialog }) {
  let cfg = null;
  const pending = new Map(); // reqId → AbortController

  // v2.10 块 C：引用注入上限（单文件 8K 字，主进程截断并带标记；总量 24K 由渲染层拼装时控制）
  const REF_FILE_MAX_CHARS = 8192;

  const log = (m) => { try { if (diag) diag('[ai] ' + m); } catch {} };

  function file() { return path.join(userDataDir(), CONFIG_FILE); }

  function load() {
    if (cfg) return cfg;
    cfg = { baseUrl: '', model: '', keyEncrypted: '', keyAlgo: 'safeStorage', keyTail: '', savedAt: '' };
    try {
      const raw = JSON.parse(fs.readFileSync(file(), 'utf-8'));
      if (raw && typeof raw === 'object') cfg = Object.assign(cfg, raw);
    } catch { /* 无配置 = 首次使用，走默认空值 */ }
    return cfg;
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(file()), { recursive: true });
      fs.writeFileSync(file(), JSON.stringify(cfg, null, 2), 'utf-8');
    } catch (err) {
      log('配置写入失败: ' + (err && err.message));
    }
  }

  // 回渲染层的安全视图：只有尾 4 位与「是否已配置」，没有任何可逆信息
  function publicCfg() {
    const c = load();
    return {
      baseUrl: c.baseUrl || '',
      model: c.model || '',
      hasKey: !!c.keyEncrypted,
      keyTail: c.keyTail || '',
    };
  }

  function getKey() {
    const c = load();
    if (!c.keyEncrypted) return '';
    if (c.keyAlgo !== 'safeStorage') {
      c.keyEncrypted = ''; c.keyTail = ''; save();
      throw Object.assign(new Error('ApiKey 存储算法不受支持，请重新填写'), { code: 1006 });
    }
    try {
      const buf = safeStorage.decryptString(Buffer.from(c.keyEncrypted, 'base64'));
      const s = typeof buf === 'string' ? buf : buf.toString('utf-8');
      if (!s) throw new Error('解密结果为空');
      return s;
    } catch {
      c.keyEncrypted = ''; c.keyTail = ''; save();
      throw Object.assign(
        new Error('ApiKey 无法在本机解密（换机或重装系统后属正常现象），请重新填写'),
        { code: 1006 }
      );
    }
  }

  // baseURL 收敛：用户填 https://api.deepseek.com / .../v1 / 完整 endpoints 都能用
  function endpointOf(base) {
    const b = String(base || '').trim().replace(/\/+$/, '');
    if (!b) return '';
    if (/\/chat\/completions$/.test(b)) return b;
    if (/\/v\d+$/.test(b)) return b + '/chat/completions';
    return b + '/v1/chat/completions';
  }

  function send(channel, data) {
    const w = getWindow && getWindow();
    if (w && !w.isDestroyed()) {
      try { w.webContents.send(channel, data); } catch { /* 窗口正在销毁 */ }
    }
  }

  function register(ipcMain) {
    ipcMain.handle('ai:config:get', () => publicCfg());

    ipcMain.handle('ai:config:set', (_e, patch) => {
      const c = load();
      const p = (patch && typeof patch === 'object') ? patch : {};
      if (typeof p.baseUrl === 'string') c.baseUrl = p.baseUrl.trim();
      if (typeof p.model === 'string') c.model = p.model.trim();
      if (p.clearKey === true) { c.keyEncrypted = ''; c.keyTail = ''; c.savedAt = ''; }
      if (typeof p.apiKey === 'string' && p.apiKey.trim()) {
        const k = p.apiKey.trim();
        if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function'
          || !safeStorage.isEncryptionAvailable()) {
          // 绝不降级明文：宁可拒存
          return { ok: false, code: 1006, error: '本机加密组件不可用，已拒绝保存（绝不会明文落盘），请更新系统或应用' };
        }
        c.keyEncrypted = Buffer.from(safeStorage.encryptString(k)).toString('base64');
        c.keyAlgo = 'safeStorage';
        c.keyTail = k.slice(-4);
        c.savedAt = new Date().toISOString();
      }
      save();
      log('配置已更新（hasKey=' + !!c.keyEncrypted + ', model=' + (c.model || '-') + '）');
      return { ok: true, config: publicCfg() };
    });

    // 一次极短请求验证「地址 / 模型 / Key」三件套是否可用
    ipcMain.handle('ai:test', async () => {
      const c = load();
      const url = endpointOf(c.baseUrl);
      if (!url) return { ok: false, code: 1001, error: '请先填写接口地址（baseURL）' };
      if (!c.model) return { ok: false, code: 1001, error: '请先填写模型名' };
      let key = '';
      try { key = getKey(); } catch (err) { return { ok: false, code: err.code || 1006, error: err.message }; }
      if (!key) return { ok: false, code: 1001, error: '请先填写 ApiKey' };
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
          body: JSON.stringify({ model: c.model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1, stream: false }),
        });
        if (!res.ok) {
          let detail = '';
          try { detail = (await res.text()).slice(0, 200); } catch {}
          return { ok: false, code: 2002, error: 'HTTP ' + res.status + (detail ? '：' + detail : '') };
        }
        return { ok: true, model: c.model };
      } catch (err) {
        return { ok: false, code: 2001, error: '连接失败：' + ((err && err.message) || String(err)) };
      }
    });

    // SSE 流式对话：主进程逐块推 ai:stream，invoke 的 Promise 在整段结束后 resolve
    ipcMain.handle('ai:chat', async (_e, reqId, messages) => {
      const c = load();
      const url = endpointOf(c.baseUrl);
      if (!url) return { ok: false, code: 1001, error: '请先在 AI 设置里填写接口地址（baseURL）' };
      if (!c.model) return { ok: false, code: 1001, error: '请先在 AI 设置里填写模型名' };
      let key = '';
      try { key = getKey(); } catch (err) { return { ok: false, code: err.code || 1006, error: err.message }; }
      if (!key) return { ok: false, code: 1001, error: '请先在 AI 设置里填写 ApiKey' };

      const ac = new AbortController();
      pending.set(reqId, ac);
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
          body: JSON.stringify({ model: c.model, messages, stream: true }),
          signal: ac.signal,
        });
        if (!res.ok) {
          let detail = '';
          try { detail = (await res.text()).slice(0, 300); } catch {}
          return { ok: false, code: 2002, error: 'HTTP ' + res.status + (detail ? '：' + detail : '') };
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '', full = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let idx;
          while ((idx = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, idx).trim();
            buf = buf.slice(idx + 1);
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (!data || data === '[DONE]') continue;
            let delta = '';
            try {
              const j = JSON.parse(data);
              const ch = j && j.choices && j.choices[0];
              delta = (ch && ((ch.delta && ch.delta.content) || ch.text)) || '';
            } catch { continue; }
            if (delta) { full += delta; send('ai:stream', { reqId, delta }); }
          }
        }
        return { ok: true, text: full };
      } catch (err) {
        if (err && err.name === 'AbortError') return { ok: false, code: 1007, error: '已中止生成' };
        return { ok: false, code: 2001, error: '请求失败：' + ((err && err.message) || String(err)) };
      } finally {
        pending.delete(reqId);
      }
    });

    ipcMain.handle('ai:abort', (_e, reqId) => {
      const ac = pending.get(reqId);
      if (!ac) return { ok: false };
      try { ac.abort(); } catch {}
      return { ok: true };
    });

    // ---------- v2.10 块 C：附件 / 文件引用（读盘只在主进程，渲染层零 fs） ----------
    function cutChars(s, max) {
      const arr = Array.from(String(s == null ? '' : s));
      if (arr.length <= max) return { text: arr.join(''), chars: arr.length, truncated: false };
      return { text: arr.slice(0, max).join(''), chars: arr.length, truncated: true };
    }

    // 本地选文件：系统 dialog，过滤器锁死 md（验收 16：选不到别的格式）
    ipcMain.handle('ai:refs:pick', async () => {
      const w = getWindow && getWindow();
      const res = await dialog.showOpenDialog(w, {
        title: '选择要引用的 Markdown 文件',
        filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
        properties: ['openFile', 'multiSelections'],
      });
      if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
      return { ok: true, paths: res.filePaths };
    });

    // 引用读盘：rels[]（库内，safeJoin 收敛）+ paths[]（本地 dialog 选中的 md），
    // 每文件超 8K 字截断并带 truncated 标记（渲染层据此提示，不静默截断）
    ipcMain.handle('ai:refs:read', (_e, payload) => {
      if (typeof activeLib !== 'function' || typeof safeJoin !== 'function') {
        return { ok: false, error: '引用组件未挂载' };
      }
      const p = payload || {};
      const rels = Array.isArray(p.rels) ? p.rels.map(String) : [];
      const paths = Array.isArray(p.paths) ? p.paths.map(String) : [];
      const docs = [];
      if (rels.length) {
        const lib = activeLib();
        if (!lib) return { ok: false, error: '未选择文档库' };
        for (const rel of rels) {
          try {
            if (!/\.(md|markdown)$/i.test(rel)) throw new Error('仅支持引用 md 文档');
            const abs = safeJoin(lib.path, rel);
            if (!fs.statSync(abs).isFile()) throw new Error('不是文件');
            const c = cutChars(fs.readFileSync(abs, 'utf-8'), REF_FILE_MAX_CHARS);
            docs.push(Object.assign({ kind: 'library', rel }, c));
          } catch (err) {
            docs.push({ kind: 'library', rel, error: err.message });
          }
        }
      }
      for (const pt of paths) {
        try {
          if (!/\.(md|markdown)$/i.test(pt)) throw new Error('仅支持 md 文件');
          if (!fs.statSync(pt).isFile()) throw new Error('不是文件');
          const c = cutChars(fs.readFileSync(pt, 'utf-8'), REF_FILE_MAX_CHARS);
          docs.push(Object.assign({ kind: 'local', path: pt }, c));
        } catch (err) {
          docs.push({ kind: 'local', path: pt, error: err.message });
        }
      }
      return { ok: true, docs };
    });

    log('已挂载（7 通道：config:get / config:set / test / chat / abort / refs:pick / refs:read）');
  }

  return { register, publicCfg };
}

module.exports = { createAi };
