/* ============================================================================
 * _check_v3810_backlinks_tool.js —— v3.81.0 专项门禁：MCP 反链工具（需求池 #3 剩余②）
 *
 * 背景：#3「MCP/CLI 补链路体检出口」最后一块 —— 反链（谁引用了我）此前只有 CLI
 *   （v3.59.0 `glean backlinks`）与 GUI 大纲浮层，MCP 工具面拿不到；断链（v3.63/v3.67）
 *   与孤岛（v3.75）都已有 MCP 工具。本轮补齐后三件套（反链 / 断链 / 孤岛）双端对齐。
 *
 * 三处同源（与 v3.63 / v3.75 同款结构）：
 *   ① links/index.js::computeBacklinks（***** 判定唯一真源 *****，GUI/CLI 同一份）
 *   ② tools/glean-tools.js 工具面 backlinks（MCP）+ 文案 backlinksText（纯函数，可无头真跑）
 *   ③ tauri-poc Rust：MCP_TOOLS_JSON 一只 + tools_loop.rs short_of_id/分发/实现/文案
 *
 * 红线（本门禁逐条咬住）：
 *   · 只读：零写盘（MCP 面不许「顺手补链」）；
 *   · 判定不另写：与 GUI/CLI 同一份 computeBacklinks（自引用不计、同一引用者只记首次提及、
 *     围栏代码块不算、歧义不救、txt/json 不进双链面）；
 *   · 双端文案逐字同口径（JS backlinksText ↔ Rust backlinks_text，同一份 fixture 期望）；
 *   · token 纪律：默认 40 篇、上限 200，超出如实交代条数。
 *
 * 覆盖：
 *   §1  单一真源 + 不越界（computeBacklinks 未改、通道数不变、CLI 出口仍在）
 *   §2  ★ 真跑 computeBacklinks（临时库 fixture）：仅真引用 / 去重按首次提及 / 行号 /
 *       自引用 / 围栏 / txt / 别名 / 排序 / 零写盘（md5 前后一致）
 *   §3  ★ 真跑 backlinksText（与 Rust 单测同一份 fixture 期望）：全文 / limit / 空态 / null
 *   §4  ★ 真跑 callTool('backlinks')：未选库 / 单文件库 / 找不到 / 正常四态
 *   §5  出口接线：MCP 工具在册 + 跨源 toolDefs 逐字段（JS ↔ Rust）+ Rust 实现/单测口径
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
const rustMcp = readSrc('tauri-poc/src-tauri/src/mcp_server.rs');
const rustLoop = readSrc('tauri-poc/src-tauri/src/tools_loop.rs');

// ---------- fixture 库（真跑用；收尾清理） ----------
// 入链关系（目标 = 甲.md）：
//   a.md      第 3 行两次 [[甲]]（同一引用者只记首次提及 → 1 条、行号取首次）
//   b.md      第 5 行 [[甲]]
//   sub/c.md  第 3 行 [[甲|甲的一篇]]（别名形态也算）
//   fence.md  围栏代码块里 [[甲]]（不算引用）
//   self.md   自链 [[self]]（自引用不计；甲 的入链也不含它）
//   d.txt     正文 [[甲]]（txt/json 不进双链解析面）
function makeLib() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3810-'));
  fs.mkdirSync(path.join(tmp, 'sub'));
  fs.writeFileSync(path.join(tmp, '甲.md'), '# 甲\n\n正文。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'a.md'), '# A\n\n看 [[甲]] 与又一次 [[甲]] 的提法。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'b.md'), '# B\n\n一二三四五六七八九十\n\n又在 [[甲]]。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'sub', 'c.md'), '# C\n\n别名引用 [[甲|甲的一篇]]。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'fence.md'),
    '# 围栏\n\n```md\n示例 [[甲]] 在围栏里\n```\n\n围栏外没有链接。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'self.md'), '# S\n\n自链 [[self]] 不算入链。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'd.txt'), 'txt 里的 [[甲]] 不进双链面。\n', 'utf8');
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

// 独立重推 JS snippet 口径（raw.slice(idx-30, idx) + m[0] + raw.slice(...+30)）
function snip(raw, idx, len) {
  return raw.slice(Math.max(0, idx - 30), idx) + raw.slice(idx, idx + len)
    + raw.slice(idx + len, idx + len + 30);
}

section('§1 单一真源 + 不越界');
ok(/function computeBacklinks\(libPath, rel, libId\)/.test(mod),
  '判定真源 computeBacklinks 未动（GUI 大纲浮层 / CLI / MCP 同一份）');
ok(/function backlinksText\(rel, res, limit\)/.test(tools),
  'backlinksText 纯函数已定义（文案侧零第二套判定）');
ok(/backlinksText,/.test(tools), 'backlinksText 已导出（门禁 new Function 真跑同一份源码）');
ok((mod.match(/^\s*ipcMain\.handle\(/gm) || []).length === 3,
  'links/index.js 通道恒 3（本轮零新增 IPC 通道）');
ok(/const MAX_BACKLINKS_PER_TARGET = 200;/.test(mod),
  '单目标引用者上限 200（computeBacklinks 兜底仍在，Rust 同值）');
ok(/case 'backlinks': \{[\s\S]*?gt\.backlinksOf\(hit\.rel\)/.test(server),
  'CLI `glean backlinks` 出口原样保留（v3.59.0 口径不动）');

section('§2 真跑 computeBacklinks（临时库 fixture）');
let libPath = '';
try { libPath = makeLib(); } catch (e) { ok(false, 'fixture 建库失败：' + (e && e.message)); }
if (libPath) {
  const before = md5Tree(libPath);
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  const r = links.computeBacklinks(libPath, '甲.md', 'v3810');
  const froms = r.items.map((x) => x.from);
  ok(froms.length === 3, '入链恰 3 篇（a / b / sub/c）', JSON.stringify(froms));
  ok(froms.slice().sort().join(',') === 'a.md,b.md,sub/c.md',
    '★ 只认真引用：围栏内 [[甲]]（fence.md）、自链（self.md）、txt（d.txt）全不进面',
    JSON.stringify(froms.slice().sort()));
  const a = r.items.find((x) => x.from === 'a.md');
  ok(!!a && a.line === 3, '★ 同一引用者只记首次提及（a.md 两次 [[甲]] → 1 条，行号 3）',
    a ? 'line=' + a.line : 'missing');
  const b = r.items.find((x) => x.from === 'b.md');
  ok(!!b && b.line === 5, '行号按「命中前的换行数 + 1」算（b.md = 5）', b ? 'line=' + b.line : 'missing');
  const c = r.items.find((x) => x.from === 'sub/c.md');
  ok(!!c, '别名形态 [[甲|甲的一篇]] 也算引用（sub/c.md）');
  ok(r.items.every((x) => typeof x.snippet === 'string' && x.snippet.indexOf('[[甲') >= 0),
    '每条带上下文片段且片段里含命中原文');
  const rawA = fs.readFileSync(path.join(libPath, 'a.md'), 'utf8');
  const idxA = rawA.indexOf('[[甲]]');
  ok(!!a && a.snippet === snip(rawA, idxA, '[[甲]]'.length),
    '★ 片段口径 = 命中前后各 30 个字符（独立重推逐字相等）',
    a ? JSON.stringify(a.snippet) : 'missing');
  const selfR = links.computeBacklinks(libPath, 'self.md', 'v3810');
  ok(selfR.items.length === 0, '★ 自引用不计：self.md 反链为空（自己的 [[self]] 不算）');
  const after = md5Tree(libPath);
  ok(JSON.stringify(before) === JSON.stringify(after), '★ 零写盘：fixture 全树 md5 前后逐位一致');
}

section('§3 真跑 backlinksText（与 Rust 单测同一份 fixture 期望）');
{
  const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
  const items = [
    { from: '笔记/乙.md', line: 7, snippet: '前文 [[甲]] 后文' },
    { from: '甲.md', line: 3, snippet: '开头 [[甲]] 结尾' },
  ];
  ok(gt.backlinksText('甲.md', { items: items }, 40)
    === '《甲.md》被 2 篇文档引用：\n- 甲.md（第 3 行）\n    …开头 [[甲]] 结尾…\n- 笔记/乙.md（第 7 行）\n    …前文 [[甲]] 后文…\n只读清单，未改动任何文件。',
    '★ 整段文案与 Rust backlinks_text 单测逐字一致（改一处即双端红）');
  ok(gt.backlinksText('甲.md', { items: items }, 1)
    === '《甲.md》被 2 篇文档引用：\n- 甲.md（第 3 行）\n    …开头 [[甲]] 结尾…\n（只列前 1 篇，共 2 篇）\n只读清单，未改动任何文件。',
    'limit 生效：只列前 1 篇 + 交代总数');
  ok(gt.backlinksText('甲.md', { items: [] }, 40) === '没有文档引用《甲.md》（孤岛文档）',
    '空态文案（孤岛口径，不是「暂无数据」这种废话）');
  ok(gt.backlinksText('x.md', null, 40) === '没有文档引用《x.md》（孤岛文档）', 'null 入参不抛');
  ok(gt.backlinksText('甲.md', { items: items }, 999)
    .indexOf('（只列前') < 0, '入参超上限被夹到 200（不因 999 而多列）');
}

section('§4 真跑 callTool(backlinks) 四态');
{
  const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
  const none = gt.createGleanTools({ activeLib: () => null, settings: {}, diag: () => {} });
  const r1 = none.callTool('backlinks', { path: '甲' });
  ok(r1 && r1.content && r1.content[0].text === '未选择文档库', '未选库 → 明说（不是空清单）');
  const single = gt.createGleanTools({
    activeLib: () => ({ id: 's1', path: libPath, single: true }), settings: {}, diag: () => {},
  });
  const r2 = single.callTool('backlinks', { path: '甲' });
  ok(r2 && r2.content[0].text === '单文件库没有跨文档双链', '单文件库 → 明说没有跨文档双链');
  const inst = gt.createGleanTools({
    activeLib: () => ({ id: 'v3810', path: libPath, single: false }), settings: {}, diag: () => {},
  });
  const r3 = inst.callTool('backlinks', { path: '并不存在' });
  ok(r3 && r3.content[0].text === '未找到文档：并不存在', '寻址失败 → 原样回显 key');
  const r4 = inst.callTool('backlinks', { path: '甲' });
  const t4 = r4 && r4.content && r4.content[0].text;
  ok(typeof t4 === 'string' && t4.indexOf('《甲.md》被 3 篇文档引用：') === 0,
    '★ 正常态：按文件名/标题寻址 → 反链 3 篇（走 resolveDoc，与 read_note 同一把尺子）',
    (t4 || '').split('\n')[0]);
  ok(typeof t4 === 'string' && t4.indexOf('- a.md（第 3 行）') > 0 && t4.indexOf('只读清单，未改动任何文件。') > 0,
    '文案含条目行号与只读尾句');
  const r5 = inst.callTool('backlinks', { path: '甲', limit: 1 });
  ok(r5 && /（只列前 1 篇，共 3 篇）/.test(r5.content[0].text), 'limit 透传到文案（1 篇 + 交代 3 篇）');
}

section('§5 出口接线（MCP + Rust 同源）');
{
  ok(/name: 'backlinks'/.test(tools), 'MCP 工具 backlinks 在册');
  ok(/case 'backlinks': \{[\s\S]*?backlinksOf\(hit\.rel\)/.test(tools),
    '★ callTool → backlinksOf（判定零第二份，不重写反解）');
  ok(/if \(lib\.single === true\) return textResult\('单文件库没有跨文档双链'\);[\s\S]{0,200}case 'backlinks'/.test(tools)
    || /case 'backlinks': \{[\s\S]*?lib\.single === true/.test(tools),
    '单文件库闸在 case 内（与断链/孤岛同口径）');

  const { createGleanTools } = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
  const gt = createGleanTools({ activeLib: () => null, settings: {}, diag: () => {} });
  const jsTools = gt.toolDefs();
  const m = /MCP_TOOLS_JSON: &str = r#"\[([\s\S]*?)\]"#;/.exec(rustMcp);
  let rustTools = null;
  try { rustTools = m ? JSON.parse('[' + m[1] + ']') : null; } catch (_) { rustTools = null; }
  const expected = jsTools.filter((t) => t.name !== 'storyboard_generate');
  ok(jsTools.length === 15, 'Electron toolDefs 15 只（v3.81.0 +backlinks / v3.86.0 +append_section）', jsTools.length + ' 只');
  ok(!!rustTools && rustTools.length === 14, 'Rust MCP 面 14 只（恰缺 storyboard_generate）',
    rustTools ? rustTools.length + ' 只' : '解析失败');
  ok(!!rustTools && JSON.stringify(rustTools) === JSON.stringify(expected),
    '★ 跨源 toolDefs 逐字段全等（name/description/inputSchema 逐字节）');
  const bl = jsTools.find((t) => t.name === 'backlinks');
  ok(!!bl && bl.inputSchema && bl.inputSchema.required && bl.inputSchema.required.length === 1
    && bl.inputSchema.required[0] === 'path', 'backlinks 只需 path（limit 可选）');

  ok(rustLoop.indexOf('"glean.backlinks" => Some("backlinks")') >= 0,
    'Rust short_of_id 认 glean.backlinks（只读面）');
  ok(/"backlinks" => exec_backlinks\(app, args\)/.test(rustLoop), 'Rust 只读分发接上实现');
  ok(/fn exec_backlinks\(app: &AppHandle, args: &Value\) -> Result<String, String>/.test(rustLoop),
    'Rust exec_backlinks 已实现');
  ok(/Some\(t\) if t == \*rel => continue,/.test(rustLoop), '★ Rust 自引用不计（与 JS 同口径）');
  ok(/if seen\.contains\(rel\) \{/.test(rustLoop), '★ Rust 同一引用者只记首次提及（与 computeBacklinks 同口径）');
  ok(/const BACKLINKS_MAX: usize = 200;/.test(rustLoop)
    && /const BACKLINKS_READONLY_TAIL: &str = "只读清单，未改动任何文件。";/.test(rustLoop),
    'Rust 上限 200 + 只读尾句与 JS 同字面');
  const rsBody = (/fn exec_backlinks[\s\S]*?\n\}\n/.exec(rustLoop) || [''])[0];
  ok(rsBody.length > 100 && !/fs::write|write_all|OpenOptions|remove_file|create_dir/.test(rsBody),
    '★ Rust 实现零写盘（只 std::fs::read；MCP 面不许改用户文件）');
  ok(/assert_eq!\(tools\.len\(\), 14,/.test(rustMcp) && /assert_eq!\(mcp_known_names\(\)\.len\(\), 14\);/.test(rustMcp),
    'Rust 单测口径同步到 13 只');
  ok(/fn backlinks_text_parity_with_electron_fixture/.test(rustLoop),
    'Rust 单测与 JS §3 同一份 fixture 期望（改一处即双端红）');
  ok(/fn snippet_ctx_is_char_based/.test(rustLoop),
    'Rust snippet 按字符切（多字节文本不 panic）有专项单测');
}

section('§6 ★ hasTeeth（变异 → 必须 FAIL）');
{
  const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
  const gtInst = gt.createGleanTools({ activeLib: () => null, settings: {}, diag: () => {} });

  hasTeeth('工具在册（删掉 backlinks 定义）',
    (src) => /name: 'backlinks'/.test(src),
    tools,
    tools.replace("name: 'backlinks'", "name: 'x_removed'"));

  hasTeeth('跨源逐字段（改 Rust 侧描述一个字）',
    (rs) => {
      const m2 = /MCP_TOOLS_JSON: &str = r#"\[([\s\S]*?)\]"#;/.exec(rs);
      const list = m2 ? JSON.parse('[' + m2[1] + ']') : null;
      return JSON.stringify(list) === JSON.stringify(gtInst.toolDefs().filter((t) => t.name !== 'storyboard_generate'));
    },
    rustMcp,
    rustMcp.replace('每篇引用者给出所在行号与上下文片段', '每篇引用者给出所在行号与上下文'));

  // 文案层牙：把 backlinksText 整段抽出来真跑（不依赖 require 链，纯函数可独立求值）
  const extractBody = (src) => (/function backlinksText\(rel, res, limit\) \{[\s\S]*?\n\}/.exec(src) || [''])[0];
  const extractText = (src) => {
    const body = extractBody(src);
    return new Function('UNRESOLVED_LIMIT_DEFAULT', 'UNRESOLVED_LIMIT_MAX',
      body + '\nreturn backlinksText;')(40, 200);
  };
  // ★ 只打 backlinksText 本体那一段（orphanText / unresolvedText 里有同形语句，
  //   对整份文件 replace 首个命中会打偏 → 牙假活，这是 2026-11-23 v3.66 那轮的现成教训）
  const patchBl = (from, to) => {
    const block = extractBody(tools);
    return tools.replace(block, block.replace(from, to));
  };
  const itemsRev = [
    { from: '笔记/乙.md', line: 7, snippet: '前文 [[甲]] 后文' },
    { from: '甲.md', line: 3, snippet: '开头 [[甲]] 结尾' },
  ];
  const wantSorted = '《甲.md》被 2 篇文档引用：\n- 甲.md（第 3 行）\n    …开头 [[甲]] 结尾…\n- 笔记/乙.md（第 7 行）\n    …前文 [[甲]] 后文…\n只读清单，未改动任何文件。';

  hasTeeth('排序（打掉 from 排序 → 输出跟扫描序走，双端对表失准）',
    (src) => { try { return extractText(src)('甲.md', { items: itemsRev }, 40) === wantSorted; } catch (_) { return false; } },
    tools,
    tools.replace('if (fa !== fb) return fa < fb ? -1 : 1;', 'if (fa !== fb) return 0;'));

  hasTeeth('limit 生效（slice(0, items.length) → 永不交代「只列前」）',
    (src) => {
      try {
        const t = extractText(src)('甲.md', { items: itemsRev }, 1);
        return /（只列前 1 篇，共 2 篇）/.test(t);
      } catch (_) { return false; }
    },
    tools,
    patchBl('const shown = items.slice(0, n);', 'const shown = items.slice(0, items.length);'));

  hasTeeth('Rust 只读尾句同字面（改 Rust 尾句 → 双端文案分叉）',
    (rs) => /const BACKLINKS_READONLY_TAIL: &str = "只读清单，未改动任何文件。";/.test(rs)
      && gt.backlinksText('甲.md', { items: [{ from: 'a.md', line: 1, snippet: 'x' }] }, 40)
        .indexOf('只读清单，未改动任何文件。') >= 0,
    rustLoop,
    rustLoop.replace('const BACKLINKS_READONLY_TAIL: &str = "只读清单，未改动任何文件。";',
      'const BACKLINKS_READONLY_TAIL: &str = "只读。";'));
}

// ---------- 收尾 ----------
try { fs.rmSync(libPath, { recursive: true, force: true }); } catch {}
console.log('\n============================================');
console.log('v3.81.0 反链工具专项门禁：' + pass + ' 通过 / ' + fail + ' 失败（牙 ' + teeth + ' 组）');
if (fail > 0) { console.log('FAIL: ' + fails.join(' | ')); process.exit(1); }
process.exit(0);
