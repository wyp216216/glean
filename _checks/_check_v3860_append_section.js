/* ============================================================================
 * _check_v3860_append_section.js —— v3.86.0 专项门禁：标题小节追加（需求池 #3 补充候选收尾）
 *
 * 背景：#3「MCP / CLI 补链路体检与写出口」最后一块 —— agent 想把一段内容写进《X》的
 *   「参考」小节，此前做不到（写面只有 append_diary / meeting_extract_actions 两个特化口）。
 *   对位 Obsidian 1.15「在指定标题下追加/前置内容」。本轮落：
 *     · MCP 工具 append_section（第 15 只）+ CLI `glean append <路径|标题> <小节标题> <内容>`
 *     · 暴露面第 7 行（GUI 勾选表 + toolAllow 默认集 + MCP_KNOWN_TOOLS）
 *     · allowAppend 总闸从「唯一写入口」扩为「写工具双闸」（append_diary + append_section）
 *
 * 三处同源（与 v3.63 / v3.75 / v3.81 同款结构）：
 *   ① tools/glean-tools.js：appendUnderHeading 纯函数（判定真源）+ appendSection（写盘闸收口）
 *   ② mcp-server.js：MCP 面走 callTool；CLI `glean append` 走同一份 gt.appendSection
 *   ③ tauri-poc Rust：MCP_TOOLS_JSON 一只 + tools_loop.rs exec_tool 分发 / exec_append_section
 *      / append_under_heading（与 JS 同一份 fixture 期望，cargo test 咬住）
 *
 * 红线（docs/99-需求池.md §二 补充候选段三条，逐条咬住）：
 *   · 只追加不改既有行：实现只做行数组拼接；
 *   · 目标标题不存在（不新建）/ 重名歧义（不猜）明确报错、零写盘（fixture md5 证明）；
 *   · 追加语义：小节末尾插入，尾空行收敛（反复追加不越积越多），不重排原文任何一行；
 *   · 围栏代码块里的 `## x` 不算标题（复用 links fenceRangesOf —— 第四消费点，不写第二套）；
 *   · 只认 md/markdown（txt 无标题语法 / json 追加毁结构 → 拒）；写盘走 absOf / safeJoin 限库；
 *   · EOL 保持（\r\n 原样），受 toolAllow + allowAppend 双闸。
 *
 * 覆盖：
 *   §1  单一真源 + 导出接线（fenceRangesOf 第四消费点 / appendSection 单一写盘闸）
 *   §2  ★ 真跑 appendUnderHeading（与 Rust 单测同一份 fixture 期望）
 *   §3  ★ 真跑 appendSection（临时库 fixture：写入 / 围栏 / 歧义零写盘 / CRLF / 收敛 / 扩展名拒）
 *   §4  ★ 真跑 callTool('append_section') + toolDefs 15 + CLI/暴露面接线
 *   §5  跨源接线（Rust MCP_TOOLS_JSON 逐字段 / exec_tool 分发 / 双闸两侧同构）
 *   §6  ★ hasTeeth 5 组（变异 → 必须 FAIL）
 *
 * 纪律：纯 Node、不启 GUI、不联网；fixture 一律写 os.tmpdir()，收尾清理；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const mod = readSrc('links/index.js');
const tools = readSrc('tools/glean-tools.js');
const server = readSrc('mcp-server.js');
const mainSrc = readSrc('main.js');
const bootSrc = readSrc('ai/host-boot.js');
const htmlSrc = readSrc('index.html');
const rendererSrc = readSrc('renderer.js');
const rustMcp = readSrc('tauri-poc/src-tauri/src/mcp_server.rs');
const rustLoop = readSrc('tauri-poc/src-tauri/src/tools_loop.rs');

// ---------- 纯函数抽取（门禁真跑同一份源码；不依赖 require 缓存） ----------
function extractBetween(src, beginMark, endMark) {
  const a = src.indexOf(beginMark);
  const b = src.indexOf(endMark);
  if (a < 0 || b < 0 || b <= a) return '';
  return src.slice(a, b);
}
const PURE_BLOCK = () => extractBetween(tools, '/* V3860_APPEND_SECTION_BEGIN */', '/* V3860_APPEND_SECTION_END */');
const API_BLOCK = () => extractBetween(tools, '/* V3860_APPEND_SECTION_API_BEGIN */', '/* V3860_APPEND_SECTION_API_END */');
function makeAppendUnderHeading(src) {
  const body = extractBetween(src, '/* V3860_APPEND_SECTION_BEGIN */', '/* V3860_APPEND_SECTION_END */');
  return new Function('linksStore', body + '\nreturn appendUnderHeading;')(require(path.join(__dirname, '..', 'links/index.js')));
}
function makeAppendSection(src, stubs) {
  const body = extractBetween(src, '/* V3860_APPEND_SECTION_API_BEGIN */', '/* V3860_APPEND_SECTION_API_END */');
  return new Function('resolveDoc', 'readDoc', 'absOf', 'appendUnderHeading', 'fs',
    body + '\nreturn appendSection;')(stubs.resolveDoc, stubs.readDoc, stubs.absOf,
    makeAppendUnderHeading(src), fs);
}
function makeAllowedTools(src) {
  const m = /function allowedTools\(\) \{[\s\S]*?\n  \}/.exec(src);
  if (!m) return null;
  return new Function('gt', 'payload', m[0] + '\nreturn allowedTools();');
}

