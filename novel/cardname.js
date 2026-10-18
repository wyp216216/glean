'use strict';
// novel/cardname.js —— 主进程侧「卡名提取」最小实现（供写侧重名校验用）
//
// 为什么需要它：卡名唯一性必须在**写入那一刻**由主进程判（渲染层的判据可被绕过），
//   但解析器的主实现是渲染层纯函数（splitCards / parseCardHeader，沙箱可测）。
//   这里只实现「取卡名」这一个最小规则，**与渲染层同规则**：
//     ① 独立卡（L2）：frontmatter `name:` → 否则文件名 stem
//     ② 册内卡（L0/L1）：每个 `## ` 标题 → 卡名
//   ★ 两侧同规则由门禁 _check_v3_card.js G9「同一批 fixture 两侧逐个相等」直接比对（漂移即红）。
// 不解析类型/别名等字段：主进程只需要「名字」来判重，多余解析等于给漂移留口子。

const CARD_ROOT = '设定';
const SPLIT_HEADS = ['## '];

function normRel(rel) {
  return String(rel == null ? '' : rel).replace(/\\/g, '/');
}

/** 该 rel 是否在设定册子树内（L0/L1/L2 任一） */
function isCardFile(rel) {
  const segs = normRel(rel).split('/').filter(Boolean);
  if (!segs.length) return false;
  if (segs.length === 1) return segs[0].replace(/\.(md|markdown)$/i, '') === CARD_ROOT;
  return segs[0] === CARD_ROOT;
}

/** L2 独立卡？ */
function isSingleCardFile(rel) {
  return normRel(rel).split('/').filter(Boolean).length >= 3;
}

/**
 * 提取文本里的卡名（顺序 = 出现顺序）。
 * @returns {string[]}
 */
function cardNamesIn(text, rel) {
  const s = String(text == null ? '' : text).replace(/\r\n/g, '\n');
  const r = normRel(rel);
  if (!isCardFile(r)) return [];
  if (isSingleCardFile(r)) {
    const segs = r.split('/').filter(Boolean);
    const stem = String(segs[segs.length - 1]).replace(/\.(md|markdown)$/i, '');
    let name = '';
    if (s.indexOf('---') === 0) {
      const lines = s.split('\n');
      for (let k = 1; k < lines.length; k++) {
        if (lines[k].trim() === '---') break;
        const c = lines[k].indexOf(':');
        if (c > 0 && lines[k].slice(0, c).trim() === 'name') { name = lines[k].slice(c + 1).trim(); break; }
      }
    }
    return [name || stem];
  }
  const out = [];
  for (const line of s.split('\n')) {
    if (line.indexOf(SPLIT_HEADS[0]) !== 0) continue;
    const name = line.slice(SPLIT_HEADS[0].length).trim();
    if (name) out.push(name);
  }
  return out;
}

module.exports = { CARD_ROOT, isCardFile, isSingleCardFile, cardNamesIn };
