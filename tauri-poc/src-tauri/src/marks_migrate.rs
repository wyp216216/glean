// =====================================================================
// marks_migrate.rs —— v3.39.0「划线库」跨库高亮聚合（marks:list）
//
// Electron 侧实现：marks/index.js。本文件语义逐条对齐该模块：
//   同一条高亮正则口径（==(?=\S)([^\n]+?)(?<=\S)==(?!==)）、同一套跳过规则
//   （YAML frontmatter / 代码围栏 / 行内代码用空格掩码）、同一上限
//   （单篇 200 条、单库 3000 文件 / 3000 条、超 2MB 不读）、同一排序（mtime 降序 + rel 升序）。
//
// 为什么要双端各一份：Tauri 包里 Electron 主进程不存在，渲染层拿到的划线总表必须与
//   Electron 包**同形同序**，否则同一份库在两个包里「划了几条」都对不上。
//
// 硬性守卫（cargo test 单测钉住）：
//   · 围栏内不取、行内代码内不取、frontmatter 不取、跨行不匹配、`== 空格 ==` 不成立；
//   · 引文折叠空白 + 200 字截断（按 UTF-16 单元计数，对齐 JS String.length）；
//   · 单篇 200 条截断时 truncated = true；
//   · 单文件库（single == true）空态 ok:true，不谈全库聚合；
//   · 遍历复用 search_ranked::walk_docs（同 skip_dir / 同 is_doc / 同 MAX_DEPTH）。
// =====================================================================

use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use tauri::AppHandle;

use crate::reading_migrate::resolve_lib;
use crate::search_ranked::{walk_docs, DocMeta};

use chrono::{Datelike, Duration, NaiveDate};

fn ok(data: Value) -> Value {
    json!({ "ok": true, "code": 0, "message": "成功", "data": data })
}
fn fail(code: i32, msg: &str) -> Value {
    json!({ "ok": false, "code": code, "message": msg, "data": Value::Null })
}

const E_NO_LIB: i32 = 1002;
const E_IO: i32 = 1003;

/* MARK_PURE_BEGIN */

/// 单条划线引文上限（超出截断加省略号，完整句子回正文看）
pub const MK_QUOTE_MAX: usize = 200;
/// 引文前后各带多少字上下文
pub const MK_CTX: usize = 28;
/// 单篇划线上限（防一篇长文把整张表灌满）
pub const MK_MAX_PER_DOC: usize = 200;

/// JS String.length 口径（UTF-16 单元数），保证 200 字截断与 Electron 侧同点
pub fn mk_u16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// 行内代码掩码：`…` / ``…`` 用**等长空格**替换（等长 = 掩码后列偏移不变）。
/// ★ 按**字符**而不是字节建掩码：多字节汉字被掩成一个空格后字节长度会变，
///   若仍用字节偏移去切原文，就会在汉字中间断开（首版真红：char boundary panic）。
pub fn mk_mask_chars(line: &str) -> Vec<char> {
    // 与 JS /(`+)([\s\S]*?)\1/g 同口径：最短闭合、反引号成组配对
    let chars: Vec<char> = line.chars().collect();
    let n = chars.len();
    let mut out: Vec<char> = chars.clone();
    let mut i = 0usize;
    while i < n {
        if chars[i] == '`' {
            let mut run = 0usize;
            while i + run < n && chars[i + run] == '`' {
                run += 1;
            }
            // 找同样长度的闭合反引号串（含其后的内容一起掩掉）
            let mut j = i + run;
            let mut closed = false;
            while j < n {
                if chars[j] == '`' {
                    let mut run2 = 0usize;
                    while j + run2 < n && chars[j + run2] == '`' {
                        run2 += 1;
                    }
                    if run2 == run {
                        let end = j + run2;
                        for k in i..end {
                            out[k] = ' ';
                        }
                        i = end;
                        closed = true;
                        break;
                    }
                    j += run2;
                    continue;
                }
                j += 1;
            }
            if closed {
                continue;
            }
            i += run; // 没闭合：原样保留（与 JS 正则不匹配时的行为一致）
            continue;
        }
        i += 1;
    }
    out
}

/// 兼容旧签名（字符串形态）：仅用于单测与外部一致性核验
pub fn mk_mask_inline_code(line: &str) -> String {
    mk_mask_chars(line).into_iter().collect()
}

/// 引文规范化：折叠所有空白成单空格 + 去首尾空白 + 超长截断（200 字 + 省略号）
pub fn mk_strip_quote(s: &str) -> String {
    let mut t = String::new();
    let mut last_space = false;
    for c in s.chars() {
        if c.is_whitespace() {
            if !last_space && !t.is_empty() {
                t.push(' ');
            }
            last_space = true;
        } else {
            t.push(c);
            last_space = false;
        }
    }
    while t.ends_with(' ') {
        t.pop();
    }
    if mk_u16_len(&t) > MK_QUOTE_MAX {
        // 按字符回退到 199 个字符内（再加省略号 = 200 单元），中文场景与 JS 同点
        let mut kept = String::new();
        let mut n = 0usize;
        for c in t.chars() {
            let w = c.len_utf16();
            if n + w > MK_QUOTE_MAX - 1 {
                break;
            }
            kept.push(c);
            n += w;
        }
        kept.push('\u{2026}');
        return kept;
    }
    t
}

#[derive(Debug, Clone)]
pub struct LineMark {
    pub quote: String,
    pub color: String, // v3.44.0 多色高亮："r"/"g"/"b"/"o"/"p"，默认划线为空串
    pub before: String,
    pub after: String,
    pub start: usize, // 字符下标（"==" 为 ASCII，字符与字节在本处一一对应）
    pub end: usize,
}

/// 单行取划线（与 main.js mdHighlight tokenizer / marks/index.js mkMarksInLine 同口径）。
/// ★ 全程按**字符下标**推进：JS 的 slice 本身就是按元素切，用字节偏移切中文必崩。
pub fn mk_marks_in_line(line: &str) -> Vec<LineMark> {
    let chars: Vec<char> = line.chars().collect();
    let masked = mk_mask_chars(line);
    let n = chars.len();
    let mut out: Vec<LineMark> = Vec::new();
    let mut i = 0usize;
    while i + 1 < n {
        if !(masked[i] == '=' && masked[i + 1] == '=') {
            i += 1;
            continue;
        }
        let after_open = i + 2;
        // ① 开 == 后不得紧跟空白（(?=\S)）
        if after_open >= n || masked[after_open].is_whitespace() {
            i += 1;
            continue;
        }
        // ② 最短闭合：内容非空、闭 == 前不得是空白、闭 == 后不得再跟 ==
        let mut j = after_open + 1;
        let mut hit: Option<usize> = None;
        while j + 1 < n {
            if masked[j] == '=' && masked[j + 1] == '=' {
                let prev_ok = !masked[j - 1].is_whitespace();
                let next_two_eq = j + 3 < n && masked[j + 2] == '=' && masked[j + 3] == '=';
                if prev_ok && !next_two_eq {
                    hit = Some(j);
                    break;
                }
            }
            j += 1;
        }
        let Some(end_start) = hit else {
            i += 1;
            continue;
        };
        let end = end_start + 2;
        // v3.44.0 多色高亮：色标 = `!` + [rgbop] 单字母 + 空格（与 main.js 彩色式 / marks/index.js
        // combined 正则同口径）。已知色标吃掉 `!r `、quote 只剩正文；未知（!x）/缺空格一律整段进
        // quote（与渲染端默认式同口径，零数据丢失）。
        let mut color = String::new();
        let body_from = after_open;
        if masked[after_open] == '!'
            && after_open + 2 < n
            && matches!(masked[after_open + 1], 'r' | 'g' | 'b' | 'o' | 'p')
            && masked[after_open + 2] == ' '
        {
            color = masked[after_open + 1].to_string();
        }
        let body: String = chars[body_from..end_start]
            .iter()
            .skip(if color.is_empty() { 0 } else { 3 })
            .collect();
        let quote = mk_strip_quote(&body);
        if !quote.is_empty() {
            let from = i.saturating_sub(MK_CTX);
            let to = (end + MK_CTX).min(n);
            out.push(LineMark {
                quote,
                color,
                before: chars[from..i].iter().collect(),
                after: chars[end..to].iter().collect(),
                start: i,
                end,
            });
        }
        i = end;
    }
    out
}

#[derive(Debug, Clone)]
pub struct DocMark {
    pub quote: String,
    pub color: String, // v3.44.0 多色高亮："r"/"g"/"b"/"o"/"p"，默认划线为空串
    pub before: String,
    pub after: String,
    pub line_no: usize,
    pub idx: usize,
}

/// 正文 → 划线明细（跳过 frontmatter / 代码围栏 / 行内代码；单篇上限 MK_MAX_PER_DOC）
pub fn mk_collect(text: &str) -> (Vec<DocMark>, bool) {
    let src = text.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = src.split('\n').collect();
    let mut out: Vec<DocMark> = Vec::new();
    let mut in_fence = false;
    let mut i = 0usize;
    if !lines.is_empty() && lines[0].trim() == "---" {
        let mut j = 1usize;
        while j < lines.len() {
            if lines[j].trim() == "---" {
                j += 1;
                break;
            }
            j += 1;
        }
        i = j;
    }
    while i < lines.len() {
        let ln = lines[i];
        let t = ln.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            in_fence = !in_fence;
            i += 1;
            continue;
        }
        if !in_fence {
            for h in mk_marks_in_line(ln) {
                out.push(DocMark {
                    quote: h.quote,
                    color: h.color,
                    before: h.before,
                    after: h.after,
                    line_no: i + 1,
                    idx: out.len(),
                });
                if out.len() >= MK_MAX_PER_DOC {
                    return (out, true);
                }
            }
        }
        i += 1;
    }
    (out, false)
}

/// 关键词命中（大小写不敏感子串）；空词恒真
pub fn mk_hit_kw(hay: &str, kw: &str) -> bool {
    if kw.is_empty() {
        return true;
    }
    hay.to_lowercase().contains(&kw.to_lowercase())
}

// ---------------------------------------------------------------------------
// v3.46.0「划线年轮」时间账（与 marks/index.js 逐条同口径）
//
// 缺口：v3.39~v3.45 把划线做成了资产（聚合/回看/巩固/对外/关联/分层/筛选），但这张资产表
//   没有时间维度——每条划线只有文档 mtime，问不出「这条我什么时候划的」「本周新划几条」。
//   竞品全都带这个维度：Readwise 高亮库按日/周回推（Daily Review 依赖 created_at）、
//   Cubox 标注列表按标注时间排、Readwise Books 把阅读会话时间轴当卖点。
//
// 诚实边界（与 JS 侧同一句话）：first = **本机第一次见到这条划线的日期**，不是原始划线
//   时刻（md 里没有划线时间戳，旧库首次扫描会把存量全部记成同一天）。last = 最近一次
//   仍能在正文里见到它的日期。key = fnv1a32(rel \0 quote) base36，按 UTF-16 单元推进。
// ---------------------------------------------------------------------------

/// 账本条目上限（超出按 last 升序淘汰最旧）
pub const MK_LEDGER_MAX: usize = 20000;