// ---------- fixture 库（真跑用；收尾清理） ----------
function makeLib() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3860-'));
  fs.writeFileSync(path.join(tmp, '甲.md'),
    '# 甲\n\n## 正文\n\n第一段。\n\n## 参考\n\n旧条目。\n\n## 备注\n\n完。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, '围栏.md'),
    '# 乙\n\n```md\n## 参考\n```\n\n## 参考\n\n正文。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, '歧义.md'),
    '# 丙\n\n## 参考\n\n一。\n\n## 备注\n\n## 参考\n\n二。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, '表格.txt'), 'txt 无标题语法\n', 'utf8');
  fs.writeFileSync(path.join(tmp, '数据.json'), '{"a":1}\n', 'utf8');
  fs.writeFileSync(path.join(tmp, '回车.md'), '# 己\r\n\r\n## 参考\r\n\r\n旧条目。\r\n', 'utf8');
  return tmp;
}
function md5Tree(dir) {
  const out = {};
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    const st = fs.statSync(abs);
    out[name] = st.isDirectory() ? '(dir)' : crypto.createHash('md5').update(fs.readFileSync(abs)).digest('hex');
  }
  return out;
}

section('§1 单一真源 + 导出接线');
ok(/function appendUnderHeading\(raw, heading, content\)/.test(tools),
  'appendUnderHeading 纯函数已定义（判定真源，零 fs）');
ok(/appendUnderHeading,/.test(tools), 'appendUnderHeading 已导出（门禁真跑同一份源码）');
ok(/function appendSection\(key, heading, content\)/.test(tools)
  && /appendSection };/.test(tools.replace(/[\s\S]*?return \{ toolDefs/, '')),
  'appendSection 已定义并导出（写盘闸单一收口）');
ok(/linksStore\.fenceRangesOf\(text\)/.test(tools),
  '★ 围栏判定复用 links fenceRangesOf（第四消费点，不写第二套掩码）');
ok(/fenceRangesOf \};/.test(mod), 'links/index.js 已导出 fenceRangesOf（工具侧可复用）');
ok(/appendUnderHeading\(raw, heading, content\);\s*if \(!r\.ok\) return r;/.test(tools)
  && /fs\.writeFileSync\(abs, r\.text, 'utf-8'\)/.test(tools),
  'appendSection = 纯变换先行（报错零写盘）→ absOf 越库守卫 → 落盘');
