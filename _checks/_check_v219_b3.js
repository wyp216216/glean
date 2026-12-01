/* ============================================================================
 * _check_v219_b3.js —— v2.19 B-批3「B7 文档三模式」专项门禁
 *
 * 覆盖（逐条对应 B7 六步实现顺序）：
 *   §S1 归一骨架：normalizeMode() 唯一真源 + setMode/requestMode 入口必经
 *   §S2 改名：文档 mode 域 'read' → 'preview'（全链路；AI 风险域 'read' 禁动）
 *   §S3 谓词拆分：isWritable(m = mode) / isRichEdit() 两个具名函数（禁裸判据；入参也走真源）
 *   §S4 三值：mode 取值域含 markdown + #mode-seg 三段 + .mode-thumb 三位 CSS
 *       + 裁定⑤/⑥ 写入能力不清零（气泡环 save / 命令面板插入 / #zen-save 随 isWritable + 语义注释钉）
 *   §G  同名异义守卫：文档 mode 用 'preview' 且 AI_TOOL_RISK_LEVELS 仍含 'read'
 *   §Z  有牙自证（原样 PASS / 变异 FAIL，repAll 全局替换）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v219_b3.js）。
 *   扫描类断言先 codeOnly；反向钉锚具名常量 / 带引号唯一字面量 / 唯一形态正则。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
// ★ v2.19 gates-hygiene：换用状态机版（与 _check_v219_b8f.js **逐字节同源**），保留字符串/模板
//   字面量内容。原朴素双正则会误吃字面量里的 `//`（如 'http://…' → 'http: ）；本门禁 codeOnly
//   只作用于 renderer.js（JS），故直接复用状态机版，无需语言分派。
// ⚠ 【已知限制 · v2.19 gates-hygiene 立案 / v2.19.1 待根治】
//   本状态机**不识别正则字面量**：renderer.js:1944 正则字符类内嵌反引号、:1945 内嵌单引号，
//   三引号状态机在此 desync → 此后 `//` 注释**不再剥离**（实测泄漏 393 行）。
//   ★ 受影响断言族 = `cnt(src, X) === N`：cnt 是裸计数，注释里出现同名词即虚增 N → 有**假绿**风险。
//   根治方向：codeOnly 增加「正则字面量感知」（第二真源）；b1 / b3 / b8f 三份须同步替换。
/** 剥掉注释（保留字符串字面量内容）——扫源码前必做，否则自己的注释会假命中
 *  ★ v3.12.11 根治【已知限制】：补「正则字面量感知」——st=0 遇 `/`（非 //、非 /*）时按
 *    前一有效字符判定 除法 vs 正则：标识符/数字/右括号/串尾后 = 除法；运算符/左括号/
 *    return 等关键字后 = 正则。正则体整段消费（含 [char-class]、\\ 转义、gimsuyvd 标志），
 *    不进输出流——正则内嵌的反引号/单引号不再把三态机带偏（renderer.js:1944/1945 案发点失效）。
 *    ★ 副作用 = cnt 口径变准：既往被泄漏注释虚增的计数回落，受影响断言已随之显式重基线。 */