fn mk_pad2(n: u32) -> String {
    format!("{:02}", n)
}

/// NaiveDate → 'YYYY-MM-DD'
pub fn mk_ymd(d: NaiveDate) -> String {
    format!("{:04}-{}-{}", d.year(), mk_pad2(d.month()), mk_pad2(d.day()))
}

/// 今天（本机时区自然日）→ 'YYYY-MM-DD'
pub fn mk_today_ymd() -> String {
    mk_ymd(chrono::Local::now().date_naive())
}

/// 'YYYY-MM-DD' → NaiveDate；非法 → None（绝不把坏数据静默当成今天）
pub fn mk_parse_ymd(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").ok()
}

/// 天数差（to - from）；任一非法 → -1（渲染层显示「—」，不假报 0 天前）
pub fn mk_day_diff(from: &str, to: &str) -> i64 {
    match (mk_parse_ymd(from), mk_parse_ymd(to)) {
        (Some(a), Some(b)) => (b - a).num_days(),
        _ => -1,
    }
}

fn mk_base36(mut v: u32) -> String {
    const D: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if v == 0 {
        return "0".to_string();
    }
    let mut out: Vec<u8> = Vec::new();
    while v > 0 {
        out.push(D[(v % 36) as usize]);
        v /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

/// 划线身份 key：fnv1a32(rel + '\0' + quote) → base36（UTF-16 单元推进，与 JS charCodeAt 同口径）
pub fn mk_ledger_key(rel: &str, quote: &str) -> String {
    let mut s = String::with_capacity(rel.len() + 1 + quote.len());
    s.push_str(rel);
    s.push('\u{0}');
    s.push_str(quote);
    let mut h: u32 = 0x811c9dc5;
    for u in s.encode_utf16() {
        h ^= u as u32;
        let sum = h
            .wrapping_shl(1)
            .wrapping_add(h.wrapping_shl(4))
            .wrapping_add(h.wrapping_shl(7))
            .wrapping_add(h.wrapping_shl(8))
            .wrapping_add(h.wrapping_shl(24));
        h = h.wrapping_add(sum);
    }
    mk_base36(h)
}

/// 账本条目 [first, last, color] 规范化：坏条目当没有（一本坏账不能拖垮整张面板）
pub fn mk_ledger_entry(v: Option<&Value>) -> Option<(String, String, String)> {
    let arr = v?.as_array()?;
    let first = arr.first().and_then(|x| x.as_str()).unwrap_or("");
    if mk_parse_ymd(first).is_none() {
        return None;
    }
    let mut last = arr.get(1).and_then(|x| x.as_str()).unwrap_or("");
    if mk_parse_ymd(last).is_none() {
        last = first;
    }
    if mk_day_diff(first, last) < 0 {
        last = first;
    }
    let c = arr.get(2).and_then(|x| x.as_str()).unwrap_or("");
    let color = match c {
        "r" | "g" | "b" | "o" | "p" => c,
        _ => "",
    };
    Some((first.to_string(), last.to_string(), color.to_string()))
}

/// upsert 一条：新 → first=last=today；老 → 保 first、刷 last、跟色。
/// 返回 true = 账本有变化（需要写盘）；同一天重复搜索/筛色不写盘。
pub fn mk_ledger_upsert(
    items: &mut serde_json::Map<String, Value>,
    key: &str,
    today: &str,
    color: &str,
) -> bool {
    let color2 = match color {
        "r" | "g" | "b" | "o" | "p" => color,
        _ => "",
    };
    match mk_ledger_entry(items.get(key)) {
        None => {
            items.insert(key.to_string(), json!([today, today, color2]));
            true
        }
        Some((first, mut last, old_color)) => {
            let mut changed = false;
            if last != today {
                last = today.to_string();
                changed = true;
            }
            if old_color != color2 {
                changed = true;
            }
            items.insert(key.to_string(), json!([first, last, color2]));
            changed
        }
    }
}

/// 账本裁剪：超 cap 按 last 升序淘汰最旧（同 last 按 key 升序，稳定）。返回 (保留集, 是否裁剪过)
pub fn mk_ledger_prune(
    items: serde_json::Map<String, Value>,
    cap: usize,
) -> (serde_json::Map<String, Value>, bool) {
    if cap == 0 || items.len() <= cap {
        return (items, false);
    }
    let mut keys: Vec<String> = items.keys().cloned().collect();
    keys.sort_by(|a, b| {
        let la = mk_ledger_entry(items.get(a)).map(|e| e.1).unwrap_or_default();
        let lb = mk_ledger_entry(items.get(b)).map(|e| e.1).unwrap_or_default();
        la.cmp(&lb).then_with(|| a.cmp(b))
    });
    let keep = &keys[keys.len() - cap..];
    let mut out = serde_json::Map::new();
    for k in keep {
        if let Some(v) = items.get(k) {
            out.insert(k.clone(), v.clone());
        }
    }
    (out, true)
}

/// 本周周一（周一起算）；非法 → ""
pub fn mk_week_start(ymd: &str) -> String {
    match mk_parse_ymd(ymd) {
        Some(d) => mk_ymd(d - Duration::days(d.weekday().num_days_from_monday() as i64)),
        None => String::new(),
    }
}

/// 账本统计：(total, newThisWeek, firstDay, weekStart)
pub fn mk_ledger_stats(
    items: &serde_json::Map<String, Value>,
    today: &str,
) -> (usize, usize, String, String) {
    let ws = mk_week_start(today);
    let mut total = 0usize;
    let mut new_this_week = 0usize;
    let mut first_day = String::new();
    for v in items.values() {
        if let Some((first, _last, _c)) = mk_ledger_entry(Some(v)) {
            total += 1;
            if !ws.is_empty() && first.as_str() >= ws.as_str() {
                new_this_week += 1;
            }
            if first_day.is_empty() || first < first_day {
                first_day = first;
            }
        }
    }
    (total, new_this_week, first_day, ws)
}

/* ---------------------------------------------------------------------------
 * v3.49.0「划线批注」：给每条划线留一块「我为什么划它」的地方（纯逻辑区，零 fs）
 *
 * 与 marks/index.js 同口径：身份 key 复用 mk_ledger_key（时间账与批注绑在同一个身份上）、
 *   文本规范化同一条（CRLF 归一 / 剔控制字符 / 去行尾空白 / 首尾空行 / 1000 UTF-16 单元截断）、
 *   空文本 = 删除、批注总条数上限 2 万按日期淘最旧。
 * ------------------------------------------------------------------------- */
/// 单条批注字数上限（UTF-16 单元，与 JS String.length 同口径）
pub const MK_NOTE_MAX: usize = 1000;
/// 批注总条数上限（超了按日期淘最旧）
pub const MK_NOTE_ENTRIES_MAX: usize = 20000;

/// 批注文本规范化（与 JS mkNoteNorm 逐条对齐）
pub fn mk_note_norm(v: &str) -> String {
    // CRLF / CR → LF
    let mut s = String::with_capacity(v.len());
    let mut prev_cr = false;
    for ch in v.chars() {
        if ch == '\r' {
            s.push('\n');
            prev_cr = true;
            continue;
        }
        if ch == '\n' && prev_cr {
            prev_cr = false;
            continue; // CRLF 只留一个换行
        }
        prev_cr = false;
        // 剔掉除 \n \t 外的控制字符（含 DEL）
        let c = ch as u32;
        if (c < 0x20 && ch != '\n' && ch != '\t') || c == 0x7f {
            continue;
        }
        s.push(ch);
    }
    // 去行尾空白（空格 / tab / nbsp）
    let mut trimmed_lines: Vec<String> = Vec::new();
    for line in s.split('\n') {
        let t = line.trim_end_matches(|c: char| c == ' ' || c == '\t' || c == '\u{a0}');
        trimmed_lines.push(t.to_string());
    }
    let mut out = trimmed_lines.join("\n");
    // 去首尾空行 + 首行前导空白
    out = out.trim_matches('\n').to_string();
    let lead = out.trim_start_matches(|c: char| c == ' ' || c == '\t' || c == '\u{a0}').len();
    let cut = out.len() - lead;
    out = out[cut..].to_string();
    // 按 UTF-16 单元截断（不切断代理对；JS slice 会切，但这里按字符退让更安全且不越界）
    if mk_u16_len(&out) > MK_NOTE_MAX {
        let mut acc = 0usize;
        let mut keep = 0usize;
        for (i, ch) in out.char_indices() {
            let w = ch.len_utf16();
            if acc + w > MK_NOTE_MAX {
                break;
            }
            acc += w;
            keep = i + ch.len_utf8();
        }
        out = out[..keep].to_string();
    }
    out
}

/// 批注条目规范化：(note, date)；坏条目当没有
pub fn mk_note_entry(v: Option<&Value>) -> Option<(String, String)> {
    let o = v?.as_object()?;
    let n = mk_note_norm(o.get("n").and_then(|x| x.as_str()).unwrap_or(""));
    if n.is_empty() {
        return None;
    }
    let d = o.get("d").and_then(|x| x.as_str()).unwrap_or("");
    let d = if mk_parse_ymd(d).is_some() { d.to_string() } else { String::new() };
    Some((n, d))
}

/// upsert / 删除一条批注：(changed, deleted, text)
pub fn mk_note_set(
    items: &mut serde_json::Map<String, Value>,
    key: &str,
    note: &str,
    today: &str,
) -> (bool, bool, String) {
    if key.is_empty() {
        return (false, false, String::new());
    }
    let text = mk_note_norm(note);
    if text.is_empty() {
        let had = items.remove(key).is_some();
        return (had, had, String::new());
    }
    if let Some((cur, _d)) = mk_note_entry(items.get(key)) {
        if cur == text {
            return (false, false, text);
        }
    }
    items.insert(key.to_string(), json!({ "n": text, "d": today }));
    (true, false, text)
}

/// 批注条数（坏条目不算）
pub fn mk_note_count(items: &serde_json::Map<String, Value>) -> usize {
    items.values().filter(|v| mk_note_entry(Some(v)).is_some()).count()
}

/// 批注裁剪：超 cap 按日期升序淘汰最旧（同日期按 key 升序）
pub fn mk_note_prune(
    items: serde_json::Map<String, Value>,
    cap: usize,
) -> (serde_json::Map<String, Value>, bool) {
    if cap == 0 || items.len() <= cap {
        return (items, false);
    }
    let mut keys: Vec<&String> = items.keys().collect();
    keys.sort_by(|a, b| {
        let da = mk_note_entry(items.get(*a)).map(|e| e.1).unwrap_or_default();
        let db = mk_note_entry(items.get(*b)).map(|e| e.1).unwrap_or_default();
        da.cmp(&db).then_with(|| a.cmp(b))
    });
    let drop_n = items.len() - cap;
    let mut kept = serde_json::Map::new();
    for k in keys.into_iter().skip(drop_n) {
        if let Some(v) = items.get(k) {
            kept.insert(k.clone(), v.clone());
        }
    }
    (kept, true)
}

/* ---------------------------------------------------------------------------
 * v3.52.0「线索沉淀」：把 v3.50 的线索从「一次性视图」变成「存的住的资产」（纯逻辑，零 IO）
 *
 * 语义与 marks/index.js 的 MK_THREAD 区**逐条对齐**（双端同值）：
 *   · 一条收藏 = 线索词 + 标题 + 条目 [rel, quote] 列表；存身份不存快照，
 *     展开时按当前扫描到的划线重算「还在库里几条」；
 *   · id = 'h' + base36(fnv1a32('\0thread' + '\0' + 词))——与年轮账本同一套哈希，
 *     同一个词再存＝更新那一条，不会越点越多；
 *   · 词与标题 40 UTF-16 单元截断（JS String.length 口径）；条目 60 条上限；整库 200 条收藏。
 * ------------------------------------------------------------------------- */
pub const MK_THREAD_MAX: usize = 200;
pub const MK_THREAD_ROWS_MAX: usize = 60;
pub const MK_THREAD_TEXT_MAX: usize = 40;

/// 线索词规范化：折叠空白 + 去首尾 + 40 单元截断（截断后再 trim 一次，与 JS slice().trim() 同点）
pub fn mk_thread_term(v: &str) -> String {
    let mut t = String::new();
    let mut last_space = false;
    for c in v.chars() {
        if c.is_whitespace() {
            if !last_space && !t.is_empty() {
                t.push(' ');
            }
            last_space = true;
        } else {
            t.push(c);
            last_space = false;
        }
    }
    while t.ends_with(' ') {
        t.pop();
    }
    if mk_u16_len(&t) > MK_THREAD_TEXT_MAX {
        let mut kept = String::new();
        let mut n = 0usize;
        for c in t.chars() {
            let w = c.len_utf16();
            if n + w > MK_THREAD_TEXT_MAX {
                break;
            }
            kept.push(c);
            n += w;
        }
        t = kept;
        while t.ends_with(' ') {
            t.pop();
        }
    }
    t
}

/// 标题规范化：空标题回落到线索词（用户没改名时标题就是词）
pub fn mk_thread_title(v: Option<&str>, term: &str) -> String {
    let s = mk_thread_term(v.unwrap_or(""));
    if s.is_empty() {
        mk_thread_term(term)
    } else {
        s
    }
}

/// 线索身份 id：'h' + base36(fnv1a32('\0thread' + '\0' + 词))（与 JS mkThreadId 同值）
pub fn mk_thread_id(term: &str) -> String {
    format!("h{}", mk_ledger_key("\u{0}thread", &mk_thread_term(term)))
}

/// 条目规范化：接受 [rel, quote] 或 {rel, quote}；引文过 mk_strip_quote（与列表同一条口径）；
/// 拒越界 rel；按 rel+quote 去重；60 条上限。返回 (rows, cut, dropped)
pub fn mk_thread_rows(v: Option<&Value>) -> (Vec<Vec<String>>, bool, usize) {
    let arr = match v.and_then(|x| x.as_array()) {
        Some(a) => a,
        None => return (Vec::new(), false, 0),
    };
    let mut out: Vec<Vec<String>> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut dropped = 0usize;
    for item in arr.iter() {
        let (rel_raw, quote_raw) = match item {
            Value::Array(a) => (
                a.first().and_then(|x| x.as_str()).unwrap_or("").to_string(),
                a.get(1).and_then(|x| x.as_str()).unwrap_or("").to_string(),
            ),
            Value::Object(o) => (
                o.get("rel").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                o.get("quote").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            ),
            _ => (String::new(), String::new()),
        };
        let rel = rel_raw.trim().to_string();
        let quote = mk_strip_quote(&quote_raw);
        if rel.is_empty() || quote.is_empty() {
            dropped += 1;
            continue;
        }
        let abs = rel.starts_with('/')
            || rel.starts_with('\\')
            || (rel.len() >= 2 && rel.as_bytes()[1] == b':' && (rel.as_bytes()[0] as char).is_ascii_alphabetic());
        if rel.contains("..") || rel.contains('\u{0}') || abs {
            dropped += 1;
            continue;
        }
        let k = format!("{}\u{0}{}", rel, quote);
        if seen.contains(&k) {
            dropped += 1;
            continue;
        }
        seen.insert(k);
        if out.len() >= MK_THREAD_ROWS_MAX {
            dropped += 1;
            continue;
        }
        out.push(vec![rel, quote]);
    }
    let cut = out.len() >= MK_THREAD_ROWS_MAX;
    (out, cut, dropped)
}

#[derive(Debug, Clone, PartialEq)]
pub struct ThreadEntry {
    pub w: String,
    pub t: String,
    pub c: String,
    pub u: String,
    pub k: Vec<Vec<String>>,
}

/// 收藏条目规范化：坏条目当没有（一本坏账不能拖垮整个收藏区）
pub fn mk_thread_entry(v: Option<&Value>) -> Option<ThreadEntry> {
    let o = v?.as_object()?;
    let w = mk_thread_term(o.get("w").and_then(|x| x.as_str()).unwrap_or(""));
    if w.is_empty() {
        return None;
    }
    let c_raw = o.get("c").and_then(|x| x.as_str()).unwrap_or("");
    let c = if mk_parse_ymd(c_raw).is_some() { c_raw.to_string() } else { String::new() };
    let u_raw = o.get("u").and_then(|x| x.as_str()).unwrap_or("");
    let u = if mk_parse_ymd(u_raw).is_some() { u_raw.to_string() } else { c.clone() };
    if u.is_empty() {
        return None;
    }
    let t = mk_thread_title(o.get("t").and_then(|x| x.as_str()), &w);
    let (k, _cut, _dropped) = mk_thread_rows(o.get("k"));
    if k.is_empty() {
        return None;
    }
    Some(ThreadEntry {
        w,
        t,
        c: if c.is_empty() { u.clone() } else { c },
        u,
        k,
    })
}

/// 收藏 / 更新一条线索。返回 (changed, created, id, term, title, saved, cut)
pub fn mk_thread_save(
    items: &mut serde_json::Map<String, Value>,
    term: &str,
    title: Option<&str>,
    rows: Option<&Value>,
    today: &str,
) -> (bool, bool, String, String, String, usize, bool) {
    let w = mk_thread_term(term);
    let day = if mk_parse_ymd(today).is_some() { today.to_string() } else { String::new() };
    if w.is_empty() {
        return (false, false, String::new(), String::new(), String::new(), 0, false);
    }
    let id = mk_thread_id(&w);
    let cur = mk_thread_entry(items.get(&id));
    let tt = mk_thread_title(title, &w);
    let (rows_v, cut, _dropped) = mk_thread_rows(rows);
    if rows_v.is_empty() {
        // 没有条目就不落库（空线索不是线索）；已有收藏原样保留，绝不把已有内容清成空
        let saved = cur.as_ref().map(|e| e.k.len()).unwrap_or(0);
        return (false, false, id, w, tt, saved, false);
    }
    let created_at = match &cur {
        Some(e) => e.c.clone(),
        None => day.clone(),
    };
    let body = ThreadEntry { w: w.clone(), t: tt.clone(), c: created_at, u: day, k: rows_v.clone() };
    let saved = body.k.len();
    if let Some(old) = cur {
        if old == body {
            return (false, false, id, w, tt, saved, cut);
        }
        items.insert(id.clone(), json!({ "w": body.w, "t": body.t, "c": body.c, "u": body.u, "k": body.k }));
        return (true, false, id, w, tt, saved, cut);
    }
    items.insert(id.clone(), json!({ "w": body.w, "t": body.t, "c": body.c, "u": body.u, "k": body.k }));
    (true, true, id, w, tt, saved, cut)
}

/// 取消收藏：本来就没有 → changed=false（不制造无意义写盘）
pub fn mk_thread_del(items: &mut serde_json::Map<String, Value>, term: &str) -> (bool, bool, String) {
    let w = mk_thread_term(term);
    if w.is_empty() {
        return (false, false, String::new());
    }
    let id = mk_thread_id(&w);
    let had = items.remove(&id).is_some();
    (had, had, id)
}

/// 还在库里几条：条目算回账本同一把 key，命中 seen 即算在（seen 由扫描侧建）
pub fn mk_thread_alive(e: &ThreadEntry, seen: &std::collections::HashSet<String>) -> (usize, usize) {
    let saved = e.k.len();
    let mut alive = 0usize;
    for row in e.k.iter() {
        if row.len() < 2 {
            continue;
        }
        if seen.contains(&mk_ledger_key(&row[0], &row[1])) {
            alive += 1;
        }
    }
    (saved, alive)
}

/// 收藏列表（面板用）：坏条目不进列表；updated 倒序、同一天按词升序（双端一致）。
/// v3.53.0 收藏线索出口：kw 可选——词或标题大小写不敏感子串命中即留（mk_hit_kw，与划线筛选
/// 同一把尺子）；**只筛卡不筛行**：条目本体照发，展开时账（存 N · 仍在 M）才对得上。
pub fn mk_thread_list(
    items: &serde_json::Map<String, Value>,
    seen: &std::collections::HashSet<String>,
    kw: &str,
) -> Vec<Value> {
    let mut rows: Vec<(String, String, String, String, String, usize, usize, bool, Vec<Vec<String>>)> = Vec::new();
    for (id, v) in items.iter() {
        let e = match mk_thread_entry(Some(v)) {
            Some(e) => e,
            None => continue,
        };
        let (saved, alive) = mk_thread_alive(&e, seen);
        let cut = e.k.len() >= MK_THREAD_ROWS_MAX;
        rows.push((id.clone(), e.w, e.t, e.c, e.u, saved, alive, cut, e.k));
    }
    rows.sort_by(|a, b| b.4.cmp(&a.4).then_with(|| a.1.cmp(&b.1)));
    let mut out: Vec<Value> = rows
        .into_iter()
        .map(|(id, term, title, created, updated, saved, alive, cut, k)| {
            json!({
                "id": id, "term": term, "title": title,
                "created": created, "updated": updated,
                "saved": saved, "alive": alive, "cut": cut,
                "k": k
            })
        })
        .collect();
    if !kw.is_empty() {
        out.retain(|t| {
            let term = t.get("term").and_then(|v| v.as_str()).unwrap_or("");
            let title = t.get("title").and_then(|v| v.as_str()).unwrap_or("");
            mk_hit_kw(term, kw) || mk_hit_kw(title, kw)
        });
    }
    out
}

/// 收藏裁剪：超 cap 按 updated 升序淘汰最旧（同 updated 按 id 升序，稳定）
pub fn mk_thread_prune(
    items: serde_json::Map<String, Value>,
    cap: usize,
) -> (serde_json::Map<String, Value>, bool) {
    let mut keys: Vec<String> = items.keys().cloned().collect();
    if cap == 0 || keys.len() <= cap {
        return (items, false);
    }
    keys.sort_by(|a, b| {
        let ua = mk_thread_entry(items.get(a)).map(|e| e.u).unwrap_or_default();
        let ub = mk_thread_entry(items.get(b)).map(|e| e.u).unwrap_or_default();
        ua.cmp(&ub).then_with(|| a.cmp(b))
    });
    let mut kept = serde_json::Map::new();
    for k in keys.iter().skip(keys.len() - cap) {
        if let Some(v) = items.get(k) {
            kept.insert(k.clone(), v.clone());
        }
    }
    (kept, true)
}

/* ---------- v3.54.0 回看账（与 marks/index.js mkReview* 逐条对齐）----------
 * 只记「哪天回看过、一共几次」；条目 [上次回看日, 次数]，绝不碰「忆」的 box/due。
 * 文件 <lib>/.glean-marks/review.json，与 ledger/notes/threads 同目录同结构。
 */
const MK_REVIEW_MAX: usize = 20000;
const MK_REVIEW_BATCH_MAX: usize = 200;

/// 回看条目规范化：[上次回看日, 次数]；坏条目当没有（一本坏账不能拖垮漫游排序）
pub fn mk_review_entry(v: Option<&Value>) -> Option<(String, u64)> {
    let a = v?.as_array()?;
    let d = a.first().and_then(|x| x.as_str()).unwrap_or("");
    if mk_parse_ymd(d).is_none() {
        return None;
    }
    let mut c = a.get(1).and_then(|x| x.as_f64()).unwrap_or(1.0).round();
    if !c.is_finite() || c < 1.0 {
        c = 1.0;
    }
    if c > 999999.0 {
        c = 999999.0;
    }
    Some((d.to_string(), c as u64))
}

/// 记一次回看：新 → [today, 1]；老 → 次数 +1、日期跟到 today（同一天则日期不动）
pub fn mk_review_seen(
    items: &mut serde_json::Map<String, Value>,
    key: &str,
    today: &str,
) -> (bool, u64, String) {
    if key.is_empty() || mk_parse_ymd(today).is_none() {
        return (false, 0, String::new());
    }
    match mk_review_entry(items.get(key)) {
        None => {
            items.insert(key.to_string(), json!([today, 1]));
            (true, 1, today.to_string())
        }
        Some((d, c)) => {
            let nd = if d.as_str() < today { today.to_string() } else { d };
            let nc = c + 1;
            items.insert(key.to_string(), json!([nd.clone(), nc]));
            (true, nc, nd)
        }
    }
}

/// 回看账条数（坏条目不算）
pub fn mk_review_count(items: &serde_json::Map<String, Value>) -> usize {
    items
        .values()
        .filter(|v| mk_review_entry(Some(v)).is_some())
        .count()
}

/// 回看账裁剪：超 cap 按上次回看日升序淘汰最旧（同日按 key 升序，稳定）
pub fn mk_review_prune(
    items: serde_json::Map<String, Value>,
    cap: usize,
) -> (serde_json::Map<String, Value>, bool) {
    let mut keys: Vec<String> = items.keys().cloned().collect();
    if cap == 0 || keys.len() <= cap {
        return (items, false);
    }
    keys.sort_by(|a, b| {
        let da = mk_review_entry(items.get(a)).map(|e| e.0).unwrap_or_default();
        let db = mk_review_entry(items.get(b)).map(|e| e.0).unwrap_or_default();
        da.cmp(&db).then_with(|| a.cmp(b))
    });
    let mut kept = serde_json::Map::new();
    for k in keys.iter().skip(keys.len() - cap) {
        if let Some(v) = items.get(k) {
            kept.insert(k.clone(), v.clone());
        }
    }
    (kept, true)
}

/* MARK_PURE_END */

// ---------- IO 侧常量（与 marks/index.js 逐条对齐）----------
const MK_MAX_DOC_BYTES: u64 = 2 * 1024 * 1024;
const MK_MAX_FILES: usize = 3000;
const MK_MAX_MARKS: usize = 3000;
const MK_LIMIT_DEFAULT: usize = 200;
const MK_LIMIT_MAX: usize = 1000;

fn mk_clamp_limit(v: Option<f64>) -> usize {
    match v {
        Some(n) if n.is_finite() && n > 0.0 => {
            let r = n.round() as i64;
            (r.max(1) as usize).min(MK_LIMIT_MAX)
        }
        _ => MK_LIMIT_DEFAULT,
    }
}

/// v3.45.0 按色筛选：color 入参归一——""=全部 / rgbop 五色 / "none"=只看默认划线 / 其他值夹成 ""（与 JS mkNormColor 同口径）
pub fn mk_norm_color(v: Option<&str>) -> String {
    match v {
        Some(s) => match s.trim() {
            "r" | "g" | "b" | "o" | "p" => s.trim().to_string(),
            "none" => "none".to_string(),
            _ => String::new(),
        },
        None => String::new(),
    }
}

fn mk_is_single_lib(lib: &Value) -> bool {
    lib.get("single").and_then(|v| v.as_bool()).unwrap_or(false)
}

/* ---------- v3.46.0 账本 IO（<libPath>/.glean-marks/ledger.json，随库走） ---------- */
fn mk_ledger_file(lib_path: &str) -> std::path::PathBuf {
    Path::new(lib_path).join(".glean-marks").join("ledger.json")
}

/// 读账本：无文件 → 空账本（不是错误）；有文件但坏 JSON → (空, unreadable=true)
fn mk_read_ledger(lib_path: &str) -> (serde_json::Map<String, Value>, bool) {
    let raw = match fs::read_to_string(mk_ledger_file(lib_path)) {
        Ok(t) => t,
        Err(_) => return (serde_json::Map::new(), false),
    };
    match serde_json::from_str::<Value>(&raw) {
        Ok(j) => match j.get("items").and_then(|v| v.as_object()) {
            Some(m) => (m.clone(), false),
            None => (serde_json::Map::new(), true),
        },
        Err(_) => (serde_json::Map::new(), true),
    }
}

/// 写账本：tmp + rename（同名原子替换；rename 失败退化为直接写）
fn mk_write_ledger(
    lib_path: &str,
    items: &serde_json::Map<String, Value>,
    today: &str,
) -> Result<(), String> {
    let file = mk_ledger_file(lib_path);
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string(&json!({ "v": 1, "updated": today, "items": items }))
        .unwrap_or_else(|_| "{}".to_string());
    let tmp = file.with_extension("json.tmp");
    fs::write(&tmp, body.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &file).or_else(|_| fs::write(&file, body.as_bytes())).map_err(|e| e.to_string())?;
    Ok(())
}

/* ---------- v3.49.0 批注 IO（<libPath>/.glean-marks/notes.json，随库走） ---------- */
fn mk_notes_file(lib_path: &str) -> std::path::PathBuf {
    Path::new(lib_path).join(".glean-marks").join("notes.json")
}

/// 读批注：无文件 → 空（不是错误）；坏 JSON → (空, unreadable=true)（如实上报，不假装没写过）
fn mk_read_notes(lib_path: &str) -> (serde_json::Map<String, Value>, bool) {
    let raw = match fs::read_to_string(mk_notes_file(lib_path)) {
        Ok(t) => t,
        Err(_) => return (serde_json::Map::new(), false),
    };
    match serde_json::from_str::<Value>(&raw) {
        Ok(j) => match j.get("items").and_then(|v| v.as_object()) {
            Some(m) => (m.clone(), false),
            None => (serde_json::Map::new(), true),
        },
        Err(_) => (serde_json::Map::new(), true),
    }
}

/// 写批注：tmp + rename（同名原子替换；rename 失败退化为直接写）
fn mk_write_notes(
    lib_path: &str,
    items: &serde_json::Map<String, Value>,
    today: &str,
) -> Result<(), String> {
    let file = mk_notes_file(lib_path);
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string(&json!({ "v": 1, "updated": today, "items": items }))
        .unwrap_or_else(|_| "{}".to_string());
    let tmp = file.with_extension("json.tmp");
    fs::write(&tmp, body.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &file).or_else(|_| fs::write(&file, body.as_bytes())).map_err(|e| e.to_string())?;
    Ok(())
}

/* ---------- v3.52.0 线索收藏 IO（<libPath>/.glean-marks/threads.json，随库走） ---------- */
fn mk_threads_file(lib_path: &str) -> std::path::PathBuf {
    Path::new(lib_path).join(".glean-marks").join("threads.json")
}

/// 读收藏：无文件 → 空（不是错误）；坏 JSON → (空, unreadable=true)（如实上报，不假装没收藏过）
fn mk_read_threads(lib_path: &str) -> (serde_json::Map<String, Value>, bool) {
    let raw = match fs::read_to_string(mk_threads_file(lib_path)) {
        Ok(t) => t,
        Err(_) => return (serde_json::Map::new(), false),
    };
    match serde_json::from_str::<Value>(&raw) {
        Ok(j) => match j.get("items").and_then(|v| v.as_object()) {
            Some(m) => (m.clone(), false),
            None => (serde_json::Map::new(), true),
        },
        Err(_) => (serde_json::Map::new(), true),
    }
}

/// 写收藏：tmp + rename（同名原子替换；rename 失败退化为直接写）
fn mk_write_threads(
    lib_path: &str,
    items: &serde_json::Map<String, Value>,
    today: &str,
) -> Result<(), String> {
    let file = mk_threads_file(lib_path);
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string(&json!({ "v": 1, "updated": today, "items": items }))
        .unwrap_or_else(|_| "{}".to_string());
    let tmp = file.with_extension("json.tmp");
    fs::write(&tmp, body.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &file).or_else(|_| fs::write(&file, body.as_bytes())).map_err(|e| e.to_string())?;
    Ok(())
}

/* ---------- v3.54.0 回看账 IO（<libPath>/.glean-marks/review.json，随库走） ---------- */
fn mk_review_file(lib_path: &str) -> std::path::PathBuf {
    Path::new(lib_path).join(".glean-marks").join("review.json")
}

/// 读回看账：无文件 → 空（不是错误）；坏 JSON → (空, unreadable=true)（如实上报，不假装没回看过）
fn mk_read_review(lib_path: &str) -> (serde_json::Map<String, Value>, bool) {
    let raw = match fs::read_to_string(mk_review_file(lib_path)) {
        Ok(t) => t,
        Err(_) => return (serde_json::Map::new(), false),
    };
    match serde_json::from_str::<Value>(&raw) {
        Ok(j) => match j.get("items").and_then(|v| v.as_object()) {
            Some(m) => (m.clone(), false),
            None => (serde_json::Map::new(), true),
        },
        Err(_) => (serde_json::Map::new(), true),
    }
}

/// 写回看账：tmp + rename（同名原子替换；rename 失败退化为直接写）
fn mk_write_review(
    lib_path: &str,
    items: &serde_json::Map<String, Value>,
    today: &str,
) -> Result<(), String> {
    let file = mk_review_file(lib_path);
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string(&json!({ "v": 1, "updated": today, "items": items }))
        .unwrap_or_else(|_| "{}".to_string());
    let tmp = file.with_extension("json.tmp");
    fs::write(&tmp, body.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &file).or_else(|_| fs::write(&file, body.as_bytes())).map_err(|e| e.to_string())?;
    Ok(())
}

fn mk_empty_data(message: &str) -> Value {
    json!({
        "docs": [], "total": 0, "docCount": 0, "scanned": 0, "fileTotal": 0,
        "skippedBig": 0, "truncated": false, "limit": 0, "message": message,
        "ledger": { "total": 0, "newThisWeek": 0, "firstDay": "", "today": "", "weekStart": "", "capped": false, "unreadable": false },
        "noteTotal": 0, "notesUnreadable": false,
        "threads": [], "threadsUnreadable": false, "threadsPartial": false,
        "reviewTotal": 0, "reviewUnreadable": false
    })
}

/// marks:list —— 全库划线总表（按文档分组，mtime 降序）
#[tauri::command]
pub fn marks_list(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let library_id = a.get("libraryId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let lib = match resolve_lib(&app, &library_id) {
        Some(l) => l,
        None => return ok(mk_empty_data("还没有打开任何库")),
    };
    if mk_is_single_lib(&lib) {
        return ok(mk_empty_data("单文件库不做跨文档划线聚合"));
    }
    let lib_path = lib.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let kw = a
        .get("kw")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(60)
        .collect::<String>();
    let limit = mk_clamp_limit(a.get("limit").and_then(|v| v.as_f64()));
    // v3.45.0 按色筛选（与 marks/index.js mkNormColor 同口径）：""=全部 / rgbop / none
    let color = mk_norm_color(a.get("color").and_then(|v| v.as_str()));
    if lib_path.is_empty() {
        return fail(E_NO_LIB, "库路径为空");
    }
    let mut files: Vec<DocMeta> = Vec::new();
    walk_docs(Path::new(&lib_path), "", 0, &mut files);
    // 排序：mtime 降序，同 mtime 按 rel 升序（与 JS mkSortDocs 一致）
    files.sort_by(|x, y| {
        y.mtime
            .partial_cmp(&x.mtime)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| x.rel.cmp(&y.rel))
    });
    let file_total = files.len();
    let scanned = file_total.min(MK_MAX_FILES);
    let mut total = 0usize;
    let mut skipped_big = 0usize;
    let mut truncated = false;
    let mut docs: Vec<Value> = Vec::new();
    // v3.46.0：账本读取一次 + 今日日期；扫描中 upsert，扫描后按需原子写回
    let today = mk_today_ymd();
    let (mut ledger, ledger_unreadable) = mk_read_ledger(&lib_path);
    let mut ledger_dirty = false;
    // v3.49.0：批注一次读入（与账本同目录、同一把 key）；坏 JSON 如实上报但不拖垮面板
    let (notes, notes_unreadable) = mk_read_notes(&lib_path);
    // v3.52.0：收藏线索一次读入；seen 记本次扫描真见到的 key（算「还在库里几条」用）
    let (threads, threads_unreadable) = mk_read_threads(&lib_path);
    // v3.54.0：回看账一次读入（只读；写发生在 marks_review_set）
    let (review, review_unreadable) = mk_read_review(&lib_path);
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for f in files.iter().take(scanned) {
        if total >= MK_MAX_MARKS {
            truncated = true;
            break;
        }
        if f.size > MK_MAX_DOC_BYTES {
            skipped_big += 1;
            continue;
        }
        let text = match fs::read_to_string(&f.abs) {
            Ok(t) => t,
            Err(_) => {
                skipped_big += 1;
                continue;
            }
        };
        let (marks, doc_trunc) = mk_collect(&text);
        if doc_trunc {
            truncated = true;
        }
        // 记账在关键词/颜色过滤之前：筛色与搜索不能影响账本完整性（与 JS 侧同位同序）
        for m in marks.iter() {
            let key = mk_ledger_key(&f.rel, &m.quote);
            if mk_ledger_upsert(&mut ledger, &key, &today, &m.color) {
                ledger_dirty = true;
            }
            seen.insert(key); // v3.52.0：本次真在库里见到的（历史账本里删掉的划线不该算「还在」）
        }
        let mut kept: Vec<&DocMark> = marks.iter().collect();
        if !kw.is_empty() {
            kept = kept
                .into_iter()
                .filter(|m| {
                    mk_hit_kw(&m.quote, &kw)
                        || mk_hit_kw(&m.before, &kw)
                        || mk_hit_kw(&m.after, &kw)
                        // v3.49.0：自己的批注也是检索对象（搜「我当时怎么想的」）
                        || mk_note_entry(notes.get(&mk_ledger_key(&f.rel, &m.quote)))
                            .map(|e| mk_hit_kw(&e.0, &kw))
                            .unwrap_or(false)
                        || mk_hit_kw(&f.title, &kw)
                        || mk_hit_kw(&f.rel, &kw)
                })
                .collect();
        }
        // v3.45.0 按色筛选：在提取后、上限裁剪前过滤（与 JS 同位同序）
        if !color.is_empty() {
            kept = kept
                .into_iter()
                .filter(|m| if color == "none" { m.color.is_empty() } else { m.color == color })
                .collect();
        }
        if kept.is_empty() {
            continue;
        }
        let room = MK_MAX_MARKS - total;
        if kept.len() > room {
            kept.truncate(room);
            truncated = true;
        }
        total += kept.len();
        let marks_json: Vec<Value> = kept
            .iter()
            .map(|m| {
                let e = mk_ledger_entry(ledger.get(&mk_ledger_key(&f.rel, &m.quote)));
                let (first, age) = match e {
                    Some((f0, _l, _c)) => {
                        let age = mk_day_diff(&f0, &today);
                        (f0, age)
                    }
                    None => (String::new(), -1i64),
                };
                let (note_text, note_date) = mk_note_entry(notes.get(&mk_ledger_key(&f.rel, &m.quote)))
                    .map(|e| (e.0, e.1))
                    .unwrap_or((String::new(), String::new()));
                // v3.54.0 回看账：上次回看日 + 次数（没回看过 → "" / 0）
                let (rv, rc) = mk_review_entry(review.get(&mk_ledger_key(&f.rel, &m.quote)))
                    .map(|e| (e.0, e.1))
                    .unwrap_or((String::new(), 0u64));
                json!({
                    "quote": m.quote, "color": m.color, "before": m.before, "after": m.after,
                    "lineNo": m.line_no, "idx": m.idx,
                    "first": first, "age": age,
                    "note": note_text, "noteDate": note_date,
                    "rv": rv, "rc": rc
                })
            })
            .collect();
        docs.push(json!({
            "rel": f.rel,
            "title": f.title,
            "date": f.date,
            "mtime": f.mtime.round() as i64,
            "marks": marks_json
        }));
    }
    // 账本落盘：只有变化才写（同一天重复搜索/筛色不写盘）；失败只打日志，不影响本次返回
    let mut ledger_capped = false;
    if ledger_dirty {
        let (pruned, capped) = mk_ledger_prune(ledger.clone(), MK_LEDGER_MAX);
        ledger_capped = capped;
        if let Err(err) = mk_write_ledger(&lib_path, &pruned, &today) {
            eprintln!("marks:list 账本落盘失败（划线年轮不可用，划线库本身不受影响）: {}", err);
        }
        ledger = pruned;
    }
    // limit 裁剪：按文档顺序保留，超出即止（与 JS mkTrimDocs 一致）
    let mut trimmed: Vec<Value> = Vec::new();
    let mut left = limit;
    for d in docs.into_iter() {
        if left == 0 {
            break;
        }
        let ms = d.get("marks").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        if ms.is_empty() {
            continue;
        }
        let take: Vec<Value> = ms.into_iter().take(left).collect();
        left -= take.len();
        let mut nd = d.clone();
        nd["marks"] = json!(take);
        trimmed.push(nd);
    }
    let shown: usize = trimmed
        .iter()
        .map(|d| d.get("marks").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0))
        .sum();
    let doc_count = trimmed.len();
    let (led_total, led_new, led_first, led_ws) = mk_ledger_stats(&ledger, &today);
    ok(json!({
        "docs": trimmed,
        "total": shown,
        "docCount": doc_count,
        "matched": total,
        "scanned": scanned,
        "fileTotal": file_total,
        "skippedBig": skipped_big,
        "truncated": truncated || shown < total,
        "limit": limit,
        "message": "",
        "ledger": {
            "total": led_total,
            "newThisWeek": led_new,
            "firstDay": led_first,
            "today": today,
            "weekStart": led_ws,
            "capped": ledger_capped,
            "unreadable": ledger_unreadable
        },
        "noteTotal": mk_note_count(&notes),
        "notesUnreadable": notes_unreadable,
        // v3.52.0 线索收藏：列表 + alive（按本次扫描真见到的算）+ 扫描截断时如实标 partial
        "threads": mk_thread_list(&threads, &seen, &kw),
        "threadsUnreadable": threads_unreadable,
        "threadsPartial": truncated || shown < total,
        // v3.54.0 回看账：回看过几条 + 坏文件如实上报
        "reviewTotal": mk_review_count(&review),
        "reviewUnreadable": review_unreadable
    }))
}

