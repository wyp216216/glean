// ============================================================================
// search_ranked.rs —— v3.34.0「相关度检索」Rust 侧唯一实现
//
// 与 Electron 侧 search/index.js **逐条对齐**（同一算法、同一常量、同一排序）：
//   分词 → 词频/文档频率 → idf → 字段权重（标题 2.5 / 路径 0.6）× 覆盖率折减
//   → 命中密度窗口片段（60 字窗口 + 两侧 24 字）→ 相关度降序。
//
// 为什么要双端各一份：Tauri 包里 Electron 主进程不存在，excerpts_search 由 commands.rs
//   直接实现；渲染层拿到的命中数组必须与 Electron 包**同形同序**，否则同一份数据两套体感。
//
// 入口：commands.rs::excerpts_search 在 args[0].ranked == true 且非 regex 时委托 rank_search。
// 纪律：本文件**不注册 #[tauri::command]**（通道仍是 excerpts_search，preload/桥零改动）。
// ============================================================================
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use unicode_normalization::UnicodeNormalization; // v3.99.2 检索归一化（NFKD/NFC，与 JS normForMatch 同表）

// ---------- 与 JS 常量逐条对齐（改动必须双端同改 + 门禁牙）----------
const MAX_TERMS: usize = 8;
const MAX_TERM_LEN: usize = 40;
const MAX_QUERY_LEN: usize = 200;
const MAX_DOC_BYTES: u64 = 2 * 1024 * 1024;
const MAX_DEPTH: usize = 8;
const WINDOW: usize = 60;
const EDGE: usize = 24;
const MAX_WINDOWS: usize = 3;
const TITLE_BONUS: f64 = 2.5;
const PATH_BONUS: f64 = 0.6;
const NEAR_WEIGHT: f64 = 0.35;
const COVERAGE_FLOOR: f64 = 0.6;
const DEFAULT_LIMIT: usize = 120;
const MAX_LIMIT: usize = 500;
const MAX_POS_PER_TERM: usize = 400;

const SYNONYM_GROUPS: &[&[&str]] = &[
    &["待办", "todo", "待办事项", "任务清单"],
    &["摘录", "摘抄", "引用", "高亮"],
    &["日记", "日志", "daily"],
    &["剪藏", "剪贴", "clip", "clipper"],
    &["笔记", "记录", "notes"],
    &["阅读", "读书", "reading"],
    &["会议", "meeting", "纪要"],
    &["计划", "规划", "roadmap", "里程碑"],
    &["模板", "template", "骨架"],
    &["标签", "tag", "分类"],
    &["同步", "备份", "sync", "backup"],
    &["统计", "报表", "stats", "图表"],
    &["灵感", "想法", "idea"],
    &["复盘", "回顾", "retro", "总结"],
    &["作者", "书籍", "book"],
    &["检索", "搜索", "查询", "search"],
];

fn skip_dir(name: &str) -> bool {
    matches!(
        name,
        "node_modules" | ".git" | ".workbuddy" | "$RECYCLE.BIN" | "投稿"
    )
}

fn is_doc(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown") || lower.ends_with(".txt")
}

/// 同组近义词（不含自身），最多 2 个 —— 与 JS synonymsOf 同序
fn synonyms_of(term: &str) -> Vec<String> {
    for g in SYNONYM_GROUPS {
        if g.iter().any(|x| *x == term) {
            let mut out: Vec<String> = Vec::new();
            for x in g.iter() {
                if *x != term && out.len() < 2 {
                    out.push((*x).to_string());
                }
            }
            return out;
        }
    }
    Vec::new()
}

/// v3.99.2（需求池 #18 第二小步）：匹配用归一化纯函数 —— 与 JS search/index.js normForMatch
/// 同表同语义（GUI 真源是 renderer.js v3.99.1 的同名函数，双源一致性由 _check_v3992 门禁钉）。
/// NFKD 折全角 + 拆音标 → 去 U+0300..=U+036F 组合记号 → NFC → to_lowercase → 特殊字母查表。
/// 只作用于**匹配键**——绝不回写原文 / 回显文本 / 行号定位（红线①）；正则查询不走此路（红线②）。
fn norm_for_match(s: &str) -> String {
    let t: String = s
        .nfkd()
        .filter(|c| !('\u{0300}'..='\u{036f}').contains(c))
        .collect::<String>()
        .nfc()
        .collect::<String>()
        .to_lowercase();
    let mut out = String::with_capacity(t.len());
    for c in t.chars() {
        match c {
            'ø' => out.push('o'),
            'ł' => out.push('l'),
            'đ' => out.push('d'),
            'ð' => out.push('d'),
            'ħ' => out.push('h'),
            'ı' => out.push('i'),
            'ß' => out.push_str("ss"),
            'æ' => out.push_str("ae"),
            'œ' => out.push_str("oe"),
            'þ' => out.push_str("th"),
            _ => out.push(c),
        }
    }
    out
}

