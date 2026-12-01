'use strict';
/* ==================================================================
   v2.18 M6（V18-05）：云端目录的「内置基线」（cloud/builtin.js）

   三层解析的最低层（细化方案 §2）：**随包 + 只读 + 永不删**，是离线兜底。
   它是唯一「不经过云端校验」的一层 —— 理由：它随包出厂，是本应用自己写下的声明，
   不是来源不可信的数据。云端层与库内层**必须**过 cloud/manifest.js 的全套校验。

   形态：已经是「归一后的条目」（与 manifest.validateEntry 的 entry 同构），
   因此 UI 渲染只需一条分支，无需为内置层另写一套映射。

   约束：纯数据（无函数、无 IO）；字段集必须落在 cloud/manifest.js 的 FIELDS 白名单内；
   不得出现 grant / trusted / approved 类键（R3 同样适用于内置层 —— 保持口径一致）。
   ================================================================== */

function entry(kind, o) {
  return {
    kind: kind,
    id: o.id,
    version: o.version || '1.0.0',
    displayName: o.displayName || o.id,
    summary: o.summary || '',
    minAppVersion: '',
    checksum: '',
    origin: 'builtin',
    sideEffect: o.sideEffect || '',
    handlerRef: o.handlerRef || '',
    transport: o.transport || '',
    tags: o.tags || [],
    examples: o.examples || [],
    extra: o.extra || {},
    dropped: [],
    invalid: '',
  };
}

const BUILTIN_CATALOG = {
  expert: [
    entry('expert', {
      id: 'builtin-note-organizer',
      displayName: '摘抄整理员',
      summary: '把零散摘抄归并成结构化笔记，保留原文出处。',
      tags: ['整理', '摘抄'],
      extra: {
        category: '写作',
        systemPromptRef: 'builtin:note-organizer',
        skillRefs: ['search-notes', 'read-note'],
        quickPrompts: ['把这些摘抄按主题归并', '给我一份本周摘抄提纲'],
      },
    }),
  ],
  skill: [
    entry('skill', {
      id: 'search-notes',
      displayName: '库内全文检索',
      summary: '按关键词在文档库内做全文检索。',
      sideEffect: 'read',
      handlerRef: 'glean.search_notes',
      examples: ['搜一下「发行认证」相关的内容'],
      extra: { permissions: [], hasSchema: true },
    }),
    entry('skill', {
      id: 'read-note',
      displayName: '读取笔记正文',
      summary: '读取指定文档的正文内容。',
      sideEffect: 'read',
      handlerRef: 'glean.read_note',
      examples: ['把「周报-10月.md」的内容读出来'],
      extra: { permissions: [], hasSchema: true },
    }),
    entry('skill', {
      id: 'hot-news',
      displayName: '读取热搜榜',
      summary: '读取实时热搜榜（**联网**，每次调用都会先弹审批卡）。',
      sideEffect: 'network',
      handlerRef: 'net.hot_news',
      examples: ['今天有什么热搜？'],
      extra: { permissions: [], hasSchema: true },
    }),
    entry('skill', {
      id: 'append-diary',
      displayName: '追加到日记',
      summary: '把一段内容追加到今天的日记里（**会写盘**，需你确认）。',
      sideEffect: 'write',
      handlerRef: 'glean.append_diary',
      examples: ['把上面的总结追加到今天的日记'],
      extra: { permissions: [], hasSchema: true },
    }),
  ],
  connector: [
    entry('connector', {
      id: 'glean-mcp',
      displayName: 'Glean MCP 服务端',
      summary: '把本应用的文档能力按 MCP 协议暴露给外部客户端（stdio 传输）。',
      transport: 'stdio',
      extra: {
        command: 'glean-mcp.cmd',
        args: [],
        envKeys: [],
        credentialRef: '',
        scope: '本地',
      },
    }),
  ],
};

module.exports = { BUILTIN_CATALOG };