/// marks:noteSet —— v3.49.0 划线批注（空 note = 删除那一条）
/// 只写 `<lib>/.glean-marks/notes.json`（tmp + rename 原子替换），**正文一个字都不改**。
#[tauri::command]
pub fn marks_note_set(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let library_id = a.get("libraryId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let lib = match resolve_lib(&app, &library_id) {
        Some(l) => l,
        None => return fail(E_NO_LIB, "还没有打开任何库"),
    };
    if mk_is_single_lib(&lib) {
        return fail(E_NO_LIB, "单文件库不支持划线批注");
    }
    let lib_path = lib.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if lib_path.is_empty() {
        return fail(E_NO_LIB, "库路径为空");
    }
    let rel = a.get("rel").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    // quote 必须过与列表同一条规范化（折叠空白 + 200 字截断）：否则同一句会算出两把 key、批注挂不上
    let quote = mk_strip_quote(a.get("quote").and_then(|v| v.as_str()).unwrap_or(""));
    if rel.is_empty() || quote.is_empty() {
        return fail(E_NO_LIB, "缺少划线位置（rel/quote）");
    }
    if rel.contains("..") || rel.contains('\u{0}') || Path::new(&rel).is_absolute() {
        return fail(E_IO, "路径越界，已拒绝");
    }
    let today = mk_today_ymd();
    let (mut items, unreadable) = mk_read_notes(&lib_path);
    let note = a.get("note").and_then(|v| v.as_str()).unwrap_or("");
    let (changed, deleted, text) = mk_note_set(&mut items, &mk_ledger_key(&rel, &quote), note, &today);
    if changed {
        let (pruned, _capped) = mk_note_prune(items.clone(), MK_NOTE_ENTRIES_MAX);
        if let Err(err) = mk_write_notes(&lib_path, &pruned, &today) {
            eprintln!("marks:noteSet 落盘失败（批注没存上，正文不受影响）: {}", err);
            return fail(E_IO, "本地写入失败（批注没存上）");
        }
        items = pruned;
    }
    ok(json!({
        "note": text,
        "noteDate": if text.is_empty() { String::new() } else { today.clone() },
        "noteTotal": mk_note_count(&items),
        "saved": changed,
        "deleted": deleted,
        "max": MK_NOTE_MAX,
        "unreadable": unreadable
    }))
}