/// 查询串 → 词项（保序、去重、截断）。切分：空白（含全角）+ 中英文逗号/顿号/分号。
fn tokenize(kw: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let normalized = kw.replace(['\u{3000}', ',', '，', '、', '；', ';'], " ");
    for part in normalized.split_whitespace() {
        // v3.99.2（需求池 #18 第二小步）：词项归一化取代裸 to_lowercase——全角折半 + 音标折叠
        //   后再匹配。只作用于匹配键；回显 / 行号 / snippet 仍走原文（红线①）。
        let folded = norm_for_match(
            part.trim_matches(|c| matches!(c, '"' | '\'' | '“' | '”' | '‘' | '’' | '「' | '」')),
        );
        let trimmed = folded.trim().to_string();
        if trimmed.is_empty() {
            continue;
        }
        let mut t: String = trimmed.chars().take(MAX_TERM_LEN).collect();
        if t.is_empty() {
            continue;
        }
        // 与 JS 同：截断后再兜一次 trim（防「前半截是空白」的畸形输入）
        if t.trim().is_empty() {
            continue;
        }
        if out.iter().any(|x| *x == t) {
            continue;
        }
        out.push(std::mem::take(&mut t));
        if out.len() >= MAX_TERMS {
            break;
        }
    }
    out
}

/// 位置 + 计数（非重叠，与 JS indexOf 推进 / str::matches 同语义）
fn occurrences(hay: &str, needle: &str, cap: usize) -> (usize, Vec<usize>) {
    if needle.is_empty() {
        return (0, Vec::new());
    }
    let mut pos = Vec::new();
    let mut count = 0usize;
    for (at, _) in hay.match_indices(needle) {
        count += 1;
        if pos.len() < cap {
            pos.push(at);
        }
        if count > 100000 {
            break; // 兜底：极端重复串不至于跑到天荒地老
        }
    }
    (count, pos)
}

fn floor_boundary(s: &str, mut i: usize) -> usize {
    if i >= s.len() {
        return s.len();
    }
    while i > 0 && !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}
fn ceil_boundary(s: &str, mut i: usize) -> usize {
    if i >= s.len() {
        return s.len();
    }
    while i < s.len() && !s.is_char_boundary(i) {
        i += 1;
    }
    i
}

fn squash(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut last_space = false;
    for c in s.chars() {
        if c.is_whitespace() {
            if !last_space {
                out.push(' ');
                last_space = true;
            }
        } else {
            out.push(c);
            last_space = false;
        }
    }
    out
}

fn line_of(text: &str, pos: usize) -> usize {
    let upto = floor_boundary(text, pos.min(text.len()));
    1 + text[..upto].bytes().filter(|b| *b == b'\n').count()
}