ok((server.match(/case 'append': \{/) || []).length === 1, "CLI `glean append` 子命令在册（恰一处）");
ok(server.indexOf('gt.appendSection(key, heading, content)') > server.indexOf("case 'append': {"),
  '★ CLI 走同一份 gt.appendSection（判定 / 写盘闸零第二份）');
ok(/glean append <路径\|标题> <小节标题> <内容>/.test(server), 'help 文案已登记');
ok(/append_section'/.test(mainSrc) && /MCP_KNOWN_TOOLS = \['list_docs', 'search_notes', 'read_note', 'recent_notes', 'list_diary', 'append_diary', 'append_section'\]/.test(bootSrc),
  '暴露面接线：main.js toolAllow 默认集 + host-boot MCP_KNOWN_TOOLS 都含 append_section');
ok(/data-mcp-tool="append_section"/.test(htmlSrc) && /\['append_diary', 'append_section'\]\.forEach/.test(rendererSrc),
  'GUI 勾选表第 7 行 + renderer is-gated 双行联动');

section('§2 真跑 appendUnderHeading（与 Rust 单测同一份 fixture 期望）');
{
  const auh = makeAppendUnderHeading(tools);
  // 正常追加：插到「## 参考」小节末尾、与下一同级标题间收敛恰好一个空行
  const raw = '# 甲\n\n## 正文\n\n第一段。\n\n## 参考\n\n旧条目。\n\n## 备注\n\n完。\n';
  const p = auh(raw, '参考', '新条目。');
  ok(p.ok && p.headingLine === 7, '标题行定位（第 7 行）', p.headingLine);
  ok(p.ok && p.text === '# 甲\n\n## 正文\n\n第一段。\n\n## 参考\n\n旧条目。\n\n新条目。\n\n## 备注\n\n完。\n',
    '★ 追加位置与空行收敛逐字一致（与 Rust append_section_parity 同一份期望）');
  // 尾部空行收敛
  const p2 = auh('# 甲\n\n## 参考\n\n旧条目。\n\n\n\n## 备注\n', '参考', '新条目。');
  ok(p2.ok && p2.text === '# 甲\n\n## 参考\n\n旧条目。\n\n新条目。\n\n## 备注\n',
    '★ 原两个尾空行收敛为恰好一个（反复追加不越积越多）');
  // 小节到文件尾 + 保持原文末换行
  const p3 = auh('# 甲\n\n## 参考\n\n旧条目。\n', '参考', '新条目。');
  ok(p3.ok && p3.text === '# 甲\n\n## 参考\n\n旧条目。\n\n新条目。\n', '文件尾小节 + 末换行保持');
  // 更高级标题截断小节（### 算同小节、# 是边界）
  const p5 = auh('# 甲\n\n## 参考\n\n### 子节\n\n子内容。\n\n# 乙\n', '参考', '新条目。');
  ok(p5.ok && p5.text === '# 甲\n\n## 参考\n\n### 子节\n\n子内容。\n\n新条目。\n\n# 乙\n',
    '小节终点 = 下一个同级或更高级标题（### 并入本节、# 截断）');
  // 围栏保护
  const p6 = auh('# 甲\n\n```md\n## 参考\n```\n\n## 参考\n\n正文。\n', '参考', '新条目。');
  ok(p6.ok && p6.headingLine === 7, '★ 围栏代码块里的 ## 参考 不算标题（掩码生效）');
  // CRLF
  const p7 = auh('# 甲\r\n\r\n## 参考\r\n\r\n旧条目。\r\n', '参考', '新条目。');
  ok(p7.ok && p7.text === '# 甲\r\n\r\n## 参考\r\n\r\n旧条目。\r\n\r\n新条目。\r\n', '★ EOL 保持：\\r\\n 原样重建');
  // 入参守卫
  ok(auh(raw, '', 'x').error === 'heading 不能为空', 'heading 空守卫');
  ok(auh(raw, '参考', '  \n ').error === 'content 不能为空', 'content 空守卫');
  // 不存在 / 歧义
  ok(auh(raw, '不存在', 'x').error === '未找到标题「不存在」—— 不新建小节，未改动文件',
    '★ 标题不存在 → 明说不新建');
  const e2 = auh('# 甲\n\n## 参考\n\n一。\n\n## 备注\n\n## 参考\n\n二。\n', '参考', 'x');
  ok(e2.error === '标题「参考」出现 2 次（第 3、9 行），歧义不猜，未改动文件',
    '★ 重名歧义 → 列出行号、绝不猜（与 Rust 同一期望）');
}

section('§3 真跑 appendSection（临时库 fixture）');
let libPath = '';
try { libPath = makeLib(); } catch (e) { ok(false, 'fixture 建库失败：' + (e && e.message)); }
if (libPath) {
  const before = md5Tree(libPath);
  const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
  const inst = gt.createGleanTools({
    activeLib: () => ({ id: 'v3860', path: libPath, single: false }), settings: {}, diag: () => {},
  });
  const r1 = inst.appendSection('甲', '参考', '新条目。');
  ok(r1.ok && r1.rel === '甲.md' && r1.headingLine === 7, '正常追加（寻址走 resolveDoc 同一把尺子）',
    JSON.stringify(r1));
  ok(fs.readFileSync(path.join(libPath, '甲.md'), 'utf8')
    === '# 甲\n\n## 正文\n\n第一段。\n\n## 参考\n\n旧条目。\n\n新条目。\n\n## 备注\n\n完。\n',
    '★ 落盘结果与 §2 纯函数期望逐字一致');
  // 歧义 / 不存在 / 扩展名拒 → 零写盘
  const rDup = inst.appendSection('歧义', '参考', 'x');
  const rMiss = inst.appendSection('甲', '不存在', 'x');
  const rTxt = inst.appendSection('表格', 'x', 'y');
  const rJson = inst.appendSection('数据', 'x', 'y');
  ok(rDup.ok === false && /出现 2 次/.test(rDup.error), '歧义报错（列行号）');
  ok(rMiss.ok === false && /未找到标题/.test(rMiss.error), '不存在报错（不新建）');
  ok(rTxt.ok === false && /不是 md\/markdown/.test(rTxt.error), '★ txt 拒（无标题语法）');
  ok(rJson.ok === false && /不是 md\/markdown/.test(rJson.error), '★ json 拒（追加会毁结构）');
  const after = md5Tree(libPath);
  const unchanged = Object.keys(before).every((k) => before[k] === after[k] || k === '甲.md');
  ok(unchanged, '★ 错误路径零写盘：除甲.md 外全树 md5 前后逐位一致');
  ok(fs.readFileSync(path.join(libPath, '歧义.md'), 'utf8').indexOf('x') < 0, '歧义文档未被写入任何内容');
  // CRLF
  const r6 = inst.appendSection('回车', '参考', '新条目。');
  ok(r6.ok && fs.readFileSync(path.join(libPath, '回车.md'), 'utf8')
    === '# 己\r\n\r\n## 参考\r\n\r\n旧条目。\r\n\r\n新条目。\r\n', '★ CRLF 文档落盘后行尾原样');
  // 反复追加收敛
  inst.appendSection('甲', '正文', 'A');
  inst.appendSection('甲', '正文', 'B');
  ok(fs.readFileSync(path.join(libPath, '甲.md'), 'utf8').indexOf('第一段。\n\nA\n\nB\n\n## 参考') >= 0,
    '★ 反复追加：条目间恰好一个空行，不越积越多');
  // 越库 / 未选库
  const none = gt.createGleanTools({ activeLib: () => null, settings: {}, diag: () => {} });
  ok(none.appendSection('甲', '参考', 'x').error === '未找到文档：甲', '未选库 → 寻址失败明说');
  const outLib = gt.createGleanTools({
    activeLib: () => ({ id: 'v3860', path: libPath, single: false }), settings: {}, diag: () => {},
  });
  const rOut = outLib.appendSection('../逃逸', 'x', 'y');
  ok(rOut.ok === false, '越库路径寻址不命中（absOf 守卫在链路上）');
}

section('§4 真跑 callTool(append_section) + toolDefs 15');
{
  const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
  const inst = gt.createGleanTools({
    activeLib: () => ({ id: 'v3860', path: libPath, single: false }), settings: {}, diag: () => {},
  });
  const jsTools = inst.toolDefs();
  ok(jsTools.length === 15, 'Electron toolDefs 15 只（v3.86.0 +append_section）', jsTools.length + ' 只');
  const def = jsTools.find((t) => t.name === 'append_section');
  ok(!!def && JSON.stringify(def.inputSchema.required) === JSON.stringify(['path', 'heading', 'content']),
    'append_section schema：path/heading/content 三必填');
  const r = inst.callTool('append_section', { path: '甲', heading: '备注', content: '备注内容。' });
  ok(r && r.content[0].text === '已追加到 甲.md 的「备注」小节末尾（标题在第 17 行）',
    '★ callTool 成功文案（与 CLI 同一份 appendSection）', r && r.content[0].text);
  const rBad = inst.callTool('append_section', { path: '甲', heading: '没有', content: 'x' });
  ok(rBad && rBad.content[0].text.indexOf('未找到标题「没有」') === 0, 'callTool 错误文案原样透传');
  const rMiss = inst.callTool('append_section', { path: '并不存在', heading: 'x', content: 'y' });
  ok(rMiss && rMiss.content[0].text === '未找到文档：并不存在', '寻址失败原样回显 key');
}

section('§5 跨源接线（Rust 同源 + 双闸两侧同构）');
{
  const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
  const gtInst = gt.createGleanTools({ activeLib: () => null, settings: {}, diag: () => {} });
  const m = /MCP_TOOLS_JSON: &str = r#"\[([\s\S]*?)\]"#;/.exec(rustMcp);
  let rustTools = null;
  try { rustTools = m ? JSON.parse('[' + m[1] + ']') : null; } catch (_) { rustTools = null; }
  const expected = gtInst.toolDefs().filter((t) => t.name !== 'storyboard_generate');
  ok(!!rustTools && rustTools.length === 14, 'Rust MCP 面 14 只（恰缺 storyboard_generate）',
    rustTools ? rustTools.length + ' 只' : '解析失败');
  ok(!!rustTools && JSON.stringify(rustTools) === JSON.stringify(expected),
    '★ 跨源 toolDefs 逐字段全等（name/description/inputSchema 逐字节）');
  ok(/"glean\.append_section" => return exec_append_section\(app, args\)/.test(rustLoop),
    'Rust exec_tool 分发接上实现');
  ok(/fn append_under_heading\(raw: &str, heading: &str, content: &str\) -> Result<AppendPlan, String>/.test(rustLoop),
    'Rust append_under_heading 已实现（与 JS 同一份 fixture 期望，cargo test 咬住）');
  ok(/fn append_section_parity_with_electron_fixture/.test(rustLoop),
    'Rust 单测在册（改一处即双端红）');
  ok(/fence_ranges\(&text\)/.test(rustLoop), 'Rust 围栏判定复用 fence_ranges（不写第二套）');
  ok(/assert_eq!\(tools\.len\(\), 14,/.test(rustMcp) && /assert_eq!\(mcp_known_names\(\)\.len\(\), 14\);/.test(rustMcp),
    'Rust 单测口径同步到 14 只');
  // 双闸两侧同构
  ok(/\(t\.name === 'append_diary' \|\| t\.name === 'append_section'\) && m\.allowAppend === false/.test(server),
    '★ Electron allowedTools：append_section 同挂 allowAppend 总闸');
  ok(/name == "append_diary" \|\| name == "append_section"/.test(rustMcp),
    '★ Rust allowed_tools：同挂总闸（Electron 现状平移）');
  const at = makeAllowedTools(server);
  const fakeGt = { toolDefs: () => gtInst.toolDefs() };
  const shownOff = at ? at(fakeGt, { settings: { mcpServer: { allowAppend: false } } })
    .map((t) => t.name) : [];
  const shownOn = at ? at(fakeGt, { settings: {} }).map((t) => t.name) : [];
  ok(at && shownOff.indexOf('append_section') < 0 && shownOff.indexOf('append_diary') < 0
    && shownOff.indexOf('meeting_extract_actions') >= 0,
    '★ allowAppend=false：两只写工具都藏、meeting 只受 toolAllow 管（现状平移）');
  ok(at && shownOn.indexOf('append_section') >= 0, 'allowAppend 缺省 fail-open：append_section 默认在册');
}

section('§6 ★ hasTeeth（变异 → 必须 FAIL）');
{
  // 牙1：歧义不猜（打掉歧义判定 → 歧义样本变成「可写」）
  hasTeeth('重名歧义不猜（砍掉歧义拒绝分支）',
    (src) => {
      try {
        const auh = makeAppendUnderHeading(src);
        const r = auh('# 甲\n\n## 参考\n\n一。\n\n## 备注\n\n## 参考\n\n二。\n', '参考', 'x');
        return r.ok === false && /出现 2 次/.test(r.error || '');
      } catch (_) { return false; }
    },
    tools,
    (() => {
      const block = PURE_BLOCK();
      return tools.replace(block, block.replace('if (dupLines.length > 1) {', 'if (false) {'));
    })());

  // 牙2：尾空行收敛（砍掉回退循环 → 尾部空行越积越多）
  hasTeeth('尾部空行收敛（砍掉回退循环）',
    (src) => {
      try {
        const auh = makeAppendUnderHeading(src);
        const r = auh('# 甲\n\n## 参考\n\n旧条目。\n\n\n\n## 备注\n', '参考', '新条目。');
        return r.ok && r.text === '# 甲\n\n## 参考\n\n旧条目。\n\n新条目。\n\n## 备注\n';
      } catch (_) { return false; }
    },
    tools,
    (() => {
      const block = PURE_BLOCK();
      return tools.replace(block, block.replace('while (at - 1 > headIdx && lines[at - 1].trim() === \'\') at--;', 'while (false) at--;'));
    })());

  // 牙3：扩展名拒（txt 放行 → 写坏无标题语法的文件）
  hasTeeth('txt/json 扩展名拒（打掉扩展名判定）',
    (src) => {
      try {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3860t-'));
        const txtAbs = path.join(tmp, '表格.txt');
        fs.writeFileSync(txtAbs, 'txt 无标题语法\n', 'utf8');
        const aps = makeAppendSection(src, {
          resolveDoc: () => ({ rel: '表格.txt' }),
          readDoc: () => 'txt 无标题语法\n',
          absOf: () => txtAbs,
        });
        const r = aps('表格', 'x', 'y');
        const changed = fs.readFileSync(txtAbs, 'utf8') !== 'txt 无标题语法\n';
        fs.rmSync(tmp, { recursive: true, force: true });
        return r.ok === false && /不是 md\/markdown/.test(r.error || '') && !changed;
      } catch (_) { return false; }
    },
    tools,
    (() => {
      const block = API_BLOCK();
      return tools.replace(block, block.replace('if (!/\\.(md|markdown)$/i.test(rel)) {', 'if (false) {'));
    })());

  // 牙4：allowAppend 双闸（把 append_section 摘出总闸 → 关闸后仍暴露）
  hasTeeth('allowAppend 双闸（append_section 摘出总闸 → 关闸后仍暴露）',
    (src) => {
      try {
        const at = makeAllowedTools(src);
        if (!at) return false;
        const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
        const inst = gt.createGleanTools({ activeLib: () => null, settings: {}, diag: () => {} });
        const names = at({ toolDefs: () => inst.toolDefs() },
          { settings: { mcpServer: { allowAppend: false } } }).map((t) => t.name);
        return names.indexOf('append_section') < 0 && names.indexOf('append_diary') < 0;
      } catch (_) { return false; }
    },
    server,
    server.replace("(t.name === 'append_diary' || t.name === 'append_section') && m.allowAppend === false",
      "t.name === 'append_diary' && m.allowAppend === false"));

  // 牙5：跨源逐字段（改 Rust 侧 append_section 描述一个字 → 双端 JSON 分叉）
  hasTeeth('跨源逐字段（改 Rust append_section 描述一个字）',
    (rs) => {
      try {
        const m2 = /MCP_TOOLS_JSON: &str = r#"\[([\s\S]*?)\]"#;/.exec(rs);
        const list = m2 ? JSON.parse('[' + m2[1] + ']') : null;
        const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
        const inst = gt.createGleanTools({ activeLib: () => null, settings: {}, diag: () => {} });
        return JSON.stringify(list) === JSON.stringify(inst.toolDefs().filter((t) => t.name !== 'storyboard_generate'));
      } catch (_) { return false; }
    },
    rustMcp,
    rustMcp.replace('绝不猜、不新建小节）。path 支持相对路径、文件名或标题',
      '绝不猜、不新建小节）。path 支持相对路径、文件名或标题 '));
}

// ---------- 收尾 ----------
try { fs.rmSync(libPath, { recursive: true, force: true }); } catch {}
console.log('\n============================================');
console.log('v3.86.0 标题小节追加专项门禁：' + pass + ' 通过 / ' + fail + ' 失败（牙 ' + teeth + ' 组）');
if (fail > 0) { console.log('FAIL: ' + fails.join(' | ')); process.exit(1); }
process.exit(0);