/// marks:threadSet —— v3.52.0 线索沉淀（op=save 收藏/更新/改名，op=del 取消收藏）
/// 只写 `<lib>/.glean-marks/threads.json`（tmp + rename 原子替换），**正文一个字都不改**。
#[tauri::command]
pub fn marks_thread_set(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let library_id = a.get("libraryId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let lib = match resolve_lib(&app, &library_id) {
        Some(l) => l,
        None => return fail(E_NO_LIB, "还没有打开任何库"),
    };
    if mk_is_single_lib(&lib) {
        return fail(E_NO_LIB, "单文件库不支持收藏线索");
    }
    let lib_path = lib.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if lib_path.is_empty() {
        return fail(E_NO_LIB, "库路径为空");
    }
    let term = mk_thread_term(a.get("term").and_then(|v| v.as_str()).unwrap_or(""));
    if term.is_empty() {
        return fail(E_NO_LIB, "缺少线索词");
    }
    let op = if a.get("op").and_then(|v| v.as_str()) == Some("del") { "del" } else { "save" };
    if op == "save" {
        if let Some(r) = a.get("rows") {
            if !r.is_array() {
                return fail(E_NO_LIB, "条目必须是数组");
            }
        }
    }
    let today = mk_today_ymd();
    let (mut items, unreadable) = mk_read_threads(&lib_path);
    let mut out_op_saved = 0usize;
    let mut out_cut = false;
    let mut out_changed = false;
    let mut out_created = false;
    let mut out_deleted = false;
    let (id, title) = if op == "del" {
        let (changed, deleted, id) = mk_thread_del(&mut items, &term);
        out_changed = changed;
        out_deleted = deleted;
        (id, String::new())
    } else {
        let (changed, created, id, _w, title, saved, cut) =
            mk_thread_save(&mut items, &term, a.get("title").and_then(|v| v.as_str()), a.get("rows"), &today);
        out_changed = changed;
        out_created = created;
        out_op_saved = saved;
        out_cut = cut;
        (id, title)
    };
    if out_changed {
        let (pruned, _capped) = mk_thread_prune(items.clone(), MK_THREAD_MAX);
        if let Err(err) = mk_write_threads(&lib_path, &pruned, &today) {
            eprintln!("marks:threadSet 落盘失败（收藏没存上，正文不受影响）: {}", err);
            return fail(E_IO, "本地写入失败（收藏没存上）");
        }
        items = pruned;
    }
    ok(json!({
        "op": op,
        "id": id,
        "term": term,
        "title": title,
        "saved": out_op_saved,
        "cut": out_cut,
        "changed": out_changed,
        "created": out_created,
        "deleted": out_deleted,
        "total": items.len(),
        "max": MK_THREAD_MAX,
        "rowsMax": MK_THREAD_ROWS_MAX,
        "unreadable": unreadable
    }))
}