/// 命中密度最高的窗口（最多 max_n 段，互不重叠）—— 与 JS pickWindows 同算法
fn pick_windows(text: &str, hits: &[(usize, usize, usize)], max_n: usize) -> Vec<Value> {
    let mut pool: Vec<(usize, usize, usize)> = hits
        .iter()
        .cloned()
        .filter(|(p, l, _)| *l > 0 && *p < text.len())
        .collect();
    pool.sort_by_key(|h| h.0);
    let mut out: Vec<Value> = Vec::new();
    while out.len() < max_n && !pool.is_empty() {
        let mut best: Option<(usize, usize, i64)> = None;
        for i in 0..pool.len() {
            let mut seen: HashSet<usize> = HashSet::new();
            let mut j = i;
            while j < pool.len() && (pool[j].0 + pool[j].1).saturating_sub(pool[i].0) <= WINDOW {
                seen.insert(pool[j].2);
                j += 1;
            }
            let score = (seen.len() as i64) * 1000 + (j - i) as i64;
            if best.map(|b| score > b.2).unwrap_or(true) {
                best = Some((i, j, score));
            }
        }
        let (bi, bj, _) = match best {
            Some(b) => b,
            None => break,
        };
        if bj <= bi {
            break;
        }
        let first = pool[bi];
        let last = pool[bj - 1];
        let start = floor_boundary(text, first.0.saturating_sub(EDGE));
        let end = ceil_boundary(text, (last.0 + last.1 + EDGE).min(text.len()));
        let before_start = floor_boundary(text, start.saturating_sub(EDGE));
        let after_end = ceil_boundary(text, (end + EDGE).min(text.len()));
        out.push(json!({
            "line": line_of(text, first.0),
            "index": first.0,
            "length": (last.0 + last.1).saturating_sub(first.0),
            "text": squash(&text[start..end]),
            "before": squash(&text[before_start..start]),
            "after": squash(&text[end..after_end]),
        }));
        pool.drain(bi..bj);
    }
    out
}

pub(crate) struct DocMeta {
    pub(crate) rel: String,
    pub(crate) abs: PathBuf,
    pub(crate) size: u64,
    pub(crate) mtime: f64,
    pub(crate) date: String,
    pub(crate) title: String,
}

// v3.39.0（M5.60）：walk_docs 开放 pub(crate) —— marks_migrate.rs 的 marks_list 复用同一套
//   目录遍历（同 skip_dir / 同 is_doc / 同 MAX_DEPTH），不另写第二份扫描口径。
pub(crate) fn walk_docs(root: &Path, rel: &str, depth: usize, acc: &mut Vec<DocMeta>) {
    let dir = if rel.is_empty() {
        root.to_path_buf()
    } else {
        root.join(rel)
    };
    let entries = match fs::read_dir(&dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let child_rel = if rel.is_empty() {
            name.clone()
        } else {
            format!("{}/{}", rel, name)
        };
        let ft = match entry.file_type() {
            Ok(t) => t,
            Err(_) => continue,
        };
        if ft.is_dir() {
            if skip_dir(&name) {
                continue;
            }
            if depth + 1 <= MAX_DEPTH {
                walk_docs(root, &child_rel, depth + 1, acc);
            }
            continue;
        }
        if !is_doc(&name) {
            continue;
        }
        let abs = dir.join(&name);
        let meta = match fs::metadata(&abs) {
            Ok(m) => m,
            Err(_) => continue,
        };
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as f64)
            .unwrap_or(0.0);
        // 文件名约定 YYYY-MM-DD_标题.md（与 main.js parseFileName 同）
        let stem = name
            .trim_end_matches(".md")
            .trim_end_matches(".markdown")
            .trim_end_matches(".txt");
        let (date, title) = if name.to_lowercase().ends_with(".md") && stem.len() > 11 {
            let b = stem.as_bytes();
            let looks_date = b.len() > 10
                && b[4] == b'-'
                && b[7] == b'-'
                && b[10] == b'_'
                && b[..4].iter().all(|c| c.is_ascii_digit())
                && b[5..7].iter().all(|c| c.is_ascii_digit())
                && b[8..10].iter().all(|c| c.is_ascii_digit());
            if looks_date {
                (stem[..10].to_string(), stem[11..].to_string())
            } else {
                (String::new(), stem.to_string())
            }
        } else {
            (String::new(), stem.to_string())
        };
        acc.push(DocMeta {
            rel: child_rel,
            abs,
            size: meta.len(),
            mtime,
            date,
            title,
        });
    }
}

struct Row {
    doc: DocMeta,
    entries: Vec<(String, usize, bool, bool, usize, String)>, // (词, 正文字数, 标题命中, 路径命中, 近义字数, via)
    hits: Vec<(usize, usize, usize)>,
    exact_total: usize,
    raw: String,
    norm: String,
}