function codeOnly(src) {
  let out = ''; let st = 0; let i = 0;
  const s = String(src);
  const RE_KEYWORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'do', 'else', 'case', 'yield', 'await']);
  const rePrecedes = (o) => {
    let k = o.length - 1;
    while (k >= 0 && /\s/.test(o[k])) k--;
    if (k < 0) return true;
    const c = o[k];
    if (/[A-Za-z0-9_$)\]`"]/.test(c)) {
      // 标识符结尾：return /re/ 这类关键字后仍是正则
      let e = k;
      while (e >= 0 && /[A-Za-z0-9_$]/.test(o[e])) e--;
      const word = o.slice(e + 1, k + 1);
      return RE_KEYWORDS.has(word);
    }
    return true; // 运算符 / 左括号后 → 正则字面量
  };
  while (i < s.length) {
    const c = s[i]; const d = s[i + 1];
    if (st === 0) {
      if (c === '/' && d === '/') { st = 1; i += 2; continue; }
      if (c === '/' && d === '*') { st = 2; i += 2; continue; }
      if (c === "'") { st = 3; out += c; i++; continue; }
      if (c === '"') { st = 4; out += c; i++; continue; }
      if (c === '`') { st = 5; out += c; i++; continue; }
      if (c === '/' && rePrecedes(out)) {
        // 正则字面量：整段消费不进输出（[char-class] 内的 / 不收口；\\ 转义跳双字）
        let j = i + 1; let inCls = false;
        while (j < s.length) {
          const cj = s[j];
          if (cj === '\\') { j += 2; continue; }
          if (cj === '[') inCls = true;
          else if (cj === ']') inCls = false;
          else if (cj === '/' && !inCls) break;
          j++;
        }
        let e = j + 1;
        while (e < s.length && /[gimsuyvd]/.test(s[e])) e++;
        i = e; continue;
      }
      out += c; i++; continue;
    }
    if (st === 1) { if (c === '\n') { st = 0; out += c; } i++; continue; }
    if (st === 2) { if (c === '*' && d === '/') { st = 0; i += 2; continue; } i++; continue; }
    if (c === '\\') { out += c + (d === undefined ? '' : d); i += 2; continue; }
    if (st === 3 && c === "'") { st = 0; out += c; i++; continue; }
    if (st === 4 && c === '"') { st = 0; out += c; i++; continue; }
    if (st === 5 && c === '`') { st = 0; out += c; i++; continue; }
    out += c; i++; continue;
  }
  return out;
}
const cnt = (s, sub) => String(s == null ? '' : s).split(sub).length - 1;
// 取 [a, b) 之间的切片：a 起点（不含）、b 终点（不含）皆不入 slice；缺 a → 空串，缺 b → 到末尾。
// （v2.19 gates-hygiene：S3-8 唯一性计数由「全文件」收窄为「requestMode 函数体」时引入。）
function sliceBetween(src, a, b) {
  const s = String(src == null ? '' : src);
  const i = s.indexOf(a);
  if (i < 0) return '';
  const j = s.indexOf(b, i + a.length);
  return s.slice(i, j < 0 ? s.length : j);
}
// requestMode 守门切片（函数头 → `modeInFlight = true;` 前，先 codeOnly）：S3-8「入参侧走真源」的判据域。
// ★ 收窄理由：全局 codeOnly 输出因状态机在 renderer.js:1944/1945 失配 → :4619 注释不被剥离，
//   使 cnt(RNC,'isWritable(m)') 由真实 1 处**虚增为 2**（详见上方【已知限制】立案）。
//   收窄到函数体后与 S3-8 标签语义一一对应（标签本就写「requestMode 里用 isWritable(m)」），
//   且该调用点唯一落在本切片内 → 精度提高而非放宽（本切片内无注释，codeOnly 亦正常）。
const reqModeBody = (src) => codeOnly(sliceBetween(src,
  'async function requestMode(m) {', '\n  modeInFlight = true;'));
// 文档模式域残留的裸 'read' 形态计数（codeOnly 后）；0 = 全部改名完毕。
// 逐形态核，不用裸词 count（避免误伤 AI 风险域 'read'）。
const DOC_READ_FORMS = [
  "mode === 'read'", "mode !== 'read'", "mode: 'read'", "mode = 'read'",
  "requestMode('read')", "let mode = 'read'", "? 'read' : 'edit'", "'edit' : 'read'",
];
const docReadLeft = (src) => {
  const c = codeOnly(src);
  return DOC_READ_FORMS.reduce((n, p) => n + cnt(c, p), 0);
};

const H = readSrc('index.html');
const R = readSrc('renderer.js');
const S = readSrc('styles.css');
const RNC = codeOnly(R);

console.log('===== v2.19 B批3 门禁：B7 文档三模式（编辑 / 预览 / Markdown）=====');

/* ==========================================================================
 * §S1. 归一骨架（step1）—— 唯一真源 + 两个入口必经
 * ========================================================================== */