/// marks:reviewSet —— v3.54.0 回看账（漫游把「这次真显示给你看的」批量上报）
/// 只写 `<lib>/.glean-marks/review.json`（tmp + rename 原子替换），**正文一个字都不改**；
/// 不碰「忆」的 box/due——它是回看账，不是复习课程表。
#[tauri::command]
pub fn marks_review_set(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let library_id = a.get("libraryId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let lib = match resolve_lib(&app, &library_id) {
        Some(l) => l,
        None => return fail(E_NO_LIB, "还没有打开任何库"),
    };
    if mk_is_single_lib(&lib) {
        return fail(E_NO_LIB, "单文件库不做回看记账");
    }
    let lib_path = lib.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if lib_path.is_empty() {
        return fail(E_NO_LIB, "库路径为空");
    }
    let today = mk_today_ymd();
    let (mut items, unreadable) = mk_read_review(&lib_path);
    let src = a.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let batch = src.len().min(MK_REVIEW_BATCH_MAX);
    let mut marked = 0usize;
    let mut dropped = 0usize;
    for r in src.iter().take(batch) {
        let (rel, quote_raw) = if let Some(arr) = r.as_array() {
            (
                arr.first().and_then(|v| v.as_str()).unwrap_or("").to_string(),
                arr.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string(),
            )
        } else {
            (
                r.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                r.get("quote").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            )
        };
        let rel = rel.trim().to_string();
        // quote 过与列表同一条规范化（折叠空白 + 200 字截断）：否则同一句算出两把 key、账对不上
        let quote = mk_strip_quote(&quote_raw);
        if rel.is_empty() || quote.is_empty() {
            dropped += 1;
            continue;
        }
        if rel.contains("..") || rel.contains('\u{0}') || Path::new(&rel).is_absolute() {
            dropped += 1;
            continue;
        }
        let key = mk_ledger_key(&rel, &quote);
        let (changed, _c, _d) = mk_review_seen(&mut items, &key, &today);
        if changed {
            marked += 1;
        }
    }
    if marked > 0 {
        let (pruned, _capped) = mk_review_prune(items.clone(), MK_REVIEW_MAX);
        if let Err(err) = mk_write_review(&lib_path, &pruned, &today) {
            eprintln!("marks:reviewSet 落盘失败（回看账没记上，漫游照常）: {}", err);
            return fail(E_IO, "本地写入失败（回看账没记上）");
        }
        items = pruned;
    }
    ok(json!({
        "marked": marked,
        "dropped": dropped,
        "total": mk_review_count(&items),
        "capped": src.len() > batch,
        "batchMax": MK_REVIEW_BATCH_MAX,
        "unreadable": unreadable
    }))
}

