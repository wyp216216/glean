'use strict';
/* ============================================================================
 * feihua.js —— P2-3 游戏化：飞花令 · 摘抄接龙（纯本地，用你自己的摘抄库当题库）
 *
 * 定位（与西窗烛「飞花令」的根本区别）：
 *   · 西窗烛等的飞花令用**平台固定词库**；拾穗的飞花令题库 = **你自己摘过的句子**；
 *   · 抽一句含「令字」的摘抄，遮住后半句让你回忆 —— 「让存进去的摘抄被反复看见、被用起来」；
 *   · 每一句都能点回你库里的那篇原文（与「问整库·带引用」同一哲学：引用可回溯）。
 *
 * 纪律：
 *   · 纯函数、零依赖、零 IO、零网络 —— 同输入同输出（洗牌用种子 PRNG），可被门禁真跑；
 *   · 零新增 Electron 通道、零新增 Rust command（渲染层复用 listExcerpts / readFile）；
 *   · 不改写用户 .md 原文，只读。
 *
 * 用法：
 *   Node：const fh = require('./feihua.js')
 *   浏览器：<script src="feihua.js"> → window.GleanFeihua
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.GleanFeihua = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {

  // 预设令字（飞花令高频字，全部来自古典诗词常见意象）
  var PRESET_CHARS = ['花', '月', '风', '雪', '春', '秋', '水', '山', '夜', '酒'];

  // ---------- 答案归一：去空白 + 去中英文标点 + 转小写，只留「字」本身 ----------
  function normalizeAnswer(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .replace(/\s+/g, '')
      .replace(/[\u3000-\u303f\uff00-\uffef\u2000-\u206f.,;:!?"'`(){}[\]<>~@#$%^&*+=|\\/]/g, '');
  }

  // 判断单个令字合法：必须是且仅是一个 CJK 汉字
  function isValidChar(ch) {
    return /^[\u4e00-\u9fff]$/.test(String(ch == null ? '' : ch));
  }

  // ---------- 句子切分：把一篇文档切成候选「句」（行 + 句读双层切分） ----------
  // 规则：
  //   · 先按行切，去掉 Markdown 语法噪声（标题号/引用符/列表符/图片链接/围栏代码/表格式）；
  //   · 再按中文句读（，。！？；…、）与西文句读切短，得到更接近「诗句粒度」的候选；
  //   · 长度 2–32 字且至少含一个汉字才算句（防碎片/防整段 HTML）；剔除 URL / 代码 / frontmatter 键行。
  function splitVerses(text) {
    var src = String(text == null ? '' : text);
    var out = [];
    var seen = {};
    var lines = src.split(/\r?\n/);
    var inFence = false;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      if (/^(```|~~~)/.test(line)) { inFence = !inFence; continue; }  // 围栏开关：围栏内整段剔除
      if (inFence) continue;
      if (/^(---|===|\|)/.test(line)) continue;                       // 分隔线/表格
      if (/^(title|date|tags|source|kind|layout|draft)\s*:/i.test(line)) continue; // frontmatter 键
      // 行内图片/[链接](url) 先剥离（保留链接文字），剥离后仍裸奔 URL 的行才是噪声 → 整行剔除
      var preClean = line
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
      if (/https?:\/\//i.test(preClean)) continue;
      if (/^!\[|^<\w|^\{\{/.test(line)) continue;                    // 图片/HTML/模板
      var cleaned = preClean
        .replace(/^#{1,6}\s+/, '')      // 标题号
        .replace(/^>\s?/, '')           // 引用符
        .replace(/^[-*+]\s+\[[ xX]\]\s*/, '') // 任务列表
        .replace(/^[-*+]\s+/, '')       // 无序列表
        .replace(/^\d+[.)]\s+/, '')     // 有序列表
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // 行内图片
        .replace(/\*\*|__|~~|`/g, '')   // 强调/代码记号
        .trim();
      if (!cleaned) continue;
      var parts = cleaned.split(/[，。！？；…、,!?;:：]+/);
      for (var j = 0; j < parts.length; j++) {
        var v = parts[j].trim();
        if (v.length < 2 || v.length > 32) continue;
        if (!/[\u4e00-\u9fff]/.test(v)) continue;                    // 至少含一个汉字
        if (seen[v]) continue;
        seen[v] = 1;
        out.push(v);
      }
    }
    return out;
  }

  // ---------- 收集题库：所有文档中含「令字」的句子（确定性：按文档原序） ----------
  // docs = [{rel, title, text}]；返回 {verses:[{line,rel,title}], docsHit}
  function collectVerses(docs, ch, opts) {
    var o = opts || {};
    var topN = o.topN || 200;
    if (!isValidChar(ch)) return { error: '令字必须是单个汉字', verses: [], docsHit: 0 };
    var verses = [];
    var docsHit = 0;
    var list = Array.isArray(docs) ? docs : [];
    for (var i = 0; i < list.length && verses.length < topN; i++) {
      var d = list[i];
      if (!d) continue;
      var text = String(d.text == null ? '' : d.text);
      if (!text) continue;
      var hits = [];
      var cand = splitVerses(text);
      for (var k = 0; k < cand.length; k++) {
        if (cand[k].indexOf(ch) >= 0) hits.push(cand[k]);
        if (verses.length + hits.length >= topN) break;
      }
      if (hits.length) {
        docsHit++;
        for (var m = 0; m < hits.length; m++) {
          verses.push({ line: hits[m], rel: String(d.rel || ''), title: String(d.title || d.rel || '') });
        }
      }
    }
    return { verses: verses, docsHit: docsHit };
  }

  // ---------- 种子洗牌（mulberry32 + Fisher-Yates）：同 seed 同序列，确定性可测 ----------
  function shuffleSeeded(list, seed) {
    var arr = (Array.isArray(list) ? list : []).slice();
    var s = 0;
    var seedStr = String(seed == null ? 'glean' : seed);
    for (var i = 0; i < seedStr.length; i++) { s = (s * 31 + seedStr.charCodeAt(i)) >>> 0; }
    if (!s) s = 0x9e3779b9;
    function rnd() {
      s |= 0; s = (s + 0x6D2B79F5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    for (var j = arr.length - 1; j > 0; j--) {
      var r = Math.floor(rnd() * (j + 1));
      var tmp = arr[j]; arr[j] = arr[r]; arr[r] = tmp;
    }
    return arr;
  }

  // ---------- 遮句：显示前半句、遮住后半句（回忆式）；太短不遮 ----------
  // 返回 {shown, hidden, full}；len < 4 时整句显示 hidden=''（只展示不回忆）
  function occludeVerse(line) {
    var v = String(line == null ? '' : line);
    if (v.length < 4) return { shown: v, hidden: '', full: v };
    var cut = Math.ceil(v.length / 2);
    return { shown: v.slice(0, cut), hidden: v.slice(cut), full: v };
  }

  // ---------- 判卷：归一后相等，或期望句完整出现在作答里（多写了上下文也算对） ----------
  function judgeAnswer(input, expected) {
    var a = normalizeAnswer(input);
    var e = normalizeAnswer(expected);
    if (!e) return false;
    if (a === e) return true;
    return e.length >= 2 && a.indexOf(e) >= 0;
  }

  return {
    PRESET_CHARS: PRESET_CHARS,
    normalizeAnswer: normalizeAnswer,
    isValidChar: isValidChar,
    splitVerses: splitVerses,
    collectVerses: collectVerses,
    shuffleSeeded: shuffleSeeded,
    occludeVerse: occludeVerse,
    judgeAnswer: judgeAnswer,
  };
});
