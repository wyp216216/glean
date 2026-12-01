'use strict';
// sync/merge-plan.js —— 三方合并判定纯函数（无 IO，测试主战场）
// 行为规格冻结于设计文档 §5.4 冲突矩阵（10 情形）。
// 约束：本文件不得 require electron / fs / isomorphic-git，仅 diff3 —— 保证纯 Node 可测。

const diff3Merge = require('diff3'); // diff3@0.0.3 为函数式导出：module.exports = diff3Merge

const LINEBREAKS = /^.*(\r?\n|$)/gm;

function toLines(s) {
  return String(s).match(LINEBREAKS) || [];
}

// diff3 试合：干净 → { clean: true, text }；有冲突 → { clean: false }
// base 为空文本 + 双边新增内容不同时 diff3 会直接判定 conflict（§5.4 情形 9）
function tryDiff3Merge(baseText, oursText, theirsText) {
  const result = diff3Merge(toLines(oursText), toLines(baseText), toLines(theirsText));
  let text = '';
  for (const item of result) {
    if (item.ok) {
      text += item.ok.join('');
    } else {
      return { clean: false };
    }
  }
  return { clean: true, text };
}

/**
 * 三方判定。输入三棵树的 { rel: blobSha|null } 快照 + 可选文本内容 + 二进制集合，
 * 输出 { rel: action } 动作矩阵。
 *
 * 输出动作语义（由 git-engine.applyPlan 执行）：
 *   identical            —— 两侧一致（含双删/双同新增），无需动作
 *   take-theirs {deleted}—— 采用远端版（deleted=true 时为删除工作区文件）
 *   take-ours   {deleted}—— 保留本地现状（deleted=true 为保持删除，无动作）
 *   merged      {text}   —— diff3 自动合并结果，写入工作区
 *   conflict    {localText, theirsText, preview} —— 真冲突：本地文件不动，
 *                          生成 .conflict- 副本（内容=本地版），远端版留在 origin 树
 *   mod-del     {kind: 'ours-deleted'|'theirs-deleted', keepText} —— 删/改冲突，UI 三选
 *
 * @param {Object} p
 * @param {Object<string,string|null>} p.base
 * @param {Object<string,string|null>} p.ours
 * @param {Object<string,string|null>} p.theirs
 * @param {Object<string,{base?:string,ours?:string,theirs?:string}>} [p.contents]
 * @param {Set<string>} [p.binary] 二进制文件集合（不参与 diff3，直接判冲突）
 */
function planThreeWay({ base = {}, ours = {}, theirs = {}, contents = {}, binary = null } = {}) {
  const rels = new Set([
    ...Object.keys(base),
    ...Object.keys(ours),
    ...Object.keys(theirs),
  ]);
  const plan = {};
  for (const rel of rels) {
    const b = base[rel] !== undefined ? base[rel] : null;
    const o = ours[rel] !== undefined ? ours[rel] : null;
    const t = theirs[rel] !== undefined ? theirs[rel] : null;
    const c = contents[rel] || {};
    const isBinary = !!(binary && binary.has(rel));

    // 情形 0：两侧一致（含双删、双同新增）
    if (o === t) { plan[rel] = { action: 'identical' }; continue; }

    // 情形 1（§5.4 #1/#8）：本地未改 → 取远端（远端 null = 远端删除）
    if (o === b) { plan[rel] = { action: 'take-theirs', deleted: t === null }; continue; }

    // 情形 2（§5.4 #2）：远端未改 → 保留本地（本地 null = 保持删除，无动作）
    if (t === b) { plan[rel] = { action: 'take-ours', deleted: o === null }; continue; }

    // 至此 o !== t 且 o !== b 且 t !== b —— 双边都有独立变化
    // 情形 5/6：一边删除一边修改
    if (o === null || t === null) {
      plan[rel] = o === null
        ? { action: 'mod-del', kind: 'ours-deleted', keepText: c.theirs || '' }
        : { action: 'mod-del', kind: 'theirs-deleted', keepText: c.ours || '' };
      continue;
    }

    // 双边修改：先试 diff3（情形 3）；二进制或合不干净 → 真冲突（情形 4）
    if (!isBinary && typeof c.ours === 'string' && typeof c.theirs === 'string') {
      const baseText = typeof c.base === 'string' ? c.base : '';
      const r = tryDiff3Merge(baseText, c.ours, c.theirs);
      if (r.clean) { plan[rel] = { action: 'merged', text: r.text }; continue; }
    }
    plan[rel] = {
      action: 'conflict',
      localText: c.ours || '',
      theirsText: c.theirs || '',
      preview: String(c.theirs || '').slice(0, 200),
    };
  }
  return plan;
}

// 动作矩阵汇总（供 sync:now 返回 summary 与测试断言）
function summarize(plan) {
  const s = {
    total: 0,
    identical: 0,
    takeTheirs: 0, // 拉取/覆盖/远端删除
    takeOurs: 0,
    merged: 0,
    conflict: 0,
    modDel: 0,
    pulls: 0, // 需要拉下的文件数（take-theirs + merged）
    deletes: 0, // 需要删除的文件数
  };
  for (const rel of Object.keys(plan)) {
    const a = plan[rel];
    s.total++;
    if (a.action === 'identical') s.identical++;
    else if (a.action === 'take-theirs') { s.takeTheirs++; s.pulls++; if (a.deleted) s.deletes++; }
    else if (a.action === 'take-ours') s.takeOurs++;
    else if (a.action === 'merged') { s.merged++; s.pulls++; }
    else if (a.action === 'conflict') s.conflict++;
    else if (a.action === 'mod-del') s.modDel++;
  }
  return s;
}

module.exports = { planThreeWay, tryDiff3Merge, summarize };