/// 供 commands.rs 与外部调用的一致性校验用（本命令无额外分支）
#[allow(dead_code)]
pub fn marks_channel_name() -> &'static str {
    "marks:list"
}

#[cfg(test)]
mod tests {
    use super::*;

    fn quotes(text: &str) -> Vec<String> {
        mk_collect(text).0.into_iter().map(|m| m.quote).collect()
    }

    #[test]
    fn mk_basic_two_marks_same_line() {
        let q = quotes("正文有 ==第一处划线== 和 ==第二处==。");
        assert_eq!(q, vec!["第一处划线", "第二处"]);
    }

    #[test]
    fn mk_edge_guards() {
        // `== 空格 ==` 不成立；`a == b` 不成立；跨行不成立
        let q = quotes("a == b 不算\n== 空 ==\n==跨行\n不匹配==");
        assert!(q.is_empty(), "护栏失效: {:?}", q);
    }

    #[test]
    fn mk_fence_and_inline_code_skipped() {
        let text = "```\n==围栏里不算==\n```\n行内 `==不该算==` 之后 ==该算==";
        assert_eq!(quotes(text), vec!["该算"]);
    }

    #[test]
    fn mk_frontmatter_skipped() {
        let text = "---\ntitle: ==不算==\n---\n正文 ==算==";
        assert_eq!(quotes(text), vec!["算"]);
    }

    #[test]
    fn mk_quote_collapses_whitespace_and_truncates() {
        assert_eq!(mk_strip_quote("  多   空白\n文本  "), "多 空白 文本");
        let long = "字".repeat(300);
        let s = mk_strip_quote(&long);
        assert_eq!(mk_u16_len(&s), MK_QUOTE_MAX);
        assert!(s.ends_with('\u{2026}'));
    }

    #[test]
    fn mk_per_doc_cap_sets_truncated() {
        let mut text = String::new();
        for i in 0..205 {
            text.push_str(&format!("行{} ==划{}==\n", i, i));
        }
        let (marks, truncated) = mk_collect(&text);
        assert_eq!(marks.len(), MK_MAX_PER_DOC);
        assert!(truncated);
    }

    #[test]
    fn mk_context_window_kept() {
        let line = "前面一句话在这里然后 ==重点== 后面还有一句话在";
        let m = &mk_marks_in_line(line)[0];
        assert_eq!(m.before, "前面一句话在这里然后 ");
        assert_eq!(m.after, " 后面还有一句话在");
    }

    #[test]
    fn mk_limit_clamp() {
        assert_eq!(mk_clamp_limit(None), MK_LIMIT_DEFAULT);
        assert_eq!(mk_clamp_limit(Some(0.0)), MK_LIMIT_DEFAULT);
        assert_eq!(mk_clamp_limit(Some(99999.0)), MK_LIMIT_MAX);
        assert_eq!(mk_clamp_limit(Some(5.4)), 5);
    }

    #[test]
    fn mk_inline_mask_same_length() {
        let s = "前 `code` 后";
        let m = mk_mask_inline_code(s);
        assert_eq!(m.chars().count(), s.chars().count());
        assert!(m.contains("     "));
    }

    #[test]
    fn mk_kw_case_insensitive() {
        assert!(mk_hit_kw("Hello World", "hello"));
        assert!(!mk_hit_kw("Hello", "zzz"));
        assert!(mk_hit_kw("anything", ""));
    }

    /// 双端同口径锚点：与 _check_v3390_marks.js 共用同一份 fixture 期望（改一处即双端红）。
    /// ★ 第 4 条 `== 不算；` 不是笔误：`====` 在渲染层 tokenizer 里同样会吐出这个 token
    ///   （`(?!==)` 只挡紧随其后的 `==`），划线库与正文必须一致，宁可难看也不能「库里有、正文没渲染」。
    #[test]
    fn mk_parity_with_electron_fixture() {
        let text = r#"---
title: 测试
---
# 标题 ==标题里的高亮==

正文有 ==第一处划线== 和 ==第二处 划线==。
普通比较 a == b 不算；==== 不算；== 空 == 不算。
行内代码 `==不该算==` 之后 ==该算==。
```
==围栏里不算==
```
==跨行不匹配
=="#;
        assert_eq!(
            quotes(text),
            vec!["标题里的高亮", "第一处划线", "第二处 划线", "== 不算；", "该算"]
        );
    }

    /// v3.44.0 多色高亮：色标只认 [rgbop] + 空格；已知色标剥掉、未知整段保留（零数据丢失）。
    #[test]
    fn mk_color_sigil_rules() {
        let (ms, _) = mk_collect("红 ==!r 重要== 绿 ==!g 已做== 蓝 ==!b 疑问== 橙 ==!o 待办== 紫 ==!p 灵感==");
        let got: Vec<(String, String)> = ms.iter().map(|m| (m.quote.clone(), m.color.clone())).collect();
        assert_eq!(
            got,
            vec![
                ("重要".to_string(), "r".to_string()),
                ("已做".to_string(), "g".to_string()),
                ("疑问".to_string(), "b".to_string()),
                ("待办".to_string(), "o".to_string()),
                ("灵感".to_string(), "p".to_string()),
            ]
        );
        // 默认式不受影响
        let (ms2, _) = mk_collect("普通 ==默认黄==");
        assert_eq!(ms2[0].color, "");
        assert_eq!(ms2[0].quote, "默认黄");
        // 未知色标 / 缺空格 → 整段当文字（与渲染端默认式同口径）
        let (ms3, _) = mk_collect("未知 ==!x 保留== 缺空格 ==!r不剥==");
        assert_eq!(ms3[0].quote, "!x 保留");
        assert_eq!(ms3[0].color, "");
        assert_eq!(ms3[1].quote, "!r不剥");
        assert_eq!(ms3[1].color, "");
        // 围栏里的彩色不算
        let (ms4, _) = mk_collect("```\n==!r 不算==\n```\n==!b 算==");
        assert_eq!(ms4.len(), 1);
        assert_eq!(ms4[0].color, "b");
    }

