'use strict';
/* ============================================================================
 * qa-cite.js —— P1-2 Phase2：问整库 · 带引用（本地检索 → 你的模型 → 引用可点回原文）
 *
 * 定位（为什么不直接把整库丢给模型）：
 *   · 库可能有几千条摘录，全量上传既贵又超出上下文，且隐私面最大；
 *   · 本模块先在**本机**用词重叠 + IDF 权重挑出最相关的 N 条（默认 6），
 *     只有这几条会随问题一起发给你自己配置的模型（OpenAI 兼容 / Ollama 等）；
 *   · 回答里的 [n] 必须能点回**你自己的那条摘录 / 那篇文档**，这是与云端摘要的根本区别。
 *
 * 纪律：
 *   · 纯函数、零依赖、零 IO、零网络 —— 排序确定性（分数降序 + 原序稳定），可被门禁真跑；
 *   · 零新增 Electron 通道（只被 renderer 就地调用）、零新增 Rust command；
 *   · 模块本身不发任何请求：网络只发生在调用方（渲染层 aiChat / 用户自己的 CLI）。
 *
 * 用法：
 *   Node：const qa = require('./qa-cite.js')
 *   浏览器：<script src="qa-cite.js"> → window.GleanQaCite
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.GleanQaCite = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {

  // ---------- 分词：CJK 二元组 + 拉丁/数字词 ----------
  // 与 relatedExcerpts / relTokenize 同口径（同一门语言同一把尺子，避免两套切词导致相关度不可比）
  function tokenize(text) {
    var s = String(text == null ? '' : text);
    var out = [];
    var cjk = s.match(/[\u4e00-\u9fff]{2,}/g) || [];
    for (var i = 0; i < cjk.length; i++) {
      for (var j = 0; j < cjk[i].length - 1; j++) out.push(cjk[i].slice(j, j + 2));
    }
    var latin = s.toLowerCase().match(/[a-z0-9]{2,}/g) || [];
    for (var k = 0; k < latin.length; k++) out.push(latin[k]);
    return out;
  }

  function toSet(tokens) {
    var set = {};
    for (var i = 0; i < tokens.length; i++) set[tokens[i]] = 1;
    return set;
  }

  // 文档频率（跨全部候选资料）：IDF 让「明月」这类实词压过「什么」「如何」这类高频虚词
  function buildDf(tokenSets) {
    var df = {};
    for (var i = 0; i < tokenSets.length; i++) {
      for (var t in tokenSets[i]) df[t] = (df[t] || 0) + 1;
    }
    return df;
  }

  function idfOf(t, df, n) {
    var d = df[t] || 0;
    return Math.log((n + 1) / (d + 1)) + 1;
  }

  // 查询词按 IDF 取前 K 个作为「真正的关键词」：
  //   口语问句里「什么 / 如何 / 代表」这类词会被 IDF 自动压下去，
  //   分母只算前 K 个（默认 4）——否则长问句的虚词会稀释分数，把相关条目一并滤掉。
  var KEY_TOKENS = 4;

  function keyTerms(querySet, df, n, k) {
    var arr = [];
    for (var t in querySet) {
      if (!df[t]) continue; // 库里压根没出现过的词（多为切词噪声）不参与：既拿不到分，也不该稀释分母
      arr.push([t, idfOf(t, df, n)]);
    }
    arr.sort(function (a, b) { return b[1] - a[1] || (a[0] < b[0] ? -1 : 1); }); // 确定性排序
    return arr.slice(0, k > 0 ? k : KEY_TOKENS);
  }

  // 分数 = 前 K 个关键词里命中的 IDF 之和 / 前 K 个关键词 IDF 之和 → 落在 [0,1]
  function scoreAgainst(keys, docSet) {
    var total = 0, hit = 0, matched = [];
    for (var i = 0; i < keys.length; i++) {
      total += keys[i][1];
      if (docSet[keys[i][0]]) { hit += keys[i][1]; matched.push(keys[i][0]); }
    }
    if (!total || !hit) return { score: 0, matched: [] };
    return { score: hit / total, matched: matched };
  }

  // 片段：以第一个命中词为中心截一段（命中词找不到就取开头），供浮层展示与提示词引用
  function snippetOf(text, matched, len) {
    var raw = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    var cap = len && len > 0 ? len : 110;
    if (raw.length <= cap) return raw;
    var at = -1;
    for (var i = 0; i < matched.length; i++) {
      var p = raw.indexOf(matched[i]);
      if (p >= 0 && (at < 0 || p < at)) at = p;
    }
    if (at < 0) return raw.slice(0, cap - 1) + '…';
    var start = Math.max(0, at - Math.floor(cap / 3));
    var end = Math.min(raw.length, start + cap);
    if (end - start < cap) start = Math.max(0, end - cap);
    return (start > 0 ? '…' : '') + raw.slice(start, end) + (end < raw.length ? '…' : '');
  }

  function normSources(sources) {
    var list = Array.isArray(sources) ? sources : [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (!s) continue;
      var text = String(s.text == null ? '' : s.text).trim();
      if (!text) continue; // 空内容不参与排序：避免占坑
      out.push({
        id: out.length + 1,
        rel: String(s.rel || ''),
        title: String(s.title || s.rel || '未命名').replace(/\.(md|markdown|txt)$/i, ''),
        text: text,
      });
    }
    return out;
  }

  /**
   * 本地检索：给一个问题，从候选资料里挑最相关的 topN 条（带引用编号）。
   * opts: { topN=6, minScore=0.25, perDoc=2, snippetLen=110 }
   * 返回 [{ n, rel, title, text, score, snippet, matched }]，n 即回答里 [n] 的编号。
   */
  function rankSources(question, sources, opts) {
    opts = opts || {};
    var topN = opts.topN > 0 ? opts.topN : 6;
    var minScore = opts.minScore != null ? opts.minScore : 0.25;
    var perDoc = opts.perDoc > 0 ? opts.perDoc : 2;
    var snipLen = opts.snippetLen > 0 ? opts.snippetLen : 110;

    var qSet = toSet(tokenize(question));
    if (!Object.keys(qSet).length) return [];
    var pool = normSources(sources);
    if (!pool.length) return [];

    var sets = [];
    for (var i = 0; i < pool.length; i++) sets.push(toSet(tokenize(pool[i].text)));
    var df = buildDf(sets);
    var n = pool.length;
    var keys = keyTerms(qSet, df, n, KEY_TOKENS);

    var scored = [];
    for (var k = 0; k < pool.length; k++) {
      var r = scoreAgainst(keys, sets[k]);
      if (!r.score || r.score < minScore) continue;
      scored.push({ idx: k, score: r.score, matched: r.matched });
    }
    // 确定性：分数降序，同分按原始顺序（不依赖 Array.sort 的稳定性）
    scored.sort(function (a, b) { return b.score - a.score || a.idx - b.idx; });

    var perDocCount = {};
    var out = [];
    for (var m = 0; m < scored.length && out.length < topN; m++) {
      var row = scored[m];
      var src = pool[row.idx];
      var docKey = src.rel || ('#' + src.id);
      if ((perDocCount[docKey] || 0) >= perDoc) continue; // 同一篇最多 2 条，防止单篇霸榜
      perDocCount[docKey] = (perDocCount[docKey] || 0) + 1;
      out.push({
        n: out.length + 1,
        rel: src.rel,
        title: src.title,
        text: src.text,
        score: Math.round(row.score * 1000) / 1000,
        snippet: snippetOf(src.text, row.matched, snipLen),
        matched: row.matched.slice(0, 6),
      });
    }
    return out;
  }

  /**
   * 组提示词：把命中的资料编号塞进去，并**强约束**只能依据资料回答、必须标引用。
   * 返回 [{role:'system'},{role:'user'}]，可直接喂给既有 aiChat。
   */
  function buildMessages(question, hits, opts) {
    opts = opts || {};
    var maxChars = opts.maxChars > 0 ? opts.maxChars : 600;
    var list = Array.isArray(hits) ? hits : [];
    var system = '你是「拾穗 Glean」的库内引用问答助手。规则（必须遵守）：\n'
      + '1) 只能依据下面编号的【资料】回答，不得使用资料之外的知识，也不要推测或编造；\n'
      + '2) 每条结论句末用方括号标注依据编号，例如 [1] 或 [1][3]；\n'
      + '3) 资料不足以回答时，直接说「你的库里没有能回答这个问题的内容」，并说明还缺什么；\n'
      + '4) 用简洁中文回答，必要处分点，总长不超过 400 字；\n'
      + '5) 不要整段复述资料原文。';
    var lines = [];
    lines.push('问题：' + String(question == null ? '' : question).trim());
    lines.push('');
    lines.push('【资料】');
    if (!list.length) lines.push('（无：本次没有在库里检索到相关摘录）');
    for (var i = 0; i < list.length; i++) {
      var h = list[i] || {};
      var body = String(h.text == null ? '' : h.text).replace(/\s+/g, ' ').trim();
      if (body.length > maxChars) body = body.slice(0, maxChars - 1) + '…';
      lines.push('[' + (i + 1) + '] 《' + String(h.title || '未命名') + '》' + (h.rel ? '（' + h.rel + '）' : ''));
      lines.push(body);
      lines.push('');
    }
    lines.push('请依据上述资料回答，并在句末标注 [编号]。');
    return [
      { role: 'system', content: system },
      { role: 'user', content: lines.join('\n') },
    ];
  }

  // 回答里的 [n]：只认 1..max 的编号，去重、按首次出现排序；越界/重复一律丢弃（防幻觉引用）
  function parseCitations(answer, max) {
    var cap = max > 0 ? max : 0;
    var text = String(answer == null ? '' : answer);
    var re = /\[(\d{1,2})\]/g;
    var seen = {}, out = [], m;
    while ((m = re.exec(text)) !== null) {
      var n = parseInt(m[1], 10);
      if (!(n >= 1 && n <= cap)) continue;
      if (seen[n]) continue;
      seen[n] = 1;
      out.push(n);
    }
    return out;
  }

  // 把带 [n] 的回答切成段：{type:'text'} / {type:'cite', n} —— 渲染层据此建 DOM（不拼 innerHTML，免 XSS）
  function splitCitations(answer, max) {
    var cap = max > 0 ? max : 0;
    var text = String(answer == null ? '' : answer);
    var re = /\[(\d{1,2})\]/g;
    var out = [], last = 0, m;
    while ((m = re.exec(text)) !== null) {
      var n = parseInt(m[1], 10);
      if (!(n >= 1 && n <= cap)) continue;
      if (m.index > last) out.push({ type: 'text', value: text.slice(last, m.index) });
      out.push({ type: 'cite', n: n });
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
    return out;
  }

  // 另存为笔记：问答沉淀进用户自己的库（Markdown，带引用来源清单，可直接被搜索命中）
  function formatAnswerNote(question, answer, hits, dayStr) {
    var list = Array.isArray(hits) ? hits : [];
    var q = String(question == null ? '' : question).trim();
    var head = '# 问整库：' + q + '\n\n> ' + String(dayStr || '') + ' · 依据 ' + list.length + ' 条摘录 · AI 生成，引用见文末\n\n';
    var body = String(answer == null ? '' : answer).trim() + '\n\n## 引用来源\n\n';
    var rows = [];
    for (var i = 0; i < list.length; i++) {
      var h = list[i] || {};
      rows.push('[' + (i + 1) + '] 《' + String(h.title || '未命名') + '》' + (h.rel ? ' — `' + h.rel + '`' : ''));
    }
    return head + body + (rows.length ? rows.join('\n') + '\n' : '（本次无引用）\n');
  }

  return {
    tokenize: tokenize,
    rankSources: rankSources,
    buildMessages: buildMessages,
    parseCitations: parseCitations,
    splitCitations: splitCitations,
    formatAnswerNote: formatAnswerNote,
    snippetOf: snippetOf,
  };
});
