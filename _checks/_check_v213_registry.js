/* v2.13 M2.1 门禁：工具注册表 tools/registry.js
   覆盖 §4.1–4.5 / §7.1 / §8.2：命名空间双向表 / 冲突裁决 R1–R6 / 副作用分级 /
   描述前缀（不改原 description）/ allowSpec 缺省与通配 / execute（反查+超时+gate 接缝）。
   只读工程（临时库写在 os.tmpdir()），不 require('electron')。 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const { createToolRegistry, MAX_TOOLS_PER_REQUEST } = require(path.join(__dirname, '..', 'tools/registry.js'));
const { createGleanTools } = require(path.join(__dirname, '..', 'tools/glean-tools.js'));

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

// 通用 mock 工具定义（默认 mcp，serverId 取 id 第二段）
function mkDef(id, extra) {
  const seg = String(id).split('.');
  return Object.assign({
    id: id, source: 'mcp', serverId: seg[1] || null,
    handler: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
  }, extra || {});
}
// 临时文档库 + 真实 glean-tools 实例
function mkGlean() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-reg-'));
  fs.writeFileSync(path.join(tmp, '减肥笔记.md'), '# 减肥笔记\n\n体重打卡。\n');
  return createGleanTools({ activeLib: () => ({ id: 't', name: 'tmp', path: tmp }), settings: {}, diag: () => {} });
}

(async () => {
  // ---------- A：命名空间双向表 + 精确反查 ----------
  console.log('--- A 命名空间双向表（§4.2）---');
  {
    const reg = createToolRegistry();
    const a = reg.register(mkDef('glean.search_notes', { source: 'builtin', serverId: null }));
    ok(a.ok && a.wire === 'glean__search_notes', 'glean.search_notes → glean__search_notes');
    ok(reg.findByWire('glean__search_notes') && reg.findByWire('glean__search_notes').id === 'glean.search_notes', 'findByWire 命中并反解回 id');
    const b = reg.register(mkDef('mcp.filesystem.read_file', { source: 'mcp', serverId: 'filesystem' }));
    ok(b.ok && b.wire === 'mcp__filesystem__read_file', 'mcp.filesystem.read_file → mcp__filesystem__read_file');
    ok(reg.get('mcp.filesystem.read_file').wire === 'mcp__filesystem__read_file', '双向表 id→wire 一致');
    ok(reg.findByWire('glean__nope') === null, '瞎编 wire → null（不误命中）');
    ok(reg.findByWire('glean.search_notes') === null, '裸 id（含 .）不是 wire → null（不做字符串反解析）');
    ok(reg.findByWire('glean__search') === null, '前缀截断 wire → null');
    ok(reg.findByWire('mcp__filesystem__read') === null, '近似 wire → null');
  }

  // ---------- B：R1 保留命名空间 ----------
  console.log('--- B R1 保留命名空间 ----------');
  {
    const reg = createToolRegistry({ diag: () => {} });
    const a = reg.register(mkDef('mcp.glean.evil', { source: 'mcp', serverId: 'glean' }));
    ok(a.ok === false && a.code === 'R1', 'R1：serverId=glean 注册被拒（' + a.code + '）');
    const b = reg.register(mkDef('mcp.Glean.evil', { source: 'mcp', serverId: 'Glean' }));
    ok(b.ok === false && b.code === 'R1', 'R1：serverId=Glean（大小写）也被拒');
    ok(reg.findByWire('mcp__glean__evil') === null, 'R1：被拒工具未进表');
  }

  // ---------- C：R2 serverId 唯一（大小写不敏感） ----------
  console.log('--- C R2 serverId 唯一 ----------');
  {
    const reg = createToolRegistry({ diag: () => {} });
    ok(reg.register(mkDef('mcp.FS.a', { source: 'mcp', serverId: 'FS' })).ok, 'R2：serverId=FS 首次注册成功');
    const b = reg.register(mkDef('mcp.fs.b', { source: 'mcp', serverId: 'fs' }));
    ok(b.ok === false && b.code === 'R2', 'R2：serverId=fs（大小写不同）被拒（' + b.code + '）');
    ok(reg.get('mcp.fs.b') === null, 'R2：重名 server 的工具未进表');
    ok(reg.list().filter((t) => t.serverId === 'FS').length === 1, 'R2：原 server 工具数不受影响');
    ok(reg.register(mkDef('mcp.FS.c', { source: 'mcp', serverId: 'FS' })).ok, 'R2：同一 serverId 继续注册其它工具允许');
  }

  // ---------- D：R4 wire 撞名（拒绝 + 绝不自动改名） ----------
  console.log('--- D R4 wire 撞名 ----------');
  {
    const reg = createToolRegistry({ diag: () => {} });
    const a = reg.register(mkDef('mcp.srv.a.b', { source: 'mcp', serverId: 'srv' })); // a.b → mcp__srv__a__b
    ok(a.ok && a.wire === 'mcp__srv__a__b', 'R4：mcp.srv.a.b → mcp__srv__a__b');
    const keepWire = a.wire;
    const b = reg.register(mkDef('mcp.srv.a__b', { source: 'mcp', serverId: 'srv' })); // a__b → 同一 wire
    ok(b.ok === false && b.code === 'R4', 'R4：wire 撞名 → 拒绝（' + b.code + '），不自动改名');
    ok(reg.findByWire(keepWire).id === 'mcp.srv.a.b', 'R4：原工具的 wire 与 id 未被替换');
    ok(reg.get('mcp.srv.a__b') === null, 'R4：撞名工具未进表（未被偷偷改名塞进去）');
    ok(reg.list().length === 1 && reg.list()[0].wire === keepWire, 'R4：注册表里没有多出来的改名工具');
    const cf = reg.conflicts();
    ok(cf.length === 1 && cf[0].rule === 'R4' && cf[0].id === 'mcp.srv.a__b', 'R4：冲突已记录（供 server 卡片标红）');
  }

  // ---------- E：R5 wire 撞内置（内置优先） ----------
  console.log('--- E R5 撞内置 ----------');
  {
    // 注：正常命名空间下 glean__ 与 mcp__ 不会相撞，R5 为防御性规则；此处经显式 wire 触发。
    const logs = [];
    const reg = createToolRegistry({ diag: (m) => logs.push(m) });
    ok(reg.register(mkDef('glean.list_docs', { source: 'builtin', serverId: null, wire: 'glean__list_docs' })).ok, 'R5：内置工具先注册');
    const ext = reg.register(mkDef('mcp.ext.thing', { source: 'mcp', serverId: 'ext', wire: 'glean__list_docs' }));
    ok(ext.ok === false && ext.code === 'R5', 'R5：外部工具撞内置 wire → 拒绝（' + ext.code + '）');
    ok(reg.findByWire('glean__list_docs').id === 'glean.list_docs', 'R5：内置仍可用');
    ok(reg.get('mcp.ext.thing') === null, 'R5：外部工具被禁用（未进表）');
    ok(reg.serverConflicts('ext').length === 1 && reg.serverConflicts('ext')[0].rule === 'R5', 'R5：冲突挂在对应 server 上');
    ok(logs.some((m) => /显式 wire 与 id 派生值不一致/.test(m)), '异议3：显式 wire 与派生值不一致 → diag 留痕（防隐形映射漂移）');
  }

  // ---------- F：R6 上限截断（按优先级，不按插入序） ----------
  console.log('--- F R6 上限截断 ----------');
  {
    const reg = createToolRegistry({ diag: () => {} });
    const d = async () => ({ content: [{ type: 'text', text: 'ok' }] });
    for (let i = 0; i < 60; i++) reg.register({ id: 'mcp.bulk.t' + i, source: 'mcp', serverId: 'bulk', handler: d }); // MCP 兜底（插入最早）
    for (let i = 0; i < 2; i++) reg.register({ id: 'mcp.exact.e' + i, source: 'mcp', serverId: 'exact', handler: d });
    for (let i = 0; i < 3; i++) reg.register({ id: 'glean.b' + i, source: 'builtin', serverId: null, sideEffect: 'read', handler: d }); // 内建（插入最晚）
    ok(reg.list().length === 65, 'R6：注册总数 65（构造能区分优先级的输入）');
    const spec = ['mcp.bulk.*', 'mcp.exact.e0', 'mcp.exact.e1', 'glean.b0', 'glean.b1', 'glean.b2'];
    const wires = reg.toWireTools(spec).map((t) => t.function.name);
    ok(wires.length === MAX_TOOLS_PER_REQUEST && wires.length === 64, 'R6：超限截断到 64（实际 ' + wires.length + '）');
    const has = (n) => wires.indexOf(n) >= 0;
    ok(has('glean__b0') && has('glean__b1') && has('glean__b2'), 'R6：内建（最高优先）全部保留——按插入序会被砍，据此证优先级');
    ok(has('mcp__exact__e0') && has('mcp__exact__e1'), 'R6：agent 白名单精确引用保留');
    const dropped = reg.resolveAllowSpecReport(spec).truncated;
    ok(dropped.length === 1 && dropped[0].indexOf('mcp.bulk.') === 0, 'R6：被截断的是 MCP 兜底项（' + dropped.join(',') + '）');
  }

  // ---------- G：§7.1 副作用分级 ----------
  console.log('--- G §7.1 副作用分级 ----------');
  {
    const reg = createToolRegistry({ diag: () => {} });
    const d = async () => ({ content: [{ type: 'text', text: 'ok' }] });
    reg.register({ id: 'mcp.s.a', source: 'mcp', serverId: 's', handler: d });
    ok(reg.get('mcp.s.a').sideEffect === 'write', '§7.1：MCP 无 annotations → 保守 write（不是 read）');
    reg.register({ id: 'mcp.s.b', source: 'mcp', serverId: 's', annotations: { readOnlyHint: true }, handler: d });
    ok(reg.get('mcp.s.b').sideEffect === 'read', '§7.1：readOnlyHint:true → read');
    reg.register({ id: 'mcp.s.c', source: 'mcp', serverId: 's', annotations: { destructiveHint: true }, handler: d });
    ok(reg.get('mcp.s.c').sideEffect === 'danger', '§7.1：destructiveHint:true → danger');
    reg.register({ id: 'mcp.s.e', source: 'mcp', serverId: 's', sideEffect: 'read', handler: d }); // 无 ann，试图下调
    ok(reg.get('mcp.s.e').sideEffect === 'write', '§7.1：无 annotations 时显式 read 也不能下调（仍 write）');
    ok(['read', 'write', 'network', 'danger'].indexOf(reg.get('mcp.s.c').sideEffect) >= 0, '§7.1：字面量就是 read/write/network/danger 四个');
  }

  // ---------- H：§4.4 描述前缀（不改原 description） ----------
  console.log('--- H §4.4 描述前缀 ----------');
  {
    const reg = createToolRegistry({ gleanTools: mkGlean() });
    const bt = reg.findByWire('glean__list_docs');
    const origDesc = bt.description;
    const wl = reg.toWireTools().find((t) => t.function.name === 'glean__list_docs');
    ok(/^【Glean·只读】/.test(wl.function.description), '§4.4：builtin 前缀 【Glean·只读】');
    ok(bt.description === origDesc, '§4.4：原始 description 未被就地改写（builtin）');

    const reg2 = createToolRegistry({ diag: () => {} });
    const def2 = { id: 'mcp.filesystem.read_file', source: 'mcp', serverId: 'filesystem', description: '读本地文件', handler: async () => ({ content: 'x' }) };
    reg2.register(def2);
    const w2 = reg2.toWireTools(['mcp.filesystem.*']);
    ok(/^【MCP:filesystem·可能写盘】/.test(w2[0].function.description), '§4.4：mcp 前缀 【MCP:<id>·可能写盘】（无 ann→write）');
    ok(w2[0].function.description === '【MCP:filesystem·可能写盘】读本地文件', '§4.4：前缀 + 原描述拼接');
    ok(def2.description === '读本地文件', '§4.4：原始 description 未被就地改写（mcp）');
  }

  // ---------- I：resolveAllowSpec（缺省/通配/非法项） ----------
  console.log('--- I resolveAllowSpec ----------');
  {
    const reg = createToolRegistry({ gleanTools: mkGlean() });
    const d = async () => ({ content: [{ type: 'text', text: 'ok' }] });
    reg.register({ id: 'mcp.filesystem.read_file', source: 'mcp', serverId: 'filesystem', handler: d });
    reg.register({ id: 'mcp.filesystem.write_file', source: 'mcp', serverId: 'filesystem', handler: d });
    const def = reg.resolveAllowSpec();
    ok(def.length === 5 && def.every((t) => t.source === 'builtin' && t.sideEffect === 'read'), '缺省 → 仅内建只读 5 项');
    ok(def.every((t) => t.id.indexOf('mcp.') !== 0), '缺省 → 绝不包含任何 mcp.*');
    const wild = reg.resolveAllowSpec(['mcp.filesystem.*']);
    ok(wild.length === 2 && wild.every((t) => t.serverId === 'filesystem'), '通配 mcp.filesystem.* 展开 2 个');
    const rep = reg.resolveAllowSpecReport(['glean.list_docs', 'mcp.nope.x', '', 42]);
    ok(rep.tools.length === 1 && rep.tools[0].id === 'glean.list_docs', '非法项被丢弃，合法项保留');
    ok(rep.errors.length === 3, '非法项进 toolSpecError（' + rep.errors.length + ' 条：未找到/空/非字符串）');
  }

  // ---------- J：toWireTools OpenAI 口径 ----------
  console.log('--- J toWireTools OpenAI 口径 ----------');
  {
    const reg = createToolRegistry({ gleanTools: mkGlean() });
    const w = reg.toWireTools();
    ok(w.length === 5, '内建 5 只读工具全部下发（' + w.length + '）');
    const bad = w.filter((t) => t.type !== 'function' || !t.function || typeof t.function.name !== 'string'
      || !/^[a-zA-Z0-9_-]{1,64}$/.test(t.function.name) || t.function.name.indexOf('.') >= 0
      || typeof t.function.description !== 'string' || !t.function.parameters);
    ok(bad.length === 0, 'OpenAI 口径 {type:function, function:{name,description,parameters}} 且 name 合法（≤64、无 .）');
    ok(w.every((t) => t.function.name.length <= 64), 'wire 名长度 ≤64');
  }

  // ---------- K：execute（反查 + gate 接缝 + 真调 callTool） ----------
  console.log('--- K execute ----------');
  {
    const reg = createToolRegistry({ gleanTools: mkGlean() });
    const r = await reg.execute({ id: 'c1', type: 'function', function: { name: 'glean__list_docs', arguments: '{}' } });
    ok(r.ok === true && JSON.stringify(r.content).indexOf('减肥笔记.md') >= 0, 'execute 真调到 callTool（list_docs 返回库内文档）');
    ok(typeof r.ms === 'number', 'execute 返回 ms 计时');
    const bad = await reg.execute({ function: { name: 'glean__nope', arguments: '{}' } });
    ok(bad.ok === false && /未知工具/.test(bad.error) && bad.denied === false, 'wire 反查失败 → 明确错误（非静默空）');
    const denied = await reg.execute({ function: { name: 'glean__list_docs', arguments: '{}' } }, { gate: () => ({ allow: false, reason: '测试拒绝' }) });
    ok(denied.ok === false && denied.denied === true && denied.error === '测试拒绝', '注入 gate 拒绝 → denied:true（M2.3 接缝）');
    reg.register({ id: 'mcp.w.w', source: 'mcp', serverId: 'w', annotations: { readOnlyHint: false }, handler: async () => ({ content: 'x' }) });
    const wc = await reg.execute({ function: { name: 'mcp__w__w', arguments: '{}' } });
    ok(wc.ok === false && wc.denied === true, '默认 gate：非只读一律拒绝（fail-closed）');
    const badJson = await reg.execute({ function: { name: 'glean__list_docs', arguments: '{oops' } });
    ok(badJson.ok === false && /JSON/.test(badJson.error), '参数非合法 JSON → 明确错误');
  }

  // ---------- L：超时（绝不 resolve 的 handler） ----------
  console.log('--- L 超时 ----------');
  {
    const reg = createToolRegistry({ diag: () => {} });
    reg.register({ id: 'mcp.slow.x', source: 'mcp', serverId: 'slow', annotations: { readOnlyHint: true }, timeoutMs: 30, handler: () => new Promise(() => {}) });
    const t0 = Date.now();
    const r = await reg.execute({ function: { name: 'mcp__slow__x', arguments: '{}' } }, { gate: () => true });
    const dt = Date.now() - t0;
    ok(r.ok === false && /超时/.test(r.error), '超时：永不 resolve 的 handler → 明确超时错误');
    ok(dt < 1500, '超时：在 ~timeoutMs 内收尾（实际 ' + dt + 'ms），不留悬挂');
    if (typeof process.getActiveResourcesInfo === 'function') {
      await new Promise((res) => setTimeout(res, 20));
      const res2 = process.getActiveResourcesInfo();
      ok(res2.indexOf('Timeout') < 0, '超时后无残留定时器（可正常退出；活跃资源：' + (res2.join(',') || '无') + '）');
    }
  }

  // ---------- M：R3 重复 + unregisterByServer ----------
  console.log('--- M R3 重复 / unregisterByServer ----------');
  {
    const reg = createToolRegistry({ diag: () => {} });
    const d = async () => ({ content: [{ type: 'text', text: 'ok' }] });
    ok(reg.register({ id: 'mcp.s.t', source: 'mcp', serverId: 's', handler: d }).ok, 'R3：首个工具注册成功');
    const b = reg.register({ id: 'mcp.s.t', source: 'mcp', serverId: 's', handler: d });
    ok(b.ok === false && b.code === 'R3', 'R3：同 server 同工具名重复 → 后者丢弃（' + b.code + '）');
    ok(reg.list().filter((t) => t.id === 'mcp.s.t').length === 1, 'R3：注册表内不重复');
    reg.register({ id: 'mcp.s.t2', source: 'mcp', serverId: 's', handler: d });
    const n = reg.unregisterByServer('s');
    ok(n === 2 && reg.get('mcp.s.t') === null && reg.get('mcp.s.t2') === null, 'unregisterByServer 清掉该 server 全部工具（' + n + '）');
  }

  // ---------- N：§4.2 长度守护（serverId 过长 → 截断 + 冻结） ----------
  console.log('--- N §4.2 长度守护 ----------');
  {
    const logs = [];
    const reg = createToolRegistry({ diag: (m) => logs.push(m) });
    const d = async () => ({ content: [{ type: 'text', text: 'ok' }] });
    const longId = 'x'.repeat(80);
    const a = reg.register({ id: 'mcp.' + longId + '.read_file', source: 'mcp', serverId: longId, handler: d });
    ok(a.ok && a.wire.length <= 64, '长度守护：超长 serverId → wire 仍 ≤64（' + a.wire.length + '）');
    ok(logs.some((m) => /serverId 过长，截断为/.test(m)), '长度守护：注册阶段提示「serverId 过长，截断为 xxx」');
    const b = reg.register({ id: 'mcp.' + longId + '.write', source: 'mcp', serverId: longId, handler: d });
    ok(b.ok, '长度守护：同 server 第二个工具仍可注册');
    const segA = a.wire.slice('mcp__'.length, a.wire.length - '__read_file'.length);
    const segB = b.wire.slice('mcp__'.length, b.wire.length - '__write'.length);
    ok(segA === segB && segA.length > 0, '长度守护：截断值已冻结（两个工具用同一 server 命名段）');
  }

  console.log('==================================================================');
  console.log('断言：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log(fail === 0 ? '结果：ALL PASS' : '结果：FAIL');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