    /// v3.44.0 双端同口径锚点：marks:list JSON 带 color 字段（与 Electron marks/index.js 同形状）。
    #[test]
    fn mk_color_json_shape() {
        let (ms, _) = mk_collect("==!r 重要==");
        assert_eq!(ms[0].color, "r");
        assert_eq!(ms[0].quote, "重要");
    }

    /// v3.45.0 color 入参归一：rgbop 原样 / none / 其他值夹成 ""（与 JS mkNormColor 逐条对齐）。
    #[test]
    fn mk_color_norm_param() {
        assert_eq!(mk_norm_color(Some("r")), "r");
        assert_eq!(mk_norm_color(Some("p")), "p");
        assert_eq!(mk_norm_color(Some("none")), "none");
        assert_eq!(mk_norm_color(Some("x")), ""); // 非法色标 → 全部（不猜不报错）
        assert_eq!(mk_norm_color(Some("")), "");
        assert_eq!(mk_norm_color(None), "");
        assert_eq!(mk_norm_color(Some(" R ")), ""); // 大写/带空白不认（与 JS /^[rgbop]$/ 同口径）
    }

    /// v3.45.0 按色筛选 + none 只看默认（与 Electron 门禁同一 fixture 期望）。
    #[test]
    fn mk_color_filter_marks() {
        let text = "==!r 重要==\n普通 ==随手==\n==!p 灵感==\n==!r 又一条重要==\n";
        let (ms, _) = mk_collect(text);
        assert_eq!(ms.len(), 4);
        let pick = |c: Option<&str>| -> Vec<String> {
            let color = mk_norm_color(c);
            ms.iter()
                .filter(|m| if color.is_empty() {
                    true // ""=全部，不过滤（与 marks_list 真口径一致）
                } else if color == "none" {
                    m.color.is_empty()
                } else {
                    m.color == color
                })
                .map(|m| m.quote.clone())
                .collect()
        };
        assert_eq!(pick(Some("r")), vec!["重要", "又一条重要"]);
        assert_eq!(pick(Some("p")), vec!["灵感"]);
        assert_eq!(pick(Some("none")), vec!["随手"]);
        assert_eq!(pick(Some("")), vec!["重要", "随手", "灵感", "又一条重要"]); // 全部
        assert_eq!(pick(Some("x")), vec!["重要", "随手", "灵感", "又一条重要"]); // 非法值夹成全部
        assert_eq!(pick(Some("g")), Vec::<String>::new()); // 该色不存在 → 空列表
    }

    // ---------- v3.46.0 划线年轮（时间账）----------

    /// key 与 Electron mkLedgerKey 同一向量（中文走 UTF-16 单元，跨语言必须逐字相等）
    #[test]
    fn mk_ledger_key_matches_electron_vector() {
        assert_eq!(mk_ledger_key("a.md", "你好世界"), "1c8wbu4");
        assert_eq!(mk_ledger_key("a.md", "你好世界"), mk_ledger_key("a.md", "你好世界"));
        assert_ne!(mk_ledger_key("a.md", "你好世界"), mk_ledger_key("b.md", "你好世界"));
        // 空 rel / 空 quote 也不 panic（坏输入当一条独立 key）
        assert!(!mk_ledger_key("", "").is_empty());
    }

    #[test]
    fn mk_ledger_entry_normalizes() {
        assert!(mk_ledger_entry(None).is_none());
        assert!(mk_ledger_entry(Some(&json!("x"))).is_none());
        assert!(mk_ledger_entry(Some(&json!(["2026-13-40", "2026-11-17", "r"]))).is_none()); // 非法日期
        assert_eq!(
            mk_ledger_entry(Some(&json!(["2026-11-01", "2026-11-17", "r"]))),
            Some(("2026-11-01".to_string(), "2026-11-17".to_string(), "r".to_string()))
        );
        // last 早于 first → 夹回 first（坏数据不制造「未来」）
        assert_eq!(
            mk_ledger_entry(Some(&json!(["2026-11-10", "2026-11-01", ""]))),
            Some(("2026-11-10".to_string(), "2026-11-10".to_string(), "".to_string()))
        );
        // 非法色夹空
        assert_eq!(
            mk_ledger_entry(Some(&json!(["2026-11-10", "2026-11-17", "R"]))),
            Some(("2026-11-10".to_string(), "2026-11-17".to_string(), "".to_string()))
        );
    }

    #[test]
    fn mk_ledger_upsert_keeps_first_flushes_last() {
        let mut items = serde_json::Map::new();
        assert!(mk_ledger_upsert(&mut items, "k1", "2026-11-01", "r")); // 新条目 → 变化
        assert!(!mk_ledger_upsert(&mut items, "k1", "2026-11-01", "r")); // 同天同色 → 不变（不写盘）
        assert!(mk_ledger_upsert(&mut items, "k1", "2026-11-01", "g")); // 改色 → 变化
        assert!(mk_ledger_upsert(&mut items, "k1", "2026-11-17", "g")); // 跨天 → 变化
        assert_eq!(items.get("k1"), Some(&json!(["2026-11-01", "2026-11-17", "g"])));
        // 非法色不污染账本
        assert!(mk_ledger_upsert(&mut items, "k2", "2026-11-17", "z"));
        assert_eq!(items.get("k2"), Some(&json!(["2026-11-17", "2026-11-17", ""])));
    }

    #[test]
    fn mk_ledger_prune_drops_oldest() {
        let mut items = serde_json::Map::new();
        items.insert("old".into(), json!(["2026-01-01", "2026-01-01", ""]));
        items.insert("mid".into(), json!(["2026-06-01", "2026-06-01", ""]));
        items.insert("new".into(), json!(["2026-11-17", "2026-11-17", ""]));
        let (kept, capped) = mk_ledger_prune(items, 2);
        assert!(capped);
        assert_eq!(kept.len(), 2);
        assert!(kept.contains_key("mid") && kept.contains_key("new"));
        // 未超上限不裁剪
        let (same, capped2) = mk_ledger_prune(kept, 5);
        assert!(!capped2);
        assert_eq!(same.len(), 2);
    }

    #[test]
    fn mk_week_start_is_monday() {
        assert_eq!(mk_week_start("2026-11-17"), "2026-11-16"); // 周二 → 周一
        assert_eq!(mk_week_start("2026-11-16"), "2026-11-16"); // 周一 → 自身
        assert_eq!(mk_week_start("2026-11-15"), "2026-11-09"); // 周日 → 上周一
        assert_eq!(mk_week_start("bad"), "");
    }

    #[test]
    fn mk_day_diff_and_stats() {
        assert_eq!(mk_day_diff("2026-11-10", "2026-11-17"), 7);
        assert_eq!(mk_day_diff("bad", "2026-11-17"), -1);
        let mut items = serde_json::Map::new();
        items.insert("a".into(), json!(["2026-11-01", "2026-11-01", ""]));
        items.insert("b".into(), json!(["2026-11-17", "2026-11-17", "r"]));
        let (total, neww, first_day, ws) = mk_ledger_stats(&items, "2026-11-17");
        assert_eq!((total, neww), (2, 1));
        assert_eq!(first_day, "2026-11-01");
        assert_eq!(ws, "2026-11-16");
    }

    #[test]
    fn mk_note_norm_normalizes_like_js() {
        // CRLF 归一 + 去行尾空白 + 去首尾空行 + 首行前导空白
        assert_eq!(mk_note_norm("  第一行\r\n第二行  \r\n\r\n"), "第一行\n第二行");
        // 空白批注 = 空（等价删除）
        assert_eq!(mk_note_norm("   \n\t\n"), "");
        // 1000 UTF-16 单元截断（中文每字 1 单元）
        let long = "字".repeat(1200);
        assert_eq!(mk_u16_len(&mk_note_norm(&long)), MK_NOTE_MAX);
    }

    #[test]
    fn mk_note_set_upsert_delete_and_noop() {
        let mut items = serde_json::Map::new();
        let (changed, deleted, text) = mk_note_set(&mut items, "k", " 为什么划它 ", "2026-11-18");
        assert!(changed && !deleted);
        assert_eq!(text, "为什么划它");
        assert_eq!(items.get("k"), Some(&json!({ "n": "为什么划它", "d": "2026-11-18" })));
        // 同文本再写：不产生写盘
        let (changed2, _d2, _t2) = mk_note_set(&mut items, "k", "为什么划它", "2026-11-19");
        assert!(!changed2);
        // 空文本 = 删除
        let (changed3, deleted3, text3) = mk_note_set(&mut items, "k", "  ", "2026-11-19");
        assert!(changed3 && deleted3);
        assert!(text3.is_empty() && items.is_empty());
        // 本来就没有的 key 再删：不算变化
        let (changed4, deleted4, _t4) = mk_note_set(&mut items, "k", "", "2026-11-19");
        assert!(!changed4 && !deleted4);
    }

    #[test]
    fn mk_note_key_is_same_identity_as_ledger() {
        // 批注与时间账共用一把 key：同一条划线的时间与批注必须绑在同一个身份上
        let k = mk_ledger_key("a.md", "你好世界");
        assert_eq!(k, "1c8wbu4"); // 双端固定向量（与 JS 侧逐字同值）
        let mut items = serde_json::Map::new();
        mk_note_set(&mut items, &k, "批注", "2026-11-18");
        assert!(mk_note_entry(items.get(&k)).is_some());
    }

    #[test]
    fn mk_note_prune_and_count() {
        let mut items = serde_json::Map::new();
        items.insert("old".into(), json!({ "n": "旧的", "d": "2026-01-01" }));
        items.insert("new".into(), json!({ "n": "新的", "d": "2026-11-18" }));
        items.insert("bad".into(), json!({ "n": "   ", "d": "2026-11-18" })); // 坏条目：不计入条数
        assert_eq!(mk_note_count(&items), 2);
        let (kept, capped) = mk_note_prune(items, 1);
        assert!(capped);
        assert_eq!(kept.len(), 1);
        assert!(kept.contains_key("new")); // 按日期淘最旧
    }

    #[test]
    fn mk_notes_io_round_trip_and_self_heal() {
        let dir = std::env::temp_dir().join(format!("glean-note-{}", std::process::id()));
        let lib = dir.to_string_lossy().to_string();
        // 无文件 → 空账（不是错误）
        let (empty, bad0) = mk_read_notes(&lib);
        assert!(empty.is_empty() && !bad0);
        // 写一条 → 读回
        let mut items = serde_json::Map::new();
        items.insert("k".into(), json!({ "n": "测试批注", "d": "2026-11-18" }));
        mk_write_notes(&lib, &items, "2026-11-18").expect("写批注失败");
        let (back, bad1) = mk_read_notes(&lib);
        assert!(!bad1);
        assert_eq!(mk_note_entry(back.get("k")).map(|e| e.0), Some("测试批注".to_string()));
        // 坏 JSON → 如实上报 unreadable，且不 panic
        fs::write(mk_notes_file(&lib), b"{ not json").expect("写坏文件失败");
        let (broken, bad2) = mk_read_notes(&lib);
        assert!(broken.is_empty() && bad2);
        let _ = fs::remove_dir_all(&dir);
    }

    // ---------------- v3.52.0 线索沉淀 ----------------