section('S1. 归一骨架 normalizeMode()（step1 · 零行为变化）');
{
  ok(/function normalizeMode\s*\(/.test(RNC), 'S1-0 ★ 存在 normalizeMode() 函数');
  ok(cnt(RNC, 'function normalizeMode(') === 1, 'S1-1 ★ normalizeMode 定义唯一（单一真源，无重名覆盖）',
    'cnt=' + cnt(RNC, 'function normalizeMode('));
  // 入口必经：函数体首执行行即套归一
  ok(/async function requestMode\s*\(m\)\s*\{\s*\n\s*m = normalizeMode\(m\);/.test(R),
    'S1-2 ★ requestMode(m) 入口首行套 normalizeMode(m)');
  ok(/async function setMode\s*\(m\)\s*\{\s*\n\s*m = normalizeMode\(m\);/.test(R),
    'S1-3 ★ setMode(m) 入口首行套 normalizeMode(m)');
  // 过渡断言：白名单现役二值（step2 改名后 = preview/edit；step4 再扩 markdown 三值）
  ok(/function normalizeMode[\s\S]{0,400}?\?\s*v\s*:\s*'preview'/.test(RNC) && /v === 'preview'/.test(RNC),
    'S1-4 白名单现役二值 preview/edit（step2 改名后；step4 再扩 markdown）');
  // ★ 运行时钉：旧值 'read' 必须归一为 'preview'（向后兼容的唯一兑现点）。
  //   各探针/门禁里 mode: 'read' 的 fixture（B 类旧值）价值全系于此——没有这条，它们就是死数据。
  {
    const mm = R.match(/function normalizeMode\(v\) \{([\s\S]*?)\n\}/);
    const nm = mm ? new Function('v', mm[1]) : () => { throw new Error('normalizeMode 未提取到'); };
    ok(nm('read') === 'preview' && nm('edit') === 'edit' && nm('markdown') === 'markdown'
      && nm('preview') === 'preview' && nm('junk') === 'preview' && nm(undefined) === 'preview',
      'S1-5 ★ 运行时：normalizeMode(\'read\')===\'preview\' / 三值透传 / 未知值兜底 preview（B 类旧值 fixture 的兑现点）',
      'read→' + nm('read'));
  }
}

/* ==========================================================================
 * §S2. 改名 read → preview（step2）—— 文档模式域全链路；AI 风险域禁动
 * ========================================================================== */
section('S2. 改名 read → preview（step2 · 文档模式域）');
{
  // v3.5.3 重基线（Tauri 迁移）：默认真源从 `let settings = {…}` 抽成 SETTINGS_DEFAULTS 常量
  //   —— Tauri 侧 settings_get 裸读文件不合并默认值，需在 init 用同一真源再补一次。
  //   判据加强：不只查默认值里有 mode:'preview'，还要求 settings 确实由这个真源派生（否则常量成死代码）。
  ok(/const SETTINGS_DEFAULTS = \{[^}]*\bmode: 'preview'/.test(R)
    && /let settings = Object\.assign\(\{\}, SETTINGS_DEFAULTS\);/.test(R)
    && /settings = Object\.assign\(\{\}, SETTINGS_DEFAULTS, \(await window\.api\.getSettings\(\)\) \|\| \{\}\);/.test(R),
    'S2-0 settings 默认 mode = \'preview\'（真源 SETTINGS_DEFAULTS；初始值与 init 加载都从它派生）');
  ok(/let mode = 'preview';/.test(R), 'S2-1 初始 mode = \'preview\'');
  // v3.1 走查批次九重基线：加 currentRel 守卫（空库/未开文档不再算阅读态，顶栏「＋库」必须可达）
  // V3.6 R3 重基线（2026-10-23）：函数体追加 && previewCleanAutoOn()（满幅自动挂载开关收口），守卫语义不变。
  ok(/function readerClean\(\) \{ return !isWritable\(\) && !!currentRel && previewCleanAutoOn\(\); \}/.test(R),
    'S2-2 ★ readerClean() 判 !isWritable() 且真的在阅读（currentRel 守卫 + V3.6 R3 开关收口）');
  ok(/mode = normalizeMode\(settings\.mode\)/.test(R),
    'S2-3 启动归一 mode = normalizeMode(settings.mode)（step3 收敛进归一骨架；旧值 read 落入 preview）');
  ok(/<div id="mode-seg" class="mode-seg" data-mode="preview"/.test(H),
    'S2-4 index.html #mode-seg 初始 data-mode="preview"');
  // 文档模式域不得残留裸 'read'（codeOnly 后逐形态核零）
  ok(docReadLeft(R) === 0, 'S2-5 ★ 文档模式域零裸 \'read\'（mode 判据/赋值/入口全部改名）',
    'left=' + docReadLeft(R));
}

/* ==========================================================================
 * §S3. 谓词拆分 isWritable() / isRichEdit()（step3）—— 全仓禁裸判据
 * ========================================================================== */
section('S3. 谓词拆分 isWritable() / isRichEdit()（step3 · 零行为变化）');
{
  ok(/function isWritable\s*\(/.test(RNC), 'S3-0 ★ 存在 isWritable() 函数');
  ok(/function isRichEdit\s*\(/.test(RNC), 'S3-1 ★ 存在 isRichEdit() 函数');
  ok(cnt(RNC, 'function isWritable(') === 1 && cnt(RNC, 'function isRichEdit(') === 1,
    'S3-2 两谓词定义唯一（单一真源）');
  // ★ v3.3 REQ #2 重基线：isWritable 体内第一行收了「binary 只读闸」（图片 / Office / PDF 任何档位都不可写），
  //   一行式实现变多行 —— 真源判据 `return m !== 'preview';` 仍在且唯一，binary 闸在其前。
  const iswBody33 = R.indexOf('function isWys()') > 0
    ? R.slice(R.indexOf('function isWritable(m = mode) {'), R.indexOf('function isWys()')) : '';
  ok(/function isWritable\(m = mode\) \{/.test(R)
    && iswBody33.indexOf("if (isBinaryRel(currentRel)) return false;") >= 0
    && iswBody33.indexOf("return m !== 'preview';") >= 0,
    "S3-3 isWritable(m = mode) = 入参/全局同一真源（m !== 'preview'；v3.3 REQ #2 起 binary 只读闸收在体内第一行）");
  // ★ v3.1 重基线（REQ #7 WYSIWYG）：isRichEdit() 的判据从 'edit' 迁到 'markdown'
  //   （edit 档 = WYSIWYG 预览即编辑，CM 系增强只在 markdown 源码档）——断言随实现搬家。
  ok(/function isRichEdit\(\) \{ return mode === 'markdown'; \}/.test(R),
    'S3-4 isRichEdit() = mode === \'markdown\'（v3.1：CM 系增强只在源码档）');
  // ★ 全仓零裸判据：codeOnly 后全局 mode 比较只剩具名谓词体内各 1 处
  //   （v3.1：'edit' 判据搬进 isWys()（WYSIWYG 档谓词），仍是恰 1 处）
  ok(cnt(RNC, "mode === 'edit'") === 1 && cnt(RNC, "mode !== 'edit'") === 0,
    'S3-5 ★ 裸 mode-edit 判据仅剩 isWys() 内 1 处（v3.1 起由 isWys 持有）',
    'eqEdit=' + cnt(RNC, "mode === 'edit'") + ' neEdit=' + cnt(RNC, "mode !== 'edit'"));
  ok(cnt(RNC, "m !== 'preview'") === 1 && cnt(RNC, "mode !== 'preview'") === 0,
    'S3-6 ★ 裸 preview 判据仅剩 isWritable() 体内 1 处（全局 mode !== 比较已清零）',
    'm-1=' + cnt(RNC, "m !== 'preview'") + ' mode-0=' + cnt(RNC, "mode !== 'preview'"));
  ok(cnt(RNC, "mode === 'preview'") === 0 && /function isPreview\(m = mode\) \{ return m === 'preview'; \}/.test(R),
    'S3-6b ★ 裸 mode === preview 全局清零，唯一持有方 = isPreview 谓词（V3.6 批3 整改收口；'
    + '不用 !isWritable() 顶替 —— 二进制文档 isWritable 恒 false，不等价）',
    'eq=' + cnt(RNC, "mode === 'preview'"));
  ok(cnt(RNC, 'isWritable()') >= 20 && cnt(RNC, 'isRichEdit()') >= 12,
    'S3-7 ★ 调用面铺开（禁单点摆设）',
    'isWritable()=' + cnt(RNC, 'isWritable()') + ' isRichEdit()=' + cnt(RNC, 'isRichEdit()'));
  ok(/if \(isWritable\(m\) && !currentRel\) \{/.test(reqModeBody(R))
    && cnt(reqModeBody(R), 'isWritable(m)') === 1,
    'S3-8 ★ 入参侧也走真源：requestMode 用 isWritable(m)（加第四档不漏改）',
    'cnt=' + cnt(reqModeBody(R), 'isWritable(m)') + ' sliceLen=' + reqModeBody(R).length);
}

/* ==========================================================================
 * §S4. 新增 markdown 档（step4）—— 三段 / 三值 / Ctrl+E 循环
 * ========================================================================== */
section('S4. 新增 markdown 档（step4 · 三段 / 三值 / 循环）');
{
  ok(/function normalizeMode[\s\S]{0,400}?'markdown'/.test(RNC) && /v === 'markdown'/.test(RNC),
    'S4-0 ★ normalizeMode 白名单含 markdown（三值 edit/preview/markdown）');
  ok(/id="btn-mode-edit"/.test(H) && /id="btn-mode-preview"/.test(H) && /id="btn-mode-markdown"/.test(H),
    'S4-1 ★ #mode-seg 三段 button（edit / preview / markdown）');
  ok(!/id="btn-mode-read"/.test(H), 'S4-2 旧 #btn-mode-read 已退役（无残留 id）');
  {
    const s0 = H.indexOf('id="mode-seg"');
    const seg = H.slice(s0, H.indexOf('</div>', s0));
    const iE = seg.indexOf('id="btn-mode-edit"'), iP = seg.indexOf('id="btn-mode-preview"'), iM = seg.indexOf('id="btn-mode-markdown"');
    ok(iE >= 0 && iP > iE && iM > iP, 'S4-3 ★ 段序 = [编辑, 预览, Markdown]', 'e=' + iE + ' p=' + iP + ' m=' + iM);
  }
  ok(/\.mode-seg \.mode-thumb \{[\s\S]{0,240}?width:\s*calc\(100% \/ 3 - 2px\)/.test(S),
    'S4-4 ★ .mode-thumb 宽 = calc(100% / 3 - 2px)（三等分，非 2 位硬编码）');
  ok(/\.mode-seg\[data-mode='edit'\]\s*\.mode-thumb\s*\{[^}]*translateX\(0\)/.test(S)
    && /\.mode-seg\[data-mode='preview'\]\s*\.mode-thumb\s*\{[^}]*translateX\(calc\(100% \+ 2px\)\)/.test(S)
    && /\.mode-seg\[data-mode='markdown'\]\s*\.mode-thumb\s*\{[^}]*translateX\(calc\(200% \+ 4px\)\)/.test(S),
    'S4-5 ★ .mode-thumb 三位（0=edit / 1=preview / 2=markdown）');
  ok(!/\.mode-seg \.mode-thumb \{[\s\S]{0,240}?calc\(50% - 2px\)/.test(S),
    'S4-6 无 2 位硬编码残留（50% - 2px 已退役）');
  ok(/MODE_CYCLE\s*=\s*\{[^}]*preview:\s*'edit'[^}]*edit:\s*'markdown'[^}]*markdown:\s*'preview'/.test(RNC.replace(/\s+/g, ' ')),
    'S4-7 ★ MODE_CYCLE 三档表保留（V3.6 R4 起 Ctrl+E 改「读↔写」二值往返；唯一消费方 = 命令面板「视图循环」项）');
  ok(/id: 'mode-cycle'/.test(R) && /requestMode\(MODE_CYCLE\[mode\]/.test(R),
    'S4-7b ★ MODE_CYCLE 有真实消费方：命令面板 mode-cycle 项 run 走 requestMode(MODE_CYCLE[mode])（V3.6 批3 整改，表不再是死代码）');
  ok(/分栏预览/.test(R) || /分栏预览/.test(H), 'S4-8 #preview-pane/#btn-preview 文案改「分栏预览」');
  ok(/btnPreview\.classList\.toggle\('hidden', !isRichEdit\(\)\)/.test(R),
    'S4-9 ★ markdown 档隐藏 #btn-preview（判据 isRichEdit）');
  ok(/id: 'mode-preview'/.test(R) && !/id: 'mode-read'/.test(RNC),
    'S4-10 CMD_ITEMS 模式项改名 mode-read → mode-preview');
  // —— 裁定 ⑤/⑥：markdown 档仍保「写入能力」（只剥编辑增强）——
  ok(/if \(it\.needEdit && !isWritable\(\)\) continue;/.test(R),
    'S4-11 ★ 气泡环 needEdit 项随 isWritable()（编辑 / Markdown 都在，仅预览隐藏）');
  ok(/const base = isWritable\(\) \? CMD_ITEMS : CMD_ITEMS\.filter\(\(it\) => !it\.needEdit\);/.test(R),
    'S4-12 ★ 命令面板 插入分组 随 isWritable()（markdown 仍列出插入 = 写入能力不清零）');
  ok(/el\('zen-save'\)\.classList\.toggle\('hidden', !isWritable\(\)\)/.test(R),
    'S4-13 ★ #zen-save 随 isWritable()（Markdown 档显示，裁定 ⑤）');
  ok(/markdown 剥离的是\*\*编辑增强\*\*/.test(R) && /不是\*\*写入能力\*\*/.test(R),
    'S4-14 ★ 注释写明「markdown 剥离的是编辑增强，不是写入能力」（裁定 ⑥，防后人误改回 isRichEdit）');
}

/* ==========================================================================
 * §G. 同名异义守卫 —— 文档 mode 用 preview，AI 风险域仍用 read（正向双钉）
 * ========================================================================== */
section('G. 同名异义守卫（文档 mode=preview × AI 风险域=read 共存）');{
  ok(/const AI_TOOL_RISK_LEVELS = \['read', 'write', 'network', 'danger'\];/.test(R),
    'G-0 ★ AI_TOOL_RISK_LEVELS 仍含 \'read\'（禁动）');
  ok(/if \(lv === 'read'\)/.test(R), 'G-1 AI 风险判定 if (lv === \'read\') 保留');
  ok(/if \(se === 'read'\) return '只读';/.test(R), 'G-2 AI 副作用标签 if (se === \'read\') 保留');
  ok(docReadLeft(R) === 0 && /const AI_TOOL_RISK_LEVELS = \['read'/.test(R),
    'G-3 ★ 正向双钉：文档域无 read 且 AI 域仍有 read（同名异义未误伤）');
}

/* ==========================================================================
 * §Z. 有牙自证
 * ========================================================================== */
section('Z. 有牙自证（原样 PASS / 变异 FAIL）');
{
  const rmReq = (src) => repAll(src, 'async function requestMode(m) {\n  m = normalizeMode(m);', 'async function requestMode(m) {');
  const rmSet = (src) => repAll(src, 'async function setMode(m) {\n  m = normalizeMode(m);', 'async function setMode(m) {');
  hasTeeth('S1-2 requestMode 入口归一',
    (src) => /async function requestMode\s*\(m\)\s*\{\s*\n\s*m = normalizeMode\(m\);/.test(src),
    R, rmReq(R));
  hasTeeth('S1-3 setMode 入口归一',
    (src) => /async function setMode\s*\(m\)\s*\{\s*\n\s*m = normalizeMode\(m\);/.test(src),
    R, rmSet(R));
  // S1-5：兜底一旦从 preview 改走 → 旧值 'read' 归一即失效（B 类 fixture 全变死数据）
  {
    const nmOf = (src) => {
      const mm = src.match(/function normalizeMode\(v\) \{([\s\S]*?)\n\}/);
      return mm ? new Function('v', mm[1]) : null;
    };
    hasTeeth('S1-5 归一兜底 = preview（旧值兼容）',
      (src) => { const f = nmOf(src); return !!f && f('read') === 'preview' && f('junk') === 'preview'; },
      R, repAll(R, "? v : 'preview';", "? v : 'edit';"));
  }

  // step2：改名后文档域零裸 read
  // V3.6 R3 重基线（2026-10-23）：readerClean 函数体追加 && previewCleanAutoOn()（满幅自动挂载开关）——
  //   本牙钉的 currentRel 守卫语义不变，锚同步到新函数体。
  hasTeeth('S2-2 readerClean 派生自谓词（含 currentRel 守卫）',
    (src) => /function readerClean\(\) \{ return !isWritable\(\) && !!currentRel && previewCleanAutoOn\(\); \}/.test(src),
    R, repAll(R, "function readerClean() { return !isWritable() && !!currentRel && previewCleanAutoOn(); }", "function readerClean() { return true; }"));
  hasTeeth('S2-5 文档域零裸 read',
    (src) => docReadLeft(src) === 0,
    R, repAll(R, "mode: 'preview'", "mode: 'read'"));
  // §G 反向：AI 风险域一旦丢 read，双钉必 FAIL
  hasTeeth('G-3 同名异义双钉有牙',
    (src) => docReadLeft(src) === 0 && /const AI_TOOL_RISK_LEVELS = \['read'/.test(src),
    R, repAll(R, "const AI_TOOL_RISK_LEVELS = ['read', 'write', 'network', 'danger']", "const AI_TOOL_RISK_LEVELS = ['ro', 'write', 'network', 'danger']"));
  // step3：谓词体一旦被改坏 / 裸判据回潮 → 必 FAIL（v3.3 REQ #2 起变异面对准体内真源行）
  hasTeeth('S3-3 isWritable 判 preview',
    (src) => {
      const i0 = src.indexOf('function isWritable(m = mode) {');
      const i1 = src.indexOf('function isWys()');
      const body = (i0 >= 0 && i1 > i0) ? src.slice(i0, i1) : '';
      return body.indexOf("if (isBinaryRel(currentRel)) return false;") >= 0
        && body.indexOf("return m !== 'preview';") >= 0;
    },
    R, repAll(R, '  if (isBinaryRel(currentRel)) return false;\n  return m !== \'preview\';', '  return mode === \'edit\';'));
  hasTeeth('S3-5 全仓零裸 mode-edit 判据',
    (src) => cnt(codeOnly(src), "mode === 'edit'") === 1,
    R, repAll(R, "function isWys() { return mode === 'edit'; }", "function isWys() { return mode === 'edit' || mode === 'edit'; }"));
  // S3-8：谓词与断言同一 reqModeBody 切片（收窄后仍须翻红：守门改为裸判据即失去 isWritable(m)）
  hasTeeth('S3-8 入参侧走真源 isWritable(m)',
    (src) => cnt(reqModeBody(src), 'isWritable(m)') === 1,
    R, repAll(R, "if (isWritable(m) && !currentRel) {", "if (m !== 'preview' && !currentRel) {"));

  // step4：三段 / 三值 / 循环
  hasTeeth('S4-0 归一白名单含 markdown',
    (src) => /function normalizeMode[\s\S]{0,400}?'markdown'/.test(codeOnly(src)) && /v === 'markdown'/.test(codeOnly(src)),
    R, repAll(R, "v === 'markdown'", "v === 'md'"));
  hasTeeth('S4-5 thumb 三位',
    (src) => /\.mode-seg\[data-mode='markdown'\]\s*\.mode-thumb\s*\{[^}]*translateX\(calc\(200% \+ 4px\)\)/.test(src),
    S, repAll(S, "translateX(calc(200% + 4px))", "translateX(calc(100% + 2px))"));
  hasTeeth('S4-7 Ctrl+E 三档循环',
    (src) => /MODE_CYCLE\s*=\s*\{[^}]*preview:\s*'edit'[^}]*edit:\s*'markdown'[^}]*markdown:\s*'preview'/.test(codeOnly(src).replace(/\s+/g, ' ')),
    R, repAll(R, "markdown: 'preview'", "markdown: 'edit'"));
  // 裁定 ⑥：语义注释钉（防后人把「写入能力」误判成编辑增强 → 改回 isRichEdit）
  hasTeeth('S4-14 markdown 剥离语义注释钉',
    (src) => /markdown 剥离的是\*\*编辑增强\*\*/.test(src) && /不是\*\*写入能力\*\*/.test(src),
    R, repAll(R, 'markdown 剥离的是**编辑增强**', 'markdown 只剥编辑'));
}

console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