/// 相关度检索主入口（commands.rs 委托；参数与 JS ranked(root, {kw, limit}) 同）
pub fn rank_search(root: &str, kw: &str, limit: Option<usize>) -> Result<Value, String> {
    let q = kw.trim();
    if q.is_empty() {
        return Ok(json!([]));
    }
    if q.chars().count() > MAX_QUERY_LEN {
        return Err("BAD_QUERY: 关键词过长（上限 200 字符）".to_string());
    }
    let terms = tokenize(q);
    if terms.is_empty() {
        return Ok(json!([]));
    }
    let root_path = Path::new(root);
    if !root_path.exists() {
        return Ok(json!([]));
    }
    let mut limit = limit.unwrap_or(DEFAULT_LIMIT);
    if limit == 0 {
        limit = DEFAULT_LIMIT;
    }
    if limit > MAX_LIMIT {
        limit = MAX_LIMIT;
    }

    let mut docs: Vec<DocMeta> = Vec::new();
    walk_docs(root_path, "", 0, &mut docs);
    let n_docs = std::cmp::max(1, docs.len()) as f64;

    // ---------- 第一遍：逐篇计数 ----------
    let mut rows: Vec<Row> = Vec::new();
    for d in docs {
        if d.size > MAX_DOC_BYTES {
            continue;
        }
        let raw = match fs::read_to_string(&d.abs) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let norm = norm_for_match(&raw);
        let title_lower = norm_for_match(&d.title);
        let path_lower = norm_for_match(&d.rel);
        let mut entries: Vec<(String, usize, bool, bool, usize, String)> = Vec::new();
        let mut hits: Vec<(usize, usize, usize)> = Vec::new();
        let mut exact_total = 0usize;
        for (ti, t) in terms.iter().enumerate() {
            let (count, pos) = occurrences(&norm, t, MAX_POS_PER_TERM);
            let in_title = title_lower.contains(t.as_str());
            let in_path = path_lower.contains(t.as_str());
            if count > 0 {
                for p in &pos {
                    hits.push((*p, t.len(), ti));
                }
                exact_total += count;
            }
            if count > 0 || in_title || in_path {
                entries.push((t.clone(), count, in_title, in_path, 0, String::new()));
                continue;
            }
            let mut near_count = 0usize;
            let mut near_via = String::new();
            let mut near_pos: Vec<usize> = Vec::new();
            let mut near_len = 0usize;
            for syn in synonyms_of(t) {
                let syn_n = norm_for_match(&syn);
                let (sc, sp) = occurrences(&norm, &syn_n, MAX_POS_PER_TERM);
                if sc > near_count {
                    near_count = sc;
                    near_via = syn;
                    near_pos = sp;
                    near_len = syn_n.len();
                }
            }
            if near_count > 0 {
                for p in &near_pos {
                    hits.push((*p, near_len, ti));
                }
                entries.push((t.clone(), 0, false, false, near_count, near_via));
            }
        }
        if entries.is_empty() {
            continue;
        }
        rows.push(Row {
            doc: d,
            entries,
            hits,
            exact_total,
            raw,
            norm,
        });
    }

    // ---------- 文档频率（只看精确命中）----------
    let mut df = vec![0usize; terms.len()];
    for r in &rows {
        for e in &r.entries {
            if e.1 > 0 || e.2 || e.3 {
                if let Some(idx) = terms.iter().position(|t| *t == e.0) {
                    df[idx] += 1;
                }
            }
        }
    }
    let idf: Vec<f64> = (0..terms.len())
        .map(|i| (1.0 + n_docs / (1.0 + df[i] as f64)).ln())
        .collect();

    // ---------- 第二遍：打分 + 片段 ----------
    let mut out: Vec<Value> = Vec::new();
    for r in &rows {
        let mut score = 0.0f64;
        let mut matched = 0usize;
        let mut near_matched = 0usize;
        let mut term_hits: Vec<Value> = Vec::new();
        for e in &r.entries {
            let idx = terms.iter().position(|t| *t == e.0);
            let w = idx.map(|i| idf[i]).unwrap_or(2.0f64.ln());
            if e.1 > 0 || e.2 || e.3 {
                matched += 1;
                score += w * (1.0 + (1.0 + e.1 as f64).ln());
                if e.2 {
                    score += TITLE_BONUS * w;
                } else if e.3 {
                    score += PATH_BONUS * w;
                }
                term_hits.push(json!({ "t": e.0, "count": e.1, "near": false }));
            } else if e.4 > 0 {
                near_matched += 1;
                score += NEAR_WEIGHT * w * (1.0 + (1.0 + e.4 as f64).ln());
                term_hits.push(json!({ "t": e.0, "count": e.4, "near": true, "via": e.5 }));
            }
        }
        if score <= 0.0 {
            continue;
        }
        let coverage = if terms.is_empty() {
            0.0
        } else {
            matched as f64 / terms.len() as f64
        };
        score *= COVERAGE_FLOOR + (1.0 - COVERAGE_FLOOR) * coverage;
        // 片段切片优先用原文（大小写好看）；raw/norm 字符数不齐时退回 norm（索引安全优先，
        //   v3.99.2 起匹配键是归一化串——同一纪律：宁可退回也不错位）。
        //   ★ 按 chars().count() 比较（=JS 的 UTF-16 码元数口径，BMP 内一致），
        //     不能按字节比较：全角折半后字节差 3 倍会让 Rust 永远退回 norm、JS 却切原文，双端体感分叉。
        let slice_src: &str = if r.raw.chars().count() == r.norm.chars().count() {
            &r.raw
        } else {
            &r.norm
        };
        let snips = pick_windows(slice_src, &r.hits, MAX_WINDOWS);
        let first = snips.first().cloned().unwrap_or(Value::Null);
        let snippet = if first.is_null() {
            String::new()
        } else {
            format!(
                "{}{}{}",
                first["before"].as_str().unwrap_or(""),
                first["text"].as_str().unwrap_or(""),
                first["after"].as_str().unwrap_or("")
            )
            .trim()
            .to_string()
        };
        let rounded = (score * 100.0).round() / 100.0;
        out.push(json!({
            "file": r.doc.rel,
            "title": r.doc.title,
            "date": r.doc.date,
            "mtime": r.doc.mtime,
            "snippet": snippet,
            "matchCount": r.exact_total,
            "snippets": snips,
            "truncated": r.exact_total > MAX_WINDOWS,
            "score": rounded,
            "matched": matched,
            "nearMatched": near_matched,
            "termTotal": terms.len(),
            "termHits": term_hits,
        }));
    }

    out.sort_by(|a, b| {
        let sa = a["score"].as_f64().unwrap_or(0.0);
        let sb = b["score"].as_f64().unwrap_or(0.0);
        sb.partial_cmp(&sa)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(
                b["matched"]
                    .as_u64()
                    .unwrap_or(0)
                    .cmp(&a["matched"].as_u64().unwrap_or(0)),
            )
            .then(
                b["mtime"]
                    .as_f64()
                    .unwrap_or(0.0)
                    .partial_cmp(&a["mtime"].as_f64().unwrap_or(0.0))
                    .unwrap_or(std::cmp::Ordering::Equal),
            )
            .then_with(|| {
                a["file"]
                    .as_str()
                    .unwrap_or("")
                    .cmp(b["file"].as_str().unwrap_or(""))
            })
    });
    out.truncate(limit);
    Ok(Value::Array(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn t_tokenize_basic() {
        let t = tokenize("  阅读, 笔记;;readwise 「检索」 ");
        assert_eq!(t, vec!["阅读", "笔记", "readwise", "检索"]);
    }

    #[test]
    fn t_tokenize_dedupe_and_cap() {
        let t = tokenize("a a b c d e f g h i j");
        assert_eq!(t.len(), MAX_TERMS);
        assert_eq!(t[0], "a");
        assert_eq!(t[1], "b");
    }

    #[test]
    fn t_synonyms_both_directions() {
        assert!(synonyms_of("待办").iter().any(|x| x == "todo"));
        assert!(synonyms_of("todo").iter().any(|x| x == "待办"));
        assert!(synonyms_of("不存在的词").is_empty());
        assert!(synonyms_of("待办").len() <= 2);
    }

    #[test]
    fn t_occurrences_non_overlapping() {
        let (c, p) = occurrences("aaaa", "aa", 10);
        assert_eq!(c, 2);
        assert_eq!(p, vec![0, 2]);
    }

    #[test]
    fn t_pick_windows_prefers_density() {
        // ★ 字节口径：汉字 3 字节，「甲」×200 = 600 字节（首版按字符数当偏移，命中点落在字中间 → 假红）
        let text = "甲".repeat(200) + "阅读笔记" + &"乙".repeat(200);
        let start = 200 * 3;
        let hits = vec![(start, 6, 0), (start + 6, 6, 1)];
        let w = pick_windows(&text, &hits, 2);
        assert_eq!(w.len(), 1);
        assert_eq!(w[0]["line"].as_u64().unwrap(), 1);
        assert!(w[0]["text"].as_str().unwrap().contains("阅读笔记"));
    }

    #[test]
    fn t_pick_windows_utf8_boundary_safe() {
        // ±EDGE 落在汉字中间也不能 panic（v3.9.6 同族坑）
        let text = "汉".repeat(100);
        let hits = vec![(3 * 30, 3, 0)];
        let w = pick_windows(&text, &hits, 1);
        assert_eq!(w.len(), 1);
    }

    #[test]
    fn t_empty_and_long_query() {
        assert_eq!(rank_search("C:/definitely/missing", "  ", None).unwrap(), json!([]));
        let long = "长".repeat(MAX_QUERY_LEN + 1);
        assert!(rank_search("C:/definitely/missing", &long, None).is_err());
    }

    #[test]
    fn t_rank_multi_term_order() {
        // 临时库：A 两词都命中（标题含「阅读」）／B 只有一词命中
        let base = std::env::temp_dir().join(format!("glean-rank-rs-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        fs::write(
            base.join("2026-01-01_阅读方法.md"),
            "# 阅读方法\n\n读书要带着问题。笔记要写成卡片。\n",
        )
        .unwrap();
        fs::write(base.join("2026-02-02_杂记.md"), "# 杂记\n\n只有阅读两个字。\n").unwrap();
        let root = base.to_string_lossy().to_string();
        let v = rank_search(&root, "阅读 笔记", None).unwrap();
        let arr = v.as_array().unwrap();
        assert_eq!(arr.len(), 2);
        assert_eq!(arr[0]["file"].as_str().unwrap(), "2026-01-01_阅读方法.md");
        assert!(arr[0]["matched"].as_u64().unwrap() == 2);
        assert!(arr[0]["score"].as_f64().unwrap() > arr[1]["score"].as_f64().unwrap());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn t_rank_near_expansion_low_weight() {
        let base = std::env::temp_dir().join(format!("glean-rank-near-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        fs::write(base.join("2026-03-03_待办清单.md"), "# 待办清单\n\n- [ ] 写周报\n").unwrap();
        fs::write(base.join("2026-04-04_任务清单.md"), "# 任务清单\n\n任务清单三个字\n").unwrap();
        let root = base.to_string_lossy().to_string();
        let v = rank_search(&root, "任务清单", None).unwrap();
        let arr = v.as_array().unwrap();
        assert_eq!(arr.len(), 2);
        // 精确命中（标题含「任务清单」）必须排在近义扩展之前
        assert_eq!(arr[0]["file"].as_str().unwrap(), "2026-04-04_任务清单.md");
        assert_eq!(arr[1]["termHits"][0]["near"].as_bool().unwrap(), true);
        let _ = fs::remove_dir_all(&base);
    }

    // ---------- v3.99.2（需求池 #18 第二小步）norm_for_match 行为真跑 ----------
    #[test]
    fn t_v3992_norm_fullwidth_diacritics() {
        // 全角折半（字母/数字/括号）
        assert_eq!(norm_for_match("ＡＢＣ１２３（测试）"), "abc123(测试)");
        assert_eq!(norm_for_match("ＸＹＺ"), "xyz");
        // 音标折叠 + 特殊字母查表
        assert_eq!(norm_for_match("Café"), "cafe");
        assert_eq!(norm_for_match("Ø ß Æ Œ"), "o ss ae oe");
        // 恒等：普通 ASCII 不变
        assert_eq!(norm_for_match("hello 123"), "hello 123");
    }

    #[test]
    fn t_v3992_rank_norm_cross_hit() {
        // 端到端：文档写全角 ＡＢＣ，用半角 abc 能命中；snippet 回显仍是原文全角
        let base = std::env::temp_dir().join(format!("glean-rank-norm-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        fs::write(
            base.join("2026-12-04_全角文档.md"),
            "# ＡＢＣ 计划\n\n全文里有 ＸＹＺ 字样。\n",
        )
        .unwrap();
        let root = base.to_string_lossy().to_string();
        let v = rank_search(&root, "abc", None).unwrap();
        let arr = v.as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["matchCount"].as_u64().unwrap(), 1);
        assert!(arr[0]["snippet"].as_str().unwrap().contains("ＸＹＺ"));
        let _ = fs::remove_dir_all(&base);
    }
}