    #[test]
    fn mk_thread_term_norm_and_hash_vector() {
        assert_eq!(mk_thread_term("  注意   力 "), "注意 力");
        assert_eq!(mk_thread_term("\n\t "), "");
        let long = "字".repeat(60);
        assert_eq!(mk_u16_len(&mk_thread_term(&long)), MK_THREAD_TEXT_MAX);
        // 与 JS mkThreadId('注意力') === 'h6fwio1' 逐字同值（门禁用同一固定向量）
        assert_eq!(mk_thread_id("注意力"), "h6fwio1");
        assert_eq!(mk_thread_id("  注意力 "), "h6fwio1");
        assert_eq!(mk_thread_title(Some("  "), "注意力"), "注意力");
        assert_eq!(mk_thread_title(Some("注意力机制与写作"), "注意力"), "注意力机制与写作");
    }

    #[test]
    fn mk_thread_rows_dedupe_and_guards() {
        let rows = json!([
            ["a.md", "人的注意力是有限的"],
            ["a.md", "人的注意力是有限的"],
            ["../bad.md", "越界"],
            ["C:/abs.md", "绝对路径"],
            ["", "没文件名"],
            ["b.md", "注意力经济的反面"]
        ]);
        let (out, cut, dropped) = mk_thread_rows(Some(&rows));
        assert_eq!(out.len(), 2, "去重+越界没挡住: {:?}", out);
        assert!(!cut);
        assert_eq!(dropped, 4);
        // 对象形态也吃
        let rows2 = json!([{ "rel": "c.md", "quote": "对象形态" }]);
        assert_eq!(mk_thread_rows(Some(&rows2)).0.len(), 1);
        // 上限
        let many: Vec<Value> = (0..70).map(|i| json!(["x.md", format!("q{}", i)])).collect();
        let (capped, cut2, _) = mk_thread_rows(Some(&json!(many)));
        assert_eq!(capped.len(), MK_THREAD_ROWS_MAX);
        assert!(cut2);
    }

    #[test]
    fn mk_thread_save_idempotent_keeps_created() {
        let mut items = serde_json::Map::new();
        let (changed, created, id, _w, title, saved, cut) = mk_thread_save(
            &mut items,
            "注意力",
            None,
            Some(&json!([["a.md", "句子一"], ["b.md", "句子二"]])),
            "2026-11-18",
        );
        assert!(changed && created && !cut);
        assert_eq!(saved, 2);
        assert_eq!(title, "注意力");
        assert_eq!(id, "h6fwio1");
        // 同内容再存：不算变化（不制造写盘）
        let (c2, cr2, _id2, _w2, _t2, _s2, _cut2) = mk_thread_save(
            &mut items,
            "注意力",
            None,
            Some(&json!([["a.md", "句子一"], ["b.md", "句子二"]])),
            "2026-11-18",
        );
        assert!(!c2 && !cr2);
        // 改标题 + 换条目：更新同一条，created 保留
        let (_c3, cr3, _id3, _w3, title3, saved3, _cut3) = mk_thread_save(
            &mut items,
            "注意力",
            Some("注意力机制与写作"),
            Some(&json!([["a.md", "句子一"]])),
            "2026-11-19",
        );
        assert!(!cr3);
        assert_eq!(title3, "注意力机制与写作");
        assert_eq!(saved3, 1);
        let e = mk_thread_entry(items.get("h6fwio1")).expect("条目丢了");
        assert_eq!(e.c, "2026-11-18");
        assert_eq!(e.u, "2026-11-19");
        // 空条目不清空已有收藏
        let (c4, _cr4, _id4, _w4, _t4, saved4, _cut4) =
            mk_thread_save(&mut items, "注意力", None, Some(&json!([])), "2026-11-20");
        assert!(!c4);
        assert_eq!(saved4, 1);
        assert_eq!(mk_thread_entry(items.get("h6fwio1")).map(|x| x.k.len()), Some(1));
        // 取消收藏
        let (c5, d5, _id5) = mk_thread_del(&mut items, "注意力");
        assert!(c5 && d5);
        assert!(items.is_empty());
        let (c6, d6, _id6) = mk_thread_del(&mut items, "注意力");
        assert!(!c6 && !d6, "本来就没有的再删：不算变化");
    }

    #[test]
    fn mk_thread_alive_and_prune() {
        let mut items = serde_json::Map::new();
        mk_thread_save(
            &mut items,
            "注意力",
            None,
            Some(&json!([["a.md", "在的"], ["b.md", "已删的"]])),
            "2026-11-18",
        );
        let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
        seen.insert(mk_ledger_key("a.md", "在的"));
        let list = mk_thread_list(&items, &seen, "");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].get("saved").and_then(|v| v.as_u64()), Some(2));
        assert_eq!(list[0].get("alive").and_then(|v| v.as_u64()), Some(1));
        // 裁剪方向：按 updated 淘最旧
        let mut box2 = serde_json::Map::new();
        for (term, day) in [("旧", "2026-01-01"), ("中", "2026-06-01"), ("新", "2026-11-18")] {
            mk_thread_save(&mut box2, term, None, Some(&json!([["a.md", "x"]])), day);
        }
        let (kept, capped) = mk_thread_prune(box2, 2);
        assert!(capped);
        assert_eq!(kept.len(), 2);
        assert!(kept.contains_key(&mk_thread_id("新")));
        assert!(!kept.contains_key(&mk_thread_id("旧")));
        // v3.53.0 收藏线索出口：kw 筛（词或标题命中，大小写不敏感；只筛卡不筛行）
        let mut box3 = serde_json::Map::new();
        mk_thread_save(&mut box3, "注意力", Some("注意力机制与写作"), Some(&json!([["a.md", "x"]])), "2026-11-18");
        mk_thread_save(&mut box3, "记忆", None, Some(&json!([["b.md", "y"]])), "2026-11-17");
        mk_thread_save(&mut box3, "flow", None, Some(&json!([["c.md", "z"]])), "2026-11-16");
        assert_eq!(mk_thread_list(&box3, &seen, "").len(), 3);
        let by_term = mk_thread_list(&box3, &seen, "注意力");
        assert_eq!(by_term.len(), 1);
        assert_eq!(by_term[0].get("term").and_then(|v| v.as_str()), Some("注意力"));
        assert_eq!(
            by_term[0].get("k").and_then(|v| v.as_array()).map(|a| a.len()),
            Some(1),
            "只筛卡不筛行：条目本体照发"
        );
        let by_title = mk_thread_list(&box3, &seen, "机制");
        assert_eq!(by_title.len(), 1);
        assert_eq!(by_title[0].get("term").and_then(|v| v.as_str()), Some("注意力"));
        assert!(mk_thread_list(&box3, &seen, "ZZZ").is_empty());
        assert_eq!(mk_thread_list(&box3, &seen, "FLOW").len(), 1, "大小写不敏感");
    }

    #[test]
    fn mk_threads_io_round_trip_and_self_heal() {
        let dir = std::env::temp_dir().join(format!("glean-thread-{}", std::process::id()));
        let lib = dir.to_string_lossy().to_string();
        let (empty, bad0) = mk_read_threads(&lib);
        assert!(empty.is_empty() && !bad0);
        let mut items = serde_json::Map::new();
        mk_thread_save(&mut items, "复利", Some("复利与耐心"), Some(&json!([["a.md", "复利难在忍住"]])), "2026-11-18");
        mk_write_threads(&lib, &items, "2026-11-18").expect("写收藏失败");
        let (back, bad1) = mk_read_threads(&lib);
        assert!(!bad1);
        let e = mk_thread_entry(back.get(&mk_thread_id("复利"))).expect("收藏读不回来");
        assert_eq!(e.t, "复利与耐心");
        assert_eq!(e.c, "2026-11-18");
        // 坏 JSON → 如实上报 unreadable，且不 panic
        fs::write(mk_threads_file(&lib), b"{ not json").expect("写坏文件失败");
        let (broken, bad2) = mk_read_threads(&lib);
        assert!(broken.is_empty() && bad2);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn mk_review_entry_normalizes() {
        assert!(mk_review_entry(Some(&json!(["bad", 3]))).is_none(), "坏日期当没有");
        assert!(mk_review_entry(Some(&json!("x"))).is_none(), "非数组当没有");
        assert_eq!(mk_review_entry(Some(&json!(["2026-11-19", 2]))), Some(("2026-11-19".to_string(), 2)));
        // 次数缺失/非法 → 1；负数也夹成 1
        assert_eq!(mk_review_entry(Some(&json!(["2026-11-19"]))), Some(("2026-11-19".to_string(), 1)));
        assert_eq!(mk_review_entry(Some(&json!(["2026-11-19", -5]))), Some(("2026-11-19".to_string(), 1)));
    }

    #[test]
    fn mk_review_seen_counts_and_keeps_first_seen_date() {
        let mut box3 = serde_json::Map::new();
        assert_eq!(mk_review_seen(&mut box3, "k1", "2026-11-19"), (true, 1, "2026-11-19".to_string()));
        assert_eq!(mk_review_seen(&mut box3, "k1", "2026-11-19").1, 2, "同一天重复看只加次数");
        assert_eq!(mk_review_seen(&mut box3, "k1", "2026-11-20"), (true, 3, "2026-11-20".to_string()));
        assert_eq!(mk_review_count(&box3), 1);
        // 空 key / 坏日期 → 不记（不制造无意义写盘）
        assert_eq!(mk_review_seen(&mut box3, "", "2026-11-20").0, false);
        assert_eq!(mk_review_seen(&mut box3, "k2", "bad").0, false);
    }

    #[test]
    fn mk_review_prune_drops_oldest() {
        let mut box3 = serde_json::Map::new();
        box3.insert("a".into(), json!(["2026-11-01", 1]));
        box3.insert("b".into(), json!(["2026-11-10", 1]));
        box3.insert("c".into(), json!(["2026-11-19", 1]));
        let (kept, capped) = mk_review_prune(box3, 2);
        assert!(capped);
        assert_eq!(kept.len(), 2);
        assert!(kept.contains_key("c") && kept.contains_key("b"), "淘最旧，留最近");
        assert!(!kept.contains_key("a"));
    }

    #[test]
    fn mk_review_io_round_trip_and_self_heal() {
        let dir = std::env::temp_dir().join(format!("glean-review-{}", std::process::id()));
        let lib = dir.to_string_lossy().to_string();
        let (empty, bad0) = mk_read_review(&lib);
        assert!(empty.is_empty() && !bad0, "没文件不是错误");
        let mut items = serde_json::Map::new();
        mk_review_seen(&mut items, "k1", "2026-11-19");
        mk_write_review(&lib, &items, "2026-11-19").expect("写回看账失败");
        let (back, bad1) = mk_read_review(&lib);
        assert!(!bad1);
        assert_eq!(mk_review_entry(back.get("k1")), Some(("2026-11-19".to_string(), 1)));
        fs::write(mk_review_file(&lib), b"{ not json").expect("写坏文件失败");
        let (broken, bad2) = mk_read_review(&lib);
        assert!(broken.is_empty() && bad2, "坏 JSON 自愈但不假装没有");
        let _ = fs::remove_dir_all(&dir);
    }
}
