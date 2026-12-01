'use strict';
/* 拾穗 · 云端后台（零构建）
 * 安全约定：
 *  · access token 只放**内存**（变量里），不写 localStorage / sessionStorage / URL；
 *  · refresh 走 httpOnly cookie（服务端设的），JS 读不到；
 *  · 401 时静默刷新一次再重试，刷新也失败就回登录页。
 */

const API = '/api/v1';

const state = {
  accessToken: null,
  user: null,
  libraries: [],
  currentLib: null,
  documents: [],
  filter: '',
  view: 'docs',
  previewRel: null,
};

const $ = (id) => document.getElementById(id);

// ---------------- 网络 ----------------
class ApiError extends Error {
  constructor(status, code, message, requestId) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

async function rawFetch(path, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  if (state.accessToken) headers.Authorization = 'Bearer ' + state.accessToken;
  if (opts.body && typeof opts.body === 'string') headers['Content-Type'] = 'application/json';
  return fetch(API + path, Object.assign({}, opts, { headers, credentials: 'same-origin' }));
}

async function parseError(res) {
  let code = 'HTTP_' + res.status;
  let message = '请求失败（' + res.status + '）';
  let requestId;
  try {
    const body = await res.json();
    if (body && body.error) {
      code = body.error.code || code;
      message = body.error.message || message;
      requestId = body.error.requestId;
    }
  } catch (_) { /* 非 JSON 响应，保留默认文案 */ }
  return new ApiError(res.status, code, message, requestId);
}

async function api(path, opts = {}, allowRetry = true) {
  let res = await rawFetch(path, opts);
  if (res.status === 401 && allowRetry) {
    const refreshed = await tryRefresh();
    if (refreshed) res = await rawFetch(path, opts);
  }
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return null;
  const body = await res.json();
  return body.data;
}

async function tryRefresh() {
  try {
    const res = await fetch(API + '/auth/refresh', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!res.ok) return false;
    const body = await res.json();
    state.accessToken = body.data.accessToken;
    state.user = body.data.user;
    return true;
  } catch (_) {
    return false;
  }
}

// ---------------- UI 小工具 ----------------
let toastTimer = null;
function toast(msg, bad) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('bad', Boolean(bad));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

function fmtBytes(n) {
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function td(text, cls) {
  const cell = document.createElement('td');
  if (cls) cell.className = cls;
  cell.textContent = text;
  return cell;
}

function button(label, cls, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn btn-xs ' + (cls || 'btn-ghost');
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

// ---------------- 登录 / 注册 ----------------
let authMode = 'login';

function setAuthMode(mode) {
  authMode = mode;
  const isReg = mode === 'register';
  $('tab-login').classList.toggle('active', !isReg);
  $('tab-register').classList.toggle('active', isReg);
  $('tab-login').setAttribute('aria-selected', String(!isReg));
  $('tab-register').setAttribute('aria-selected', String(isReg));
  $('field-displayname').hidden = !isReg;
  $('field-invite').hidden = !isReg;
  $('auth-submit').textContent = isReg ? '注册并登录' : '登录';
  $('password').autocomplete = isReg ? 'new-password' : 'current-password';
  $('auth-error').hidden = true;
}

function showAuthError(msg) {
  const box = $('auth-error');
  box.textContent = msg;
  box.hidden = false;
}

async function onSubmitAuth(ev) {
  ev.preventDefault();
  const email = $('email').value.trim();
  const password = $('password').value;
  if (!email || !password) return showAuthError('请填写邮箱与密码');

  const btn = $('auth-submit');
  btn.disabled = true;
  const originText = btn.textContent;
  btn.textContent = authMode === 'register' ? '注册中…' : '登录中…';
  try {
    const payload = { email, password };
    if (authMode === 'register') {
      payload.displayName = $('displayName').value.trim();
      const invite = $('invite').value.trim();
      if (invite) payload.invite = invite;
    }
    const data = await api('/auth/' + authMode, { method: 'POST', body: JSON.stringify(payload) }, false);
    state.accessToken = data.accessToken;
    state.user = data.user;
    enterApp();
    toast(authMode === 'register' ? '注册成功，已登录' : '登录成功');
  } catch (err) {
    showAuthError(err.message + (err.requestId ? '（' + err.requestId + '）' : ''));
  } finally {
    btn.disabled = false;
    btn.textContent = originText;
  }
}

async function logout() {
  try {
    await api('/auth/logout', { method: 'POST', body: '{}' }, false);
  } catch (_) { /* 登出失败也照样清本地状态 */ }
  state.accessToken = null;
  state.user = null;
  state.libraries = [];
  state.currentLib = null;
  state.documents = [];
  $('app-screen').hidden = true;
  $('auth-screen').hidden = false;
  $('password').value = '';
}

// ---------------- 应用 ----------------
function enterApp() {
  $('auth-screen').hidden = true;
  $('app-screen').hidden = false;
  $('who').textContent = state.user.displayName + ' · ' + state.user.email;
  void loadLibraries();
}

function renderLibraries() {
  const ul = $('lib-list');
  ul.textContent = '';
  if (!state.libraries.length) {
    const li = document.createElement('li');
    li.className = 'meta';
    li.style.padding = '8px 10px';
    li.textContent = '还没有库，点右上角 ＋ 新建';
    ul.appendChild(li);
    return;
  }
  for (const lib of state.libraries) {
    const li = document.createElement('li');
    li.className = 'lib-item' + (state.currentLib && state.currentLib.id === lib.id ? ' active' : '');
    li.tabIndex = 0;
    li.setAttribute('role', 'button');

    const name = document.createElement('span');
    name.className = 'lib-name';
    name.textContent = lib.name;
    const count = document.createElement('span');
    count.className = 'lib-count';
    count.textContent = lib.docCount + ' 篇';

    li.append(name, count);
    const pick = () => selectLibrary(lib);
    li.addEventListener('click', pick);
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
    });
    ul.appendChild(li);
  }
}

async function loadLibraries() {
  try {
    const data = await api('/libraries');
    state.libraries = data.libraries;
    renderLibraries();
    if (!state.currentLib && state.libraries.length) selectLibrary(state.libraries[0]);
  } catch (err) {
    toast(err.message, true);
  }
}

async function createLibrary() {
  const name = window.prompt('新库的名字（同步器会以这个库为落点）', '我的拾穗');
  if (!name) return;
  try {
    const data = await api('/libraries', { method: 'POST', body: JSON.stringify({ name: name.trim() }) });
    state.libraries.unshift(Object.assign({ docCount: 0 }, data.library));
    renderLibraries();
    selectLibrary(data.library);
    toast('库已创建');
  } catch (err) {
    toast(err.message, true);
  }
}

async function selectLibrary(lib) {
  state.currentLib = lib;
  state.filter = '';
  $('doc-filter').value = '';
  renderLibraries();
  $('lib-title').textContent = lib.name;
  await loadDocuments();
}

async function loadDocuments() {
  const lib = state.currentLib;
  if (!lib) return;
  try {
    const data = await api('/libraries/' + lib.id + '/documents');
    state.currentLib = Object.assign({}, lib, { version: data.serverVersion });
    state.documents = data.documents.filter((d) => !d.deletedAt);
    $('lib-meta').textContent = '库版本 v' + data.serverVersion + ' · ' + state.documents.length + ' 篇文档';
    renderDocuments();
  } catch (err) {
    toast(err.message, true);
  }
}

function renderDocuments() {
  const body = $('doc-body');
  body.textContent = '';
  const kw = state.filter.trim().toLowerCase();
  const rows = kw ? state.documents.filter((d) => d.relPath.toLowerCase().includes(kw)) : state.documents;

  $('doc-empty').hidden = rows.length > 0;
  $('doc-empty').textContent = state.documents.length
    ? '没有匹配「' + state.filter + '」的路径'
    : '这个库还没有同步上来的文档。PC 端跑一次同步就会出现在这里。';

  for (const doc of rows) {
    const tr = document.createElement('tr');

    const pathCell = td(doc.relPath, 'path');
    const typeCell = document.createElement('td');
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = doc.docKind;
    typeCell.appendChild(tag);

    const sizeCell = td(fmtBytes(doc.size), 'num');
    const timeCell = td(fmtTime(doc.updatedAt));

    const actCell = document.createElement('td');
    actCell.className = 'actions';
    actCell.appendChild(button('预览', 'btn-ghost', () => openPreview(doc)));
    actCell.appendChild(button('下载', 'btn-ghost', () => downloadDoc(doc)));
    actCell.appendChild(button('删除', 'btn-danger', () => deleteDoc(doc)));

    tr.append(pathCell, typeCell, sizeCell, timeCell, actCell);
    body.appendChild(tr);
  }
}

async function openPreview(doc) {
  state.previewRel = doc.relPath;
  const pane = $('preview');
  const wrap = pane.parentElement;
  $('preview-title').textContent = doc.relPath;
  $('preview-body').textContent = '加载中…';
  pane.hidden = false;
  wrap.classList.add('has-preview');

  if (doc.docKind === 'binary') {
    $('preview-body').textContent = '这是二进制文件（图片等），不在此预览。点「下载」取回原样文件。';
    return;
  }

  try {
    const res = await rawFetch('/libraries/' + state.currentLib.id + '/documents/content?path=' + encodeURIComponent(doc.relPath));
    if (res.status === 401) {
      if (await tryRefresh()) return openPreview(doc);
      return logout();
    }
    if (!res.ok) throw await parseError(res);
    const text = await res.text();
    $('preview-body').textContent = text.length ? text : '（空文件）';
  } catch (err) {
    $('preview-body').textContent = '读取失败：' + err.message;
  }
}

function closePreview() {
  $('preview').hidden = true;
  $('preview').parentElement.classList.remove('has-preview');
  state.previewRel = null;
}

async function downloadDoc(doc) {
  try {
    const url = API + '/libraries/' + state.currentLib.id + '/documents/content?path=' + encodeURIComponent(doc.relPath);
    const res = await rawFetch('/libraries/' + state.currentLib.id + '/documents/content?path=' + encodeURIComponent(doc.relPath));
    if (res.status === 401) {
      if (!(await tryRefresh())) return logout();
      return downloadDoc(doc);
    }
    if (!res.ok) throw await parseError(res);
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = doc.relPath.split('/').pop() || 'download';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    void url;
  } catch (err) {
    toast(err.message, true);
  }
}

async function deleteDoc(doc) {
  if (!state.currentLib) return;
  if (!window.confirm('删除「' + doc.relPath + '」？\n\n云端只是打墓碑并移入回收目录，PC 真源文件不受影响；下次同步会重新推上来。')) return;
  try {
    await api('/libraries/' + state.currentLib.id + '/documents?path=' + encodeURIComponent(doc.relPath), { method: 'DELETE' });
    state.documents = state.documents.filter((d) => d.relPath !== doc.relPath);
    renderDocuments();
    if (state.previewRel === doc.relPath) closePreview();
    toast('已从云端删除');
  } catch (err) {
    toast(err.message, true);
  }
}

// ---------------- 设备 ----------------
async function loadDevices() {
  const body = $('device-body');
  body.textContent = '';
  try {
    const data = await api('/devices');
    $('device-empty').hidden = data.devices.length > 0;
    for (const d of data.devices) {
      const tr = document.createElement('tr');
      tr.appendChild(td(d.name));
      tr.appendChild(td(d.platform));

      const seen = td(d.lastSeenAt ? fmtTime(d.lastSeenAt) : '从未');
      tr.appendChild(seen);

      const statusCell = document.createElement('td');
      const tag = document.createElement('span');
      tag.className = 'tag ' + (d.revokedAt ? 'tag-bad' : 'tag-ok');
      tag.textContent = d.revokedAt ? '已吊销' : '已授权';
      statusCell.appendChild(tag);
      tr.appendChild(statusCell);

      const act = document.createElement('td');
      act.className = 'actions';
      if (!d.revokedAt) {
        act.appendChild(button('签发令牌', 'btn-ghost', () => issueDeviceToken(d)));
        act.appendChild(button('吊销', 'btn-danger', () => revokeDevice(d)));
      }
      tr.appendChild(act);
      body.appendChild(tr);
    }
  } catch (err) {
    toast(err.message, true);
  }
}

async function issueDeviceToken(device) {
  try {
    const data = await api('/devices/' + device.id + '/token', { method: 'POST', body: '{}' });
    $('token-value').textContent = data.token;
    $('token-box').hidden = false;
    toast('令牌已签发，只显示这一次');
    void loadDevices();
  } catch (err) {
    toast(err.message, true);
  }
}

async function revokeDevice(device) {
  if (!window.confirm('吊销「' + device.name + '」？它的登录会话与设备令牌会立刻失效。')) return;
  try {
    await api('/devices/' + device.id + '/revoke', { method: 'POST', body: '{}' });
    toast('设备已吊销');
    void loadDevices();
  } catch (err) {
    toast(err.message, true);
  }
}

// ---------------- 日志 ----------------
async function loadLogs() {
  const body = $('log-body');
  body.textContent = '';
  try {
    const data = await api('/logs?limit=100');
    for (const l of data.logs) {
      const tr = document.createElement('tr');
      tr.appendChild(td(fmtTime(l.createdAt)));
      tr.appendChild(td(l.action));
      tr.appendChild(td(l.libraryName || '—'));

      const pathCell = td(l.relPath || '—', 'path');
      tr.appendChild(pathCell);

      tr.appendChild(td(l.bytes == null ? '—' : fmtBytes(l.bytes), 'num'));

      const statusCell = document.createElement('td');
      const tag = document.createElement('span');
      tag.className = 'tag ' + (l.ok ? 'tag-ok' : 'tag-bad');
      tag.textContent = l.ok ? '成功' : (l.message || '失败');
      statusCell.appendChild(tag);
      tr.appendChild(statusCell);

      body.appendChild(tr);
    }
  } catch (err) {
    toast(err.message, true);
  }
}

// ---------------- 视图切换 ----------------
function switchView(view) {
  state.view = view;
  for (const btn of document.querySelectorAll('.nav-btn')) {
    const on = btn.dataset.view === view;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-selected', String(on));
  }
  $('view-docs').hidden = view !== 'docs';
  $('view-devices').hidden = view !== 'devices';
  $('view-logs').hidden = view !== 'logs';
  if (view === 'devices') void loadDevices();
  if (view === 'logs') void loadLogs();
}

// ---------------- 绑定 ----------------
function bind() {
  $('tab-login').addEventListener('click', () => setAuthMode('login'));
  $('tab-register').addEventListener('click', () => setAuthMode('register'));
  $('auth-form').addEventListener('submit', onSubmitAuth);
  $('btn-logout').addEventListener('click', logout);

  for (const btn of document.querySelectorAll('.nav-btn')) {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  }

  $('btn-new-lib').addEventListener('click', createLibrary);
  $('btn-refresh').addEventListener('click', () => (state.view === 'docs' ? loadLibraries() : loadDocuments()));
  $('btn-refresh-devices').addEventListener('click', loadDevices);
  $('btn-refresh-logs').addEventListener('click', loadLogs);

  $('doc-filter').addEventListener('input', (e) => {
    state.filter = e.target.value;
    renderDocuments();
  });

  $('btn-preview-close').addEventListener('click', closePreview);

  $('btn-token-close').addEventListener('click', () => { $('token-box').hidden = true; $('token-value').textContent = ''; });
  $('btn-token-copy').addEventListener('click', async () => {
    const text = $('token-value').textContent;
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制');
    } catch (_) {
      window.prompt('复制这段令牌：', text);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('token-box').hidden) $('token-box').hidden = true;
      else if (!$('preview').hidden) closePreview();
    }
  });
}

bind();
// 刷新页面后先用 cookie 换一次 access token：能换成功就直接进主界面
(async () => {
  if (await tryRefresh()) enterApp();
})();
