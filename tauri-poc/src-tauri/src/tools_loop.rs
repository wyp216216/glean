// =====================================================================
// tools_loop.rs —— v3.21.0 工具循环；v3.22.0 审批链路 + 首个写工具（迁移第三批·下·上）
//
// 范围（诚实边界，与 PRD M5.40 / M5.41 一致）：
//   · v3.21.0：工具循环骨架 + 内建 5 只读工具（list_docs / search_notes / read_note /
//     recent_notes / list_diary），read 免审批。
//   · v3.22.0：审批链路全链落地（§7.2）——await 事件 / 渲染层审批弹层复用块 C /
//     ai:tool:approve + ai:tool:detail 两通道（tools_approval.rs）/ once-session-always
//     三档 / allowAppend 总闸 / 120s 超时 deny / 中止 deny；首个写工具 glean.append_diary
//     （sideEffect 'write'）随链可调用。其余写/联网/danger 工具**不下发**：模型看不到
//     = 调不到，比 advertised 了调不动诚实。
//   · 未知工具名（模型幻觉调用）：按 §7.2 口径回填错误文本，绝不炸轮。
//
// 共源（绝不手抄）：
//   wire 面取自 ai/tools-catalog.json 的 wireRead（只读集）+ wireWrite（v3.22.0：
//   append_diary 一只）—— tools/catalog-export.js 从 Electron 真实注册表 reg.toWireTools()
//   导出的运行时真值，Rust include_str 同一份文件。门禁重跑导出逐字节比对，漂移即红。
//
// 循环语义（与 Electron runAgentLoop 逐条对齐）：
//   ① assistant(tool_calls) 先入队，再回填 tool 消息（顺序错下一轮 400）；
//   ② ai:tool 事件五相 call/await/result/denied/aborted，载荷发渲染层前脱敏（§7.7）；
//   ③ 400 且带 tools → 摘工具重试（degraded 如实上报，Electron streamOnce 同口径）；
//   ④ 连续 3 次工具失败止损（tool-failures）；maxTurns 8 / HARD 24；墙钟 5min（轮间检查）；
//   ⑤ 工具结果回填前文本化 + 32768 码点截断（TOOL_RESULT_MAX_CHARS）；
//   ⑥ §7.2 拒绝是正常回路：denied 回填取闸门精确 reason，不加 [工具执行失败] 前缀。
// =====================================================================

use regex::Regex;
use chrono::Datelike;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, atomic::AtomicBool};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

use crate::ai_migrate::run_chat_attempts;
use crate::commands::{active_lib, lib_path_of, load_settings, save_settings};
use crate::tools_approval::{
    forget_detail, register_approval, remember_detail, remove_approval, session_grants,
};
use crate::tools_migrate::TOOLS_CATALOG_JSON;

// 与 tools/glean-tools.js 常量一致（门禁钉死字面）
const SKIP_DIRS: [&str; 4] = ["node_modules", ".git", ".workbuddy", "$RECYCLE.BIN"];
const MAX_DEPTH: u32 = 8;
const DOC_CAP: usize = 5000;
const SEARCH_CAP: usize = 30;
const DEFAULT_MAX_TURNS: i64 = 8;
const HARD_MAX_TURNS: i64 = 24;
const CONSEC_FAIL_STOP: u32 = 3;
const WALL_MS: u128 = 300_000;
const TOOL_RESULT_MAX_CHARS: usize = 32768;
// v3.22.0 审批链路常量（与 Electron ai/index.js 逐字对齐）
const APPROVAL_TIMEOUT_MS: u64 = 120_000; // §7.2 / §7.4（裁定 K6：UI 倒计时同 120s）
const DENY_CONTENT: &str = "用户拒绝了该工具调用"; // §7.2 逐字：拒绝也是正常回路

// §7.7 脱敏清单（与 ai/index.js SENSITIVE_KEY_RE / SENSITIVE_VALUE_RE 逐字对齐）
const SENSITIVE_KEY_RE: &str = r"(?i)(token|secret|password|passwd|authorization|cookie|credential|apikey)|(^|[-_])key($|[-_])";
const SENSITIVE_VALUE_RE: &str = r"(Bearer\s|sk-|ghp_|xoxb-|xoxp-|AKIA|-----BEGIN)";
const REDACTED_VALUE: &str = "***";
const REDACTED_FLAG: &str = "argsRedacted";

// ---------------------------------------------------------------------
// wire 面：catalog JSON 的 wireRead（运行时真值共源）
// ---------------------------------------------------------------------

/// 内建只读 5 工具的 id（wireRead 里 wire 名 `glean__<short>` ↔ 注册表 id `glean.<short>`）
fn read_tool_ids() -> [&'static str; 5] {
    [
        "glean.list_docs",
        "glean.search_notes",
        "glean.read_note",
        "glean.recent_notes",
        "glean.list_diary",
    ]
}

/// v3.22.0：首个写工具；v3.23.0（迁移第三批收尾）扩为写工具集；v3.38.0（M5.59）加
/// reading_progress_set（只写库内阅读位置文件，不碰文档正文）：
/// append 家族（append_diary / meeting_extract_actions）受 allowAppend 总闸；
/// create_folder / reading_progress_set 是 sideEffect 'write'，走常规审批闸（once/session/always），
/// 不挂 allowAppend。GUI 请求面不会下发它（注册表未注册）；进本集是为幻觉调用的兜底审批。
const WRITE_APPEND_IDS: [&str; 2] = ["glean.append_diary", "glean.meeting_extract_actions"];
const WRITE_TOOL_IDS: [&str; 4] = [
    "glean.append_diary",
    "glean.meeting_extract_actions",
    "glean.create_folder",
    "glean.reading_progress_set",
];

/// allowAppend 总闸（§6.1 + M2.3a 延续裁定 D：同时管应用内 AI 写日记能力）。缺省 fail-open。
fn append_allowed(app: &AppHandle) -> bool {
    let s = load_settings(app);
    s.get("mcpServer")
        .and_then(|m| m.get("allowAppend"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true)
}

/// always 授权读取（settings.mcpGrants[glean][append_diary]，§7.2 落盘口径）
fn get_always_grant(app: &AppHandle, id: &str) -> bool {
    let short = id.strip_prefix("glean.").unwrap_or(id);
    load_settings(app)
        .get("mcpGrants")
        .and_then(|g| g.get("glean"))
        .and_then(|g| g.get(short))
        .and_then(|v| v.as_str())
        .map(|v| v == "always")
        .unwrap_or(false)
}

/// always 授权落盘（§7.2：settings.mcpGrants[glean][<short>] = 'always'）
fn set_always_grant(app: &AppHandle, id: &str) {
    let short = id.strip_prefix("glean.").unwrap_or(id).to_string();
    let mut s = load_settings(app);
    if !s.get("mcpGrants").map(|v| v.is_object()).unwrap_or(false) {
        s["mcpGrants"] = json!({});
    }
    if !s["mcpGrants"].get("glean").map(|v| v.is_object()).unwrap_or(false) {
        s["mcpGrants"]["glean"] = json!({});
    }
    s["mcpGrants"]["glean"][&short] = json!("always");
    save_settings(app, &s);
}

/// §7.2 安全硬规则：danger 级禁 always / 禁 session → 强制回退 once（append_diary 是
/// write 档，不触发；实现保留以与 Electron effectiveDecision 单一语义对齐）。
fn effective_decision(side_effect: &str, decision: &str) -> String {
    if side_effect == "danger" && (decision == "always" || decision == "session") {
        return "once".to_string();
    }
    decision.to_string()
}

/// 请求面 ∩ 可迁移白名单：渲染层 opts.tools 传注册表 id（如 "glean.read_note"）。
/// v3.23.0 口径与 Electron 对齐：spec 为空 → 缺省只读 5 只（Electron select 的
/// addDefaultBuiltins）；spec 非空 → 请求集内放行（append 家族需 appendAllowed——
/// §6.1 下发侧双保险之一：allowAppend=false 时**不下发**，之二在闸门；
/// create_folder 只走闸门常规审批）。
pub(crate) fn select_wire_tools(app: &AppHandle, opts: &Value) -> Vec<Value> {
    let parsed: Value = match serde_json::from_str(TOOLS_CATALOG_JSON) {
        Ok(v) => v,
        Err(_) => return Vec::new(), // fail-soft：与 Electron 口径一致，绝不抛
    };
    let mut pool: Vec<Value> = match parsed.get("wireRead").and_then(|v| v.as_array()) {
        Some(a) => a.clone(),
        None => Vec::new(),
    };
    let requested: Vec<String> = opts
        .get("tools")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                .collect()
        })
        .unwrap_or_default();
    let allowed = read_tool_ids();
    if requested.is_empty() {
        // 缺省集 = 内建只读（与 Electron spec 空数组同口径；写工具绝不进缺省集）
        return pool
            .into_iter()
            .filter(|w| allowed.contains(&wire_to_id(wire_name(w)).as_str()))
            .collect();
    }
    // 请求面：只读 5 + 写工具集（v3.23.0：append 家族受 allowAppend 总闸——下发侧双保险之一；
    // create_folder 不挂总闸、只在闸门走常规审批。其余写/联网/danger 不在池内本就发不出去）
    if requested.iter().any(|r| WRITE_TOOL_IDS.contains(&r.as_str())) {
        if let Some(wire_write) = parsed.get("wireWrite").and_then(|v| v.as_array()) {
            pool.extend(wire_write.iter().cloned());
        }
    }
    let allow_append = append_allowed(app);
    pool.into_iter()
        .filter(|w| {
            let id = wire_to_id(wire_name(w));
            let pass = allowed.contains(&id.as_str())
                || (WRITE_TOOL_IDS.contains(&id.as_str())
                    && (!WRITE_APPEND_IDS.contains(&id.as_str()) || allow_append));
            pass && requested.contains(&id)
        })
        .collect()
}

fn wire_name(w: &Value) -> &str {
    w.get("function")
        .and_then(|f| f.get("name"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
}

/// "glean__read_note" -> "glean.read_note"；非 glean 前缀原样返回（不会被白名单命中）
fn wire_to_id(wire: &str) -> String {
    if let Some(short) = wire.strip_prefix("glean__") {
        format!("glean.{}", short)
    } else {
        wire.to_string()
    }
}

/// "glean.read_note" -> "read_note"；其它 -> None（不在只读实现面内）
fn short_of_id(id: &str) -> Option<&'static str> {
    match id {
        "glean.list_docs" => Some("list_docs"),
        "glean.search_notes" => Some("search_notes"),
        "glean.read_note" => Some("read_note"),
        "glean.recent_notes" => Some("recent_notes"),
        "glean.list_diary" => Some("list_diary"),
        // v3.22.0：首个写工具随审批链落地
        "glean.append_diary" => Some("append_diary"),
        // v3.38.0（M5.59）：MCP 阅读进度读/置（存储复用 reading_migrate 库内位置真源）
        "glean.reading_progress_get" => Some("reading_progress_get"),
        "glean.reading_progress_set" => Some("reading_progress_set"),
        // v3.42.0（M5.63）：MCP 划线库（只读；聚合复用 marks_migrate 同一份实现）
        "glean.marks_list" => Some("marks_list"),
        // v3.63.0（需求池 #21 遗留②）：MCP 断链清单（只读；判定与反链/图谱同一套解析）
        "glean.unresolved_links" => Some("unresolved_links"),
        // v3.75.0（需求池 #3 剩余①）：MCP 孤岛文档（只读；入链判定与反链同一套解析）
        "glean.orphan_docs" => Some("orphan_docs"),
        // v3.81.0（需求池 #3 剩余②）：MCP 反链（只读；判定与孤岛/断链/图谱同一套解析）
        "glean.backlinks" => Some("backlinks"),
        _ => None,
    }
}

// ---------------------------------------------------------------------
// 库扫描（独立实现，与 tools/glean-tools.js walk / resolveDoc / searchDocs / diaryEntries 对齐）
// ---------------------------------------------------------------------

fn lib_root(app: &AppHandle) -> Option<PathBuf> {
    let lib = active_lib(app)?;
    let p = lib_path_of(&lib)?;
    if p.trim().is_empty() {
        return None;
    }
    Some(PathBuf::from(p))
}

fn is_doc_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.ends_with(".md")
        || lower.ends_with(".markdown")
        || lower.ends_with(".txt")
        || lower.ends_with(".json") // v3.79.0：与 GUI v3.70 口径同权，json 是可读纯文本
}

/// 与 glean-tools.js walk 对齐：跳点文件 / SKIP_DIRS / 深度 8 / 总量 5000；md|markdown|txt|json
fn walk(root: &Path, rel: &str, depth: u32, out: &mut Vec<(String, i64)>) {
    if depth > MAX_DEPTH || out.len() >= DOC_CAP {
        return;
    }
    let dir = if rel.is_empty() {
        root.to_path_buf()
    } else {
        root.join(rel)
    };
    let entries = match std::fs::read_dir(&dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    let mut items: Vec<_> = entries.filter_map(|e| e.ok()).collect();
    items.sort_by(|a, b| a.file_name().cmp(&b.file_name())); // 顺序确定化，不靠磁盘序
    for e in items {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let child_rel = if rel.is_empty() {
            name.clone()
        } else {
            format!("{}/{}", rel, name)
        };
        let ft = match e.file_type() {
            Ok(t) => t,
            Err(_) => continue,
        };
        if ft.is_dir() {
            if SKIP_DIRS.contains(&name.as_str()) {
                continue;
            }
            walk(root, &child_rel, depth + 1, out);
        } else if ft.is_file() && is_doc_name(&name) {
            let mtime = e
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .map(|t| {
                    t.duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_millis() as i64)
                        .unwrap_or(0)
                })
                .unwrap_or(0);
            out.push((child_rel, mtime));
        }
        if out.len() >= DOC_CAP {
            return;
        }
    }
}

fn list_docs(app: &AppHandle) -> Result<Vec<(String, i64)>, String> {
    let root = lib_root(app).ok_or_else(|| "未选择文档库".to_string())?;
    if !root.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    walk(&root, "", 0, &mut out);
    Ok(out)
}

/// rel / 文件名（含标题，去扩展名）三态寻址（v2.10 D3：同步认 txt；v3.79.0：同步认 json）
fn resolve_doc(app: &AppHandle, key: &str) -> Option<String> {
    let k = key.trim().replace('\\', "/");
    let k = strip_doc_ext(&k);
    if k.is_empty() {
        return None;
    }
    let docs = list_docs(app).ok()?;
    if let Some(hit) = docs
        .iter()
        .find(|(rel, _)| {
            rel == &k
                || rel == &format!("{}.md", k)
                || rel == &format!("{}.txt", k)
                || rel == &format!("{}.json", k)
        })
    {
        return Some(hit.0.clone());
    }
    let base = k.rsplit('/').next().unwrap_or(&k);
    docs.iter()
        .find(|(rel, _)| strip_doc_ext(rel.rsplit('/').next().unwrap_or("")) == base)
        .map(|(rel, _)| rel.clone())
}

fn strip_doc_ext(s: &str) -> String {
    let lower = s.to_lowercase();
    for ext in [".md", ".markdown", ".txt", ".json"] {
        if lower.ends_with(ext) {
            return s[..s.len() - ext.len()].to_string();
        }
    }
    s.to_string()
}

/// 越库防护后读全文（只读工具的唯一读盘口；safe_join 单一防线）
fn read_doc(app: &AppHandle, rel: &str) -> Option<String> {
    let root = lib_root(app)?;
    let abs = crate::ai_migrate::safe_join(&root, rel)?;
    if !abs.is_file() {
        return None;
    }
    std::fs::read_to_string(abs).ok()
}

fn collapse_ws(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

// ---------------------------------------------------------------------
// 只读工具执行（返回给模型 / 工具卡的文本；与 glean-tools.js callTool 文案逐字对齐）
// ---------------------------------------------------------------------

pub(crate) fn exec_read_tool(app: &AppHandle, wire: &str, args: &Value) -> Result<String, String> {
    let id = wire_to_id(wire);
    let short = short_of_id(&id).ok_or_else(|| format!("未知工具：{}", wire))?;
    match short {
        "list_docs" => {
            let docs = list_docs(app)?;
            Ok(if docs.is_empty() {
                "（当前库没有文档或未选择文档库）".to_string()
            } else {
                format!("共 {} 篇：\n{}", docs.len(), docs.iter().map(|(r, _)| r.as_str()).collect::<Vec<_>>().join("\n"))
            })
        }
        "search_notes" => {
            let kw = args.get("query").and_then(|v| v.as_str()).unwrap_or("").trim().to_lowercase();
            if kw.is_empty() {
                return Ok("没有匹配结果".to_string());
            }
            let fulltext = args.get("fulltext").and_then(|v| v.as_bool()).unwrap_or(false);
            let docs = list_docs(app)?;
            let kw_chars: Vec<char> = kw.chars().collect();
            let mut hits: Vec<String> = Vec::new();
            for (rel, _mtime) in &docs {
                let name_hit = rel.to_lowercase().contains(&kw);
                let mut snippet = String::new();
                if !name_hit || fulltext {
                    let raw = match read_doc(app, rel) {
                        Some(r) => r,
                        None => continue,
                    };
                    // 大小写不敏感找命中：全程按 char 比对（杜绝 byte 切片切进 UTF-8 边界）
                    let lowered: Vec<char> = raw.chars().map(|c| c.to_lowercase().next().unwrap_or(c)).collect();
                    let mut idx_char: Option<usize> = None;
                    if kw_chars.len() <= lowered.len() {
                        for i in 0..=(lowered.len() - kw_chars.len()) {
                            if lowered[i..i + kw_chars.len()].iter().eq(kw_chars.iter()) {
                                idx_char = Some(i);
                                break;
                            }
                        }
                    }
                    let idx = match idx_char {
                        Some(i) => i,
                        None => {
                            if !name_hit {
                                continue;
                            }
                            // 命中文件名但正文无命中 → 照 Electron 口径给空片段
                            hits.push(format!("- {}", rel));
                            if hits.len() >= SEARCH_CAP {
                                break;
                            }
                            continue;
                        }
                    };
                    let chars: Vec<char> = raw.chars().collect();
                    let start = idx.saturating_sub(30);
                    let end = (idx + kw_chars.len() + 60).min(chars.len());
                    snippet = collapse_ws(&chars[start..end].iter().collect::<String>());
                }
                if name_hit && snippet.is_empty() {
                    hits.push(format!("- {}", rel));
                } else {
                    hits.push(format!("- {}\n  …{}…", rel, snippet));
                }
                if hits.len() >= SEARCH_CAP {
                    break;
                }
            }
            Ok(if hits.is_empty() {
                "没有匹配结果".to_string()
            } else {
                hits.join("\n")
            })
        }
        "read_note" => {
            let key = args.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let hit = resolve_doc(app, key);
            match hit {
                None => Ok(format!("未找到文档：{}", key)),
                Some(rel) => match read_doc(app, &rel) {
                    Some(raw) => Ok(raw),
                    None => Ok(format!("读取失败：{}", rel)),
                },
            }
        }
        "recent_notes" => {
            let limit = args
                .get("limit")
                .and_then(|v| v.as_f64())
                .map(|n| n as i64)
                .unwrap_or(10);
            let limit = limit.clamp(1, 50);
            let mut docs = list_docs(app)?;
            docs.sort_by(|a, b| b.1.cmp(&a.1));
            let picked: Vec<String> = docs.iter().take(limit as usize).map(|(r, _)| r.clone()).collect();
            Ok(if picked.is_empty() {
                "（空）".to_string()
            } else {
                picked.join("\n")
            })
        }
        "list_diary" => {
            let re = Regex::new(r"^日记/(\d{4})/(\d{4}-\d{2})/(\d{4}-\d{2}-\d{2})(?:-\d+)?\.md$").unwrap();
            let mut list: Vec<(String, String)> = list_docs(app)?
                .into_iter()
                .filter_map(|(rel, _)| {
                    let hit = re.captures(&rel).map(|c| (rel.clone(), c[3].to_string()));
                    hit
                })
                .collect();
            list.sort_by(|a, b| b.1.cmp(&a.1)); // 日期倒序
            Ok(if list.is_empty() {
                "（还没有日记；日记放在库内 日记/YYYY/YYYY-MM/ 目录）".to_string()
            } else {
                format!("共 {} 篇：\n{}", list.len(), list.iter().map(|(r, _)| r.as_str()).collect::<Vec<_>>().join("\n"))
            })
        }
        "reading_progress_get" => {
            let key = args.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let lib = match crate::commands::active_lib(app) {
                Some(l) => l,
                None => return Ok("未选择文档库".to_string()),
            };
            let rel = match resolve_doc(app, key) {
                Some(r) => r,
                None => return Ok(format!("未找到文档：{}", key)),
            };
            if lib.get("single").and_then(|v| v.as_bool()).unwrap_or(false) {
                return Ok(format!("单文件库不记录阅读位置：{}", rel));
            }
            let lib_path = lib.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let positions = crate::reading_migrate::rd_read_positions(&lib_path);
            let pct = match positions.get(&rel).and_then(|e| e.get("pct")).and_then(|v| v.as_f64()) {
                Some(p) if p.is_finite() => crate::reading_migrate::rd_clamp_pct(p),
                _ => return Ok(format!("《{}》还没有阅读位置记录", rel)),
            };
            let ts = positions.get(&rel).and_then(|e| e.get("ts")).and_then(|v| v.as_i64());
            let stamp = ts.map(rp_stamp).unwrap_or_default();
            Ok(format!("《{}》读到 {}%（{} 更新）", rel, rp_percent(pct), stamp))
        }
        "marks_list" => exec_marks_list(app, args),
        "unresolved_links" => exec_unresolved_links(app, args),
        "orphan_docs" => exec_orphan_docs(app, args),
        "backlinks" => exec_backlinks(app, args),
        _ => Err(format!("未知工具：{}", wire)),
    }
}

// ---------------------------------------------------------------------
// v3.42.0（M5.63）：MCP 划线库（只读）
//   · 聚合实现零第二份：直接调 marks_migrate::marks_list（与 GUI 面板 marks:list 同一条
//     遍历 / 同一条正则 / 同一套上限），本处只做「MCP 限流 + 文本编排」。
//   · token 纪律：默认只给引文不带上下文、默认 40 条、上限 200；末尾如实交代未列条数。
//   · 文案与 tools/glean-tools.js::marksListText 逐字同口径（门禁 A 段比字面，单测比整段）。
// ---------------------------------------------------------------------
const MK_MCP_LIMIT_DEFAULT: usize = 40;
const MK_MCP_LIMIT_MAX: usize = 200;

/// limit 口径（与 JS mkMcpLimit 同语义：非法/缺省 40，四舍五入后夹到 1..200）
fn mk_mcp_limit(v: Option<f64>) -> usize {
    match v {
        Some(n) if n.is_finite() => {
            let r = n.round() as i64;
            if r <= 0 {
                MK_MCP_LIMIT_DEFAULT
            } else {
                (r as usize).min(MK_MCP_LIMIT_MAX)
            }
        }
        _ => MK_MCP_LIMIT_DEFAULT,
    }
}

/// 划线总表 → 给模型的文本（纯拼接，零 IO；与 JS marksListText 同序同分隔）。
/// v3.53.0 收藏线索出口：threads 段与 JS 逐字同口径——默认只给一行指针（≈25 token），
/// threads_on=true 列 compact 清单不给引文；matched=0 时收藏段照样给（搜到收藏也算搜到）。
fn marks_list_text(
    data: &Value,
    kw: &str,
    matched: u64,
    shown: u64,
    skipped_big: u64,
    truncated: bool,
    with_ctx: bool,
    threads_on: bool,
) -> String {
    let threads: Vec<Value> = data
        .get("threads")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    // v3.53.0 收藏段（token 先量：compact 一行 ≈ 20~35 token，200 条 ≈ 4k~7k → 默认 false）
    let mut th_seg: Vec<String> = Vec::new();
    if threads_on {
        if !threads.is_empty() {
            th_seg.push(format!("## 收藏的线索（{} 条）", threads.len()));
            for t in &threads {
                let title = t.get("title").and_then(|v| v.as_str()).unwrap_or("");
                let term = t.get("term").and_then(|v| v.as_str()).unwrap_or("");
                let saved = t.get("saved").and_then(|v| v.as_u64()).unwrap_or(0);
                let alive = t.get("alive").and_then(|v| v.as_u64()).unwrap_or(0);
                let updated = t.get("updated").and_then(|v| v.as_str()).unwrap_or("");
                th_seg.push(format!("- 「{title}」[{term}] 存{saved}仍在{alive} 更新 {updated}"));
            }
            th_seg.push("（引文不在列 —— 拿上面的词调 marks_list kw=<词> 按需取材）".to_string());
        } else if !kw.is_empty() {
            th_seg.push(format!("（没有匹配「{kw}」的收藏线索）"));
        }
    } else if !threads.is_empty() {
        th_seg.push(format!(
            "（另有 {} 条收藏线索 —— threads=true 列出）",
            threads.len()
        ));
    }
    if matched == 0 {
        let mut base = if kw.is_empty() {
            "（这个库里还没有划线 —— 正文里用 ==这样== 标出的句子会进划线库）".to_string()
        } else {
            format!("（没有匹配「{kw}」的划线）")
        };
        if !th_seg.is_empty() {
            base.push_str("\n\n");
            base.push_str(&th_seg.join("\n"));
        }
        return base;
    }
    let mut out: Vec<String> = Vec::new();
    out.push(if kw.is_empty() {
        format!("共 {} 条划线", matched)
    } else {
        format!("共 {} 条划线（关键词「{}」）", matched, kw)
    });
    if let Some(docs) = data.get("docs").and_then(|v| v.as_array()) {
        for d in docs {
            let marks = d.get("marks").and_then(|v| v.as_array()).cloned().unwrap_or_default();
            if marks.is_empty() {
                continue;
            }
            out.push(String::new());
            out.push(format!(
                "## {}（{} 条）",
                d.get("rel").and_then(|v| v.as_str()).unwrap_or(""),
                marks.len()
            ));
            for m in &marks {
                out.push(format!("- {}", m.get("quote").and_then(|v| v.as_str()).unwrap_or("")));
                if with_ctx {
                    let before = m.get("before").and_then(|v| v.as_str()).unwrap_or("");
                    let after = m.get("after").and_then(|v| v.as_str()).unwrap_or("");
                    if !before.is_empty() || !after.is_empty() {
                        out.push(format!("  ↳ {}▸{}", before, after));
                    }
                }
            }
        }
    }
    if matched > shown {
        out.push(String::new());
        out.push(format!(
            "（还有 {} 条未列出 —— 用 kw 缩小范围，或调大 limit（上限 200））",
            matched - shown
        ));
    } else if truncated {
        out.push(String::new());
        out.push("（部分长文划线超过单篇上限，本次不全 —— 完整内容回原文看）".to_string());
    }
    if skipped_big > 0 {
        out.push(String::new());
        out.push(format!("（{} 个超过 2MB 的文件未扫描）", skipped_big));
    }
    if !th_seg.is_empty() {
        out.push(String::new());
        out.push(th_seg.join("\n"));
    }
    out.join("\n")
}

/// 只读：MCP 划线性（复用 marks_migrate::marks_list；本函数只做限流与文案）
fn exec_marks_list(app: &AppHandle, args: &Value) -> Result<String, String> {
    if crate::commands::active_lib(app).is_none() {
        return Ok("未选择文档库".to_string());
    }
    let limit = mk_mcp_limit(args.get("limit").and_then(|v| v.as_f64()));
    let kw: String = args
        .get("kw")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(60)
        .collect();
    let with_ctx = args.get("withContext").and_then(|v| v.as_bool()).unwrap_or(false);
    // v3.53.0 收藏线索出口：threads=true 列 compact 清单（默认 false 只报条数，token 先量）
    let threads_on = args.get("threads").and_then(|v| v.as_bool()).unwrap_or(false);
    let mut call = serde_json::Map::new();
    if !kw.is_empty() {
        call.insert("kw".into(), json!(kw));
    }
    call.insert("limit".into(), json!(limit));
    let res = crate::marks_migrate::marks_list(app.clone(), vec![Value::Object(call)]);
    if res.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        return Ok(format!(
            "本地读取失败：{}",
            res.get("message").and_then(|v| v.as_str()).unwrap_or("")
        ));
    }
    let data = res.get("data").cloned().unwrap_or_else(|| json!({}));
    // 空态文案（无库 / 单文件库）由聚合层给，原样透出 —— 与 JS 侧逐字同句
    let msg = data.get("message").and_then(|v| v.as_str()).unwrap_or("");
    if !msg.is_empty() {
        return Ok(msg.to_string());
    }
    let matched = data.get("matched").and_then(|v| v.as_u64()).unwrap_or(0);
    let shown = data.get("total").and_then(|v| v.as_u64()).unwrap_or(0);
    let skipped_big = data.get("skippedBig").and_then(|v| v.as_u64()).unwrap_or(0);
    let truncated = data.get("truncated").and_then(|v| v.as_bool()).unwrap_or(false);
    Ok(marks_list_text(&data, &kw, matched, shown, skipped_big, truncated, with_ctx, threads_on))
}

// ---------------------------------------------------------------------
// v3.63.0（需求池 #21 遗留②）：MCP「断链清单」（只读）
//   · 判定零第二份：与反链/图谱同一套解析规则（精确 rel → 文件名唯一 → 后缀唯一），
//     解析不出来（含同名歧义）即断链 —— 与 links/index.js::computeUnresolved 逐字段同口径。
//   · 只读：不写一个字节，也不提供「顺手改链」（MCP 面不许静默批量改写）。
//   · token 纪律：默认 40 条、上限 200；末尾如实交代未列条数。
//   · 文案与 tools/glean-tools.js::unresolvedText 逐字同口径（单测比整段）。
// ---------------------------------------------------------------------
const UNRESOLVED_MAX: usize = 200;
const UNRESOLVED_LIMIT_DEFAULT: usize = 40;
const UNRESOLVED_LIMIT_MAX: usize = 200;
const UNRESOLVED_EMPTY_TEXT: &str = "（没有断链：库里所有 [[双链]] 都能解析到文档）";
const UNRESOLVED_READONLY_TAIL: &str = "只读清单，未改动任何文件。";

/// limit 口径（与 JS unresolvedLimit 同语义：非法/缺省 40，四舍五入后夹到 1..200）
fn unresolved_limit(v: Option<f64>) -> usize {
    match v {
        Some(n) if n.is_finite() => {
            let r = n.round() as i64;
            if r <= 0 {
                UNRESOLVED_LIMIT_DEFAULT
            } else {
                (r as usize).min(UNRESOLVED_LIMIT_MAX)
            }
        }
        _ => UNRESOLVED_LIMIT_DEFAULT,
    }
}

/// 目标 → rel 键：剥前导 `./` 或 `/`（只剥一层），缺尾部 .md 补齐（与 resolveLinkTarget 的 withMd 同向）
fn link_key(t: &str) -> String {
    let mut s = t.trim().to_string();
    if s.starts_with("./") {
        s = s[2..].to_string();
    } else if s.starts_with('/') {
        s = s[1..].to_string();
    }
    if s.is_empty() {
        return s;
    }
    if !s.to_lowercase().ends_with(".md") {
        s.push_str(".md");
    }
    s
}

/// 双链目标解析（与 links/index.js::resolveLinkTarget 逐分支同序）：
///   精确 rel → 文件名全库唯一 → 后缀唯一；其余（含歧义）一律 None = 断链
fn resolve_link_target(t: &str, rels: &[String]) -> Option<String> {
    let key = link_key(t);
    if key.is_empty() || key == ".md" {
        return None;
    }
    if rels.iter().any(|r| r == &key) {
        return Some(key);
    }
    let base = key.rsplit('/').next().unwrap_or("").to_string();
    let by_base: Vec<&String> = rels
        .iter()
        .filter(|r| r.rsplit('/').next().unwrap_or("") == base)
        .collect();
    if by_base.len() == 1 {
        return Some(by_base[0].clone());
    }
    let by_suffix: Vec<&String> = rels.iter().filter(|r| r.ends_with(&key)).collect();
    if by_suffix.len() == 1 {
        return Some(by_suffix[0].clone());
    }
    None
}

/// v3.66.0（#21 遗留③）：围栏代码块掩码 —— 与 links/index.js::fenceRangesOf 同口径。
/// 行首 ≤3 空格缩进 + ≥3 个 ` 或 ~ 开启（开启行可带 info 串）；只有同字符、长度 ≥ 开启长度、
/// 行内只有围栏 run（容空白、不带 info 串）的行才闭合；未闭合围到文件尾。
/// 返回字节偏移区间列表；None = 文件里没有 ``` / ~~~ 字面（与 JS 同款零开销路径）。
fn fence_ranges(raw: &str) -> Option<Vec<(usize, usize)>> {
    if !raw.contains("```") && !raw.contains("~~~") {
        return None;
    }
    let mut ranges: Vec<(usize, usize)> = Vec::new();
    let mut open: Option<(char, usize, usize)> = None; // (字符, 开启长度, 起始字节)
    let mut off = 0usize;
    for line in raw.split('\n') {
        let len = line.len();
        let indent = line.len() - line.trim_start_matches(' ').len();
        let run = if indent <= 3 {
            let s = &line[indent..];
            match s.chars().next() {
                Some(c @ ('`' | '~')) => {
                    let n = s.chars().take_while(|&x| x == c).count();
                    if n >= 3 {
                        Some((c, n))
                    } else {
                        None
                    }
                }
                _ => None,
            }
        } else {
            None
        };
        match (open, run) {
            (Some((ch, olen, start)), Some((c, n))) => {
                // 闭合行：同字符、≥ 开启长度、trim 后只剩围栏 run 本身（不带 info 串）
                if c == ch && n >= olen && line.trim() == &line[indent..indent + n] {
                    ranges.push((start, off + len));
                    open = None;
                }
            }
            (None, Some((c, n))) => {
                open = Some((c, n, off));
            }
            _ => {}
        }
        off += len + 1; // +1 补换行；末行多算 1 无害（不会误盖任何匹配）
    }
    if let Some((_, _, start)) = open {
        ranges.push((start, raw.len()));
    }
    Some(ranges)
}

/// 断链清单 → 文本（纯拼接，零 IO；与 JS unresolvedText 逐字同口径）
fn unresolved_text(count: usize, items: &[(String, String, i64)], limit: usize, truncated: bool) -> String {
    if items.is_empty() {
        return UNRESOLVED_EMPTY_TEXT.to_string();
    }
    let n = if limit == 0 {
        UNRESOLVED_LIMIT_DEFAULT
    } else {
        limit.min(UNRESOLVED_LIMIT_MAX)
    };
    let shown: Vec<&(String, String, i64)> = items.iter().take(n).collect();
    let mut docs: Vec<&str> = Vec::new();
    for it in &shown {
        if !docs.contains(&it.0.as_str()) {
            docs.push(it.0.as_str());
        }
    }
    let mut lines: Vec<String> = vec![format!("共 {} 处断链（{} 篇文档）：", count, docs.len())];
    let mut last: Option<&str> = None;
    for it in &shown {
        if last != Some(it.0.as_str()) {
            lines.push(format!("- {}", it.0));
            last = Some(it.0.as_str());
        }
        lines.push(format!("  第 {} 行 → [[{}]]", it.2, it.1));
    }
    if shown.len() < count {
        lines.push(format!("（只列前 {} 处，共 {} 处）", shown.len(), count));
    }
    if truncated {
        lines.push(format!("（清单上限 {} 处，已截断）", UNRESOLVED_MAX));
    }
    lines.push(UNRESOLVED_READONLY_TAIL.to_string());
    lines.join("\n")
}

fn exec_unresolved_links(app: &AppHandle, args: &Value) -> Result<String, String> {
    let root = match lib_root(app) {
        Some(r) => r,
        None => return Ok("未选择文档库".to_string()),
    };
    let docs = list_docs(app)?;
    // 与 JS scanMd 同集：只认 .md（txt 不进双链解析面）
    let md: Vec<(String, i64)> = docs
        .into_iter()
        .filter(|(rel, _)| rel.to_lowercase().ends_with(".md"))
        .collect();
    let rels: Vec<String> = md.iter().map(|(r, _)| r.clone()).collect();
    let re = Regex::new(r"\[\[([^\[\]|]+)(?:\|[^\[\]]*)?\]\]").unwrap();
    let mut items: Vec<(String, String, i64)> = Vec::new();
    let mut truncated = false;
    'outer: for (rel, _) in &md {
        let abs = match crate::ai_migrate::safe_join(&root, rel) {
            Some(p) => p,
            None => continue,
        };
        let raw = match std::fs::read(&abs) {
            Ok(b) => String::from_utf8_lossy(&b).to_string(),
            Err(_) => continue,
        };
        if !raw.contains("[[") {
            continue;
        }
        // v3.66.0（#21 遗留③）：跳围栏代码块（与 JS computeUnresolved 三处同源一起改）
        let ranges = fence_ranges(&raw);
        for cap in re.captures_iter(&raw) {
            if let Some(rs) = &ranges {
                let st = cap.get(0).map(|m| m.start()).unwrap_or(0);
                if rs.iter().any(|&(a, b)| st >= a && st < b) {
                    continue;
                }
            }
            let target = cap
                .get(1)
                .map(|m| m.as_str().trim().to_string())
                .unwrap_or_default();
            if target.is_empty() {
                continue;
            }
            if resolve_link_target(&target, &rels).is_some() {
                continue;
            }
            if items.len() >= UNRESOLVED_MAX {
                truncated = true;
                break 'outer;
            }
            let start = cap.get(0).map(|m| m.start()).unwrap_or(0);
            let line = raw[..start].matches('\n').count() as i64 + 1;
            items.push((rel.clone(), target, line));
        }
    }
    items.sort_by(|a, b| if a.0 == b.0 { a.2.cmp(&b.2) } else { a.0.cmp(&b.0) });
    let count = items.len();
    let limit = unresolved_limit(args.get("limit").and_then(|v| v.as_f64()));
    Ok(unresolved_text(count, &items, limit, truncated))
}

// ---------------------------------------------------------------------
// v3.75.0（需求池 #3 剩余①）：MCP「孤岛文档」（只读）
//   · 判定零第二份：与反链同一份入链判定（resolve_link_target 能解析且非自引用才算入链），
//     零入链的 md 即孤岛 —— 与 links/index.js::computeOrphans 逐字段同口径。
//   · 同名歧义不救孤岛（反链也不认歧义，同一答案）；围栏代码块内 [[示例]] 不算入链。
//   · 只读：不写一个字节，也不提供「顺手删/顺手链」（MCP 面不许静默批量改写）。
//   · token 纪律：默认 40 条、上限 200；限流复用 unresolved_limit（同口径）。
//   · 文案与 tools/glean-tools.js::orphanText 逐字同口径（单测比整段）。
// ---------------------------------------------------------------------
const ORPHANS_MAX: usize = 200;
const ORPHANS_EMPTY_TEXT: &str = "（没有孤岛：库里每篇文档都至少有一条入链）";
const ORPHANS_READONLY_TAIL: &str = "只读清单，未改动任何文件。";

/// 孤岛清单 → 文本（纯拼接，零 IO；与 JS orphanText 逐字同口径）
fn orphan_text(count: usize, items: &[String], limit: usize, truncated: bool) -> String {
    if items.is_empty() {
        return ORPHANS_EMPTY_TEXT.to_string();
    }
    let n = if limit == 0 {
        UNRESOLVED_LIMIT_DEFAULT
    } else {
        limit.min(UNRESOLVED_LIMIT_MAX)
    };
    let shown: Vec<&String> = items.iter().take(n).collect();
    let mut lines: Vec<String> = vec![format!(
        "共 {} 篇孤岛文档（没有任何其他文档的双链指向它们）：",
        count
    )];
    for it in &shown {
        lines.push(format!("- {}", it));
    }
    if shown.len() < count {
        lines.push(format!("（只列前 {} 篇，共 {} 篇）", shown.len(), count));
    }
    if truncated {
        lines.push(format!("（清单上限 {} 篇，已截断）", ORPHANS_MAX));
    }
    lines.push(ORPHANS_READONLY_TAIL.to_string());
    lines.join("\n")
}

fn exec_orphan_docs(app: &AppHandle, args: &Value) -> Result<String, String> {
    let root = match lib_root(app) {
        Some(r) => r,
        None => return Ok("未选择文档库".to_string()),
    };
    let docs = list_docs(app)?;
    // 与 JS scanMd 同集：只认 .md（txt 不进双链解析面）
    let md: Vec<(String, i64)> = docs
        .into_iter()
        .filter(|(rel, _)| rel.to_lowercase().ends_with(".md"))
        .collect();
    let rels: Vec<String> = md.iter().map(|(r, _)| r.clone()).collect();
    let re = Regex::new(r"\[\[([^\[\]|]+)(?:\|[^\[\]]*)?\]\]").unwrap();
    let mut inbound: std::collections::HashSet<String> = std::collections::HashSet::new();
    for (rel, _) in &md {
        let abs = match crate::ai_migrate::safe_join(&root, rel) {
            Some(p) => p,
            None => continue,
        };
        let raw = match std::fs::read(&abs) {
            Ok(b) => String::from_utf8_lossy(&b).to_string(),
            Err(_) => continue,
        };
        if !raw.contains("[[") {
            continue;
        }
        // 围栏代码块内的 [[示例]] 不算入链（与 JS computeOrphans 同款）
        let ranges = fence_ranges(&raw);
        for cap in re.captures_iter(&raw) {
            if let Some(rs) = &ranges {
                let st = cap.get(0).map(|m| m.start()).unwrap_or(0);
                if rs.iter().any(|&(a, b)| st >= a && st < b) {
                    continue;
                }
            }
            let target = cap
                .get(1)
                .map(|m| m.as_str().trim().to_string())
                .unwrap_or_default();
            if target.is_empty() {
                continue;
            }
            if let Some(t) = resolve_link_target(&target, &rels) {
                if t != *rel {
                    // 自引用不计（与反链同口径）
                    inbound.insert(t);
                }
            }
        }
    }
    let mut items: Vec<String> = Vec::new();
    let mut truncated = false;
    for (rel, _) in &md {
        if inbound.contains(rel) {
            continue;
        }
        if items.len() >= ORPHANS_MAX {
            truncated = true;
            break;
        }
        items.push(rel.clone());
    }
    items.sort();
    let count = items.len();
    let limit = unresolved_limit(args.get("limit").and_then(|v| v.as_f64()));
    Ok(orphan_text(count, &items, limit, truncated))
}

// ---------------------------------------------------------------------
// v3.81.0（需求池 #3 剩余②）：MCP「反链」（只读）—— 谁引用了我
//   · 判定零第二份：与孤岛/断链/图谱同一套解析（resolve_link_target + fence_ranges 跳围栏
//     + 自引用不计 + 同一引用者只记首次提及），与 links/index.js::computeBacklinks 同口径。
//   · 排序：按引用者 rel 升序、同文档按行号 —— JS 侧是扫描序、Rust 侧 list_docs 序不保证一致，
//     文案层统一排序才谈得上双端逐字对表。
//   · 只读：不写一个字节，也不提供「顺手补链」（MCP 面不许静默批量改写）。
//   · token 纪律：默认 40 篇、上限 200（复用 unresolved_limit，与断链/孤岛同口径）。
//   · 文案与 tools/glean-tools.js::backlinksText 逐字同口径（单测比整段）。
// ---------------------------------------------------------------------
const BACKLINKS_CTX: usize = 30; // 上下文片段：命中前后各 30 个字符（与 JS slice(±30) 同口径）
const BACKLINKS_MAX: usize = 200; // 与 links/index.js::MAX_BACKLINKS_PER_TARGET 同值
const BACKLINKS_READONLY_TAIL: &str = "只读清单，未改动任何文件。";

/// JS `raw.slice(idx-30, idx) + m[0] + raw.slice(idx+30)` 的等价物：按**字符**取前后各 ctx 个，
/// 返回连续区间。诚实差异：非 BMP 字符（emoji）与 JS 的 UTF-16 码元计数会差 1（登记在设计方案），
/// 门禁 fixture 只用 BMP 文本。
fn snippet_of(raw: &str, start: usize, end: usize, ctx: usize) -> String {
    let mut from = start;
    let mut n = 0usize;
    for (bi, _) in raw[..start].char_indices().rev() {
        if n >= ctx {
            break;
        }
        n += 1;
        from = bi;
    }
    let mut to = end;
    let mut m = 0usize;
    for (bi, c) in raw[end..].char_indices() {
        if m >= ctx {
            break;
        }
        m += 1;
        to = end + bi + c.len_utf8();
    }
    raw[from..to].to_string()
}

/// 反链清单 → 文本（纯拼接，零 IO；与 JS backlinksText 逐字同口径）
fn backlinks_text(rel: &str, mut items: Vec<(String, i64, String)>, limit: usize) -> String {
    if items.is_empty() {
        return format!("没有文档引用《{}》（孤岛文档）", rel);
    }
    items.sort_by(|a, b| if a.0 == b.0 { a.1.cmp(&b.1) } else { a.0.cmp(&b.0) });
    let count = items.len();
    let n = if limit == 0 {
        UNRESOLVED_LIMIT_DEFAULT
    } else {
        limit.min(UNRESOLVED_LIMIT_MAX)
    };
    let shown: Vec<&(String, i64, String)> = items.iter().take(n).collect();
    let mut lines: Vec<String> = vec![format!("《{}》被 {} 篇文档引用：", rel, count)];
    for it in &shown {
        lines.push(format!("- {}（第 {} 行）\n    …{}…", it.0, it.1, it.2));
    }
    if shown.len() < count {
        lines.push(format!("（只列前 {} 篇，共 {} 篇）", shown.len(), count));
    }
    lines.push(BACKLINKS_READONLY_TAIL.to_string());
    lines.join("\n")
}

fn exec_backlinks(app: &AppHandle, args: &Value) -> Result<String, String> {
    let lib = match crate::commands::active_lib(app) {
        Some(l) => l,
        None => return Ok("未选择文档库".to_string()),
    };
    if lib.get("single").and_then(|v| v.as_bool()).unwrap_or(false) {
        return Ok("单文件库没有跨文档双链".to_string());
    }
    let root = match lib_root(app) {
        Some(r) => r,
        None => return Ok("未选择文档库".to_string()),
    };
    let key = args
        .get("path")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let target_rel = match resolve_doc(app, &key) {
        Some(r) => r,
        None => return Ok(format!("未找到文档：{}", key)),
    };
    let docs = list_docs(app)?;
    // 与 JS scanMd 同集：只认 .md（txt / json 不进双链解析面）
    let md: Vec<(String, i64)> = docs
        .into_iter()
        .filter(|(rel, _)| rel.to_lowercase().ends_with(".md"))
        .collect();
    let rels: Vec<String> = md.iter().map(|(r, _)| r.clone()).collect();
    let re = Regex::new(r"\[\[([^\[\]|]+)(?:\|[^\[\]]*)?\]\]").unwrap();
    let mut items: Vec<(String, i64, String)> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    'outer: for (rel, _) in &md {
        let abs = match crate::ai_migrate::safe_join(&root, rel) {
            Some(p) => p,
            None => continue,
        };
        let raw = match std::fs::read(&abs) {
            Ok(b) => String::from_utf8_lossy(&b).to_string(),
            Err(_) => continue,
        };
        if !raw.contains("[[") {
            continue;
        }
        // 围栏代码块内的 [[示例]] 不算引用（与 JS computeBacklinks 同款）
        let ranges = fence_ranges(&raw);
        for cap in re.captures_iter(&raw) {
            if let Some(rs) = &ranges {
                let st = cap.get(0).map(|m| m.start()).unwrap_or(0);
                if rs.iter().any(|&(a, b)| st >= a && st < b) {
                    continue;
                }
            }
            let link = cap
                .get(1)
                .map(|m| m.as_str().trim().to_string())
                .unwrap_or_default();
            if link.is_empty() {
                continue;
            }
            match resolve_link_target(&link, &rels) {
                Some(t) if t == *rel => continue,   // 自引用不计（与反链同口径）
                Some(t) if t == target_rel => {}
                _ => continue,                      // 断链 / 歧义 / 指向别处
            }
            if items.len() >= BACKLINKS_MAX {
                break 'outer;
            }
            if seen.contains(rel) {
                continue; // 同一引用者只记首次提及（与 computeBacklinks 同口径）
            }
            let start = cap.get(0).map(|m| m.start()).unwrap_or(0);
            let end = cap.get(0).map(|m| m.end()).unwrap_or(start);
            let line = raw[..start].matches('\n').count() as i64 + 1;
            seen.insert(rel.clone());
            items.push((
                rel.clone(),
                line,
                snippet_of(&raw, start, end, BACKLINKS_CTX),
            ));
        }
    }
    let limit = unresolved_limit(args.get("limit").and_then(|v| v.as_f64()));
    Ok(backlinks_text(&target_rel, items, limit))
}

// ---------------------------------------------------------------------
// v3.22.0 写工具执行（append_diary —— 与 glean-tools.js callTool 逐字对齐）
// ---------------------------------------------------------------------

/// 模板缺省值（与 glean-tools.js ensureDiary 同款；{{date}} / {{weekday}} 双占位）
const DIARY_TEMPLATE_DEFAULT: &str = "# {{date}} {{weekday}}\n\n## 今日\n\n## 摘录\n\n## 相关\n";

fn exec_append_diary(app: &AppHandle, args: &Value) -> Result<String, String> {
    let content = args
        .get("content")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if content.is_empty() {
        return Ok("content 不能为空".to_string());
    }
    let root = lib_root(app).ok_or_else(|| "未选择文档库".to_string())?;
    let date = args
        .get("date")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| chrono::Local::now().format("%Y-%m-%d").to_string());
    let re = Regex::new(r"^(\d{4})-(\d{2})-(\d{2})$").unwrap();
    let caps = match re.captures(&date) {
        Some(c) => c,
        None => return Ok("日期不合法，需 YYYY-MM-DD".to_string()),
    };
    let (y, mo) = (caps[1].to_string(), caps[2].to_string());
    let rel = format!("日记/{}/{}/{}.md", y, format!("{}-{}", y, mo), date);
    let abs = crate::ai_migrate::safe_join(&root, &rel)
        .ok_or_else(|| "路径越界，拒绝写入".to_string())?;
    if !abs.exists() {
        // 建档（文件不存在会用模板创建）：{{date}} / {{weekday}}（周X）双占位
        let wd_num = chrono::Local::now()
            .weekday()
            .number_from_sunday(); // 1..=7，周日=1
        let wd = &"日一二三四五六"[(wd_num as usize - 1)..];
        let tpl = load_settings(app)
            .get("diaryTemplate")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| DIARY_TEMPLATE_DEFAULT.to_string());
        let content_out = tpl
            .replace("{{date}}", &date)
            .replace("{{weekday}}", &format!("周{}", wd));
        if let Some(dir) = abs.parent() {
            std::fs::create_dir_all(dir).map_err(|e| format!("失败：{}", e))?;
        }
        std::fs::write(&abs, content_out).map_err(|e| format!("失败：{}", e))?;
    }
    let stamp = chrono::Local::now().format("%H:%M").to_string();
    let mut f = std::fs::OpenOptions::new()
        .append(true)
        .open(&abs)
        .map_err(|e| format!("追加失败：{}", e))?;
    use std::io::Write;
    f.write_all(format!("\n\n## {} 记录\n\n{}\n", stamp, content).as_bytes())
        .map_err(|e| format!("追加失败：{}", e))?;
    Ok(format!("已追加到 {}（{} 段）", rel, stamp))
}

// ---------------------------------------------------------------------
// v3.86.0（需求池 #3 补充候选收尾，Obsidian「在指定标题下追加」对位）：标题小节追加（写）
// —— 与 tools/glean-tools.js appendUnderHeading / appendSection 同一份口径逐字对齐：
//   ① 只追加不改既有行；标题不存在（不新建）/ 重名歧义（不猜）明确报错；
//   ② 围栏代码块里的 `## x` 不算标题（复用 fence_ranges —— 反链/断链/图谱同一份掩码）；
//   ③ 只认 md/markdown（txt 无标题语法、json 追加毁结构）；写盘走 safe_join 限库。
// ---------------------------------------------------------------------

/// 标题行识别（与 JS APPEND_HEAD_RE 同形）：行首 ≤3 空格 + 1-6 个 # + 空格 + 标题文字
///（容尾部 `###` 收尾串）。注意：Rust 正则 `(.+?)` 懒惰量词与 JS 回溯行为一致。
fn append_section_head_re() -> Regex {
    Regex::new(r"^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$").unwrap()
}

#[derive(Debug)]
struct AppendPlan {
    text: String,
    heading_line: usize,
}

/// 纯正文变换（零 IO）：与 JS appendUnderHeading 同一份口径（EOL 保持 / 尾空行收敛 /
/// 小节终点 = 下一个同级或更高级标题）。
fn append_under_heading(raw: &str, heading: &str, content: &str) -> Result<AppendPlan, String> {
    let h = heading.trim();
    if h.is_empty() {
        return Err("heading 不能为空".to_string());
    }
    let c = content.replace("\r\n", "\n");
    let c = c.trim_matches('\n').trim().to_string();
    if c.is_empty() {
        return Err("content 不能为空".to_string());
    }
    let crlf = raw.contains("\r\n");
    let text = raw.replace("\r\n", "\n");
    let lines: Vec<&str> = text.split('\n').collect();
    let ranges = fence_ranges(&text);
    let mut line_starts: Vec<usize> = Vec::with_capacity(lines.len());
    let mut off = 0usize;
    for l in &lines {
        line_starts.push(off);
        off += l.len() + 1;
    }
    let in_fence = |i: usize| -> bool {
        match &ranges {
            None => false,
            Some(rs) => {
                let s = line_starts[i];
                rs.iter().any(|&(a, b)| s >= a && s < b)
            }
        }
    };
    let re = append_section_head_re();
    let mut head_idx: Option<usize> = None;
    let mut head_level = 0usize;
    let mut dups: Vec<usize> = Vec::new();
    for i in 0..lines.len() {
        if in_fence(i) {
            continue;
        }
        if let Some(m) = re.captures(lines[i]) {
            let t = m.get(2).map(|x| x.as_str().trim()).unwrap_or("");
            if t == h {
                if head_idx.is_none() {
                    head_idx = Some(i);
                    head_level = m.get(1).map(|x| x.as_str().len()).unwrap_or(0);
                }
                dups.push(i + 1);
            }
        }
    }
    let hi = match head_idx {
        Some(v) => v,
        None => {
            return Err(format!("未找到标题「{}」—— 不新建小节，未改动文件", h));
        }
    };
    if dups.len() > 1 {
        let shown: Vec<String> = dups.iter().take(5).map(|n| n.to_string()).collect();
        let ell = if dups.len() > 5 { "…" } else { "" };
        return Err(format!(
            "标题「{}」出现 {} 次（第 {}{} 行），歧义不猜，未改动文件",
            h,
            dups.len(),
            shown.join("、"),
            ell
        ));
    }
    // 小节终点：下一个**同级或更高级**标题（围栏外），否则到文件尾
    let mut end = lines.len();
    for i in hi + 1..lines.len() {
        if in_fence(i) {
            continue;
        }
        if let Some(m) = re.captures(lines[i]) {
            let lvl = m.get(1).map(|x| x.as_str().len()).unwrap_or(0);
            if lvl <= head_level {
                end = i;
                break;
            }
        }
    }
    // 尾部空行收敛：小节末尾已有一串空行 → 只补一个分隔空行
    let mut at = end;
    while at > hi + 1 && lines[at - 1].trim().is_empty() {
        at -= 1;
    }
    let mut out_lines: Vec<String> = lines[..at].iter().map(|s| s.to_string()).collect();
    out_lines.push(String::new());
    for cl in c.split('\n') {
        out_lines.push(cl.to_string());
    }
    if end < lines.len() {
        out_lines.push(String::new());
    }
    // ★ 后缀取 lines[end..]（小节边界之后），被收敛掉的空行不回填
    for l in &lines[end..] {
        out_lines.push(l.to_string());
    }
    let mut next = out_lines.join("\n");
    if crlf {
        next = next.replace('\n', "\r\n");
    }
    if text.ends_with('\n') && !next.ends_with('\n') {
        next.push_str(if crlf { "\r\n" } else { "\n" });
    }
    Ok(AppendPlan { text: next, heading_line: hi + 1 })
}

/// MCP append_section 执行（写）：寻址 → 扩展名拒 → 读 → 纯变换（不存在/歧义在此报错，
/// 零写盘）→ safe_join 限库 → 落盘。与 JS appendSection 同序同文案。
fn exec_append_section(app: &AppHandle, args: &Value) -> Result<String, String> {
    let root = lib_root(app).ok_or_else(|| "未选择文档库".to_string())?;
    let key = args
        .get("path")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let rel = match resolve_doc(app, &key) {
        Some(r) => r,
        None => return Ok(format!("未找到文档：{}", key)),
    };
    let lower = rel.to_lowercase();
    if !(lower.ends_with(".md") || lower.ends_with(".markdown")) {
        return Ok(format!(
            "拒绝：{} 不是 md/markdown 文档（txt 无标题语法、json 追加会毁结构），未改动文件",
            rel
        ));
    }
    let abs = match crate::ai_migrate::safe_join(&root, &rel) {
        Some(p) => p,
        None => return Ok(format!("读取失败：{}", rel)),
    };
    let raw = match std::fs::read_to_string(&abs) {
        Ok(s) => s,
        Err(_) => return Ok(format!("读取失败：{}", rel)),
    };
    let heading = args.get("heading").and_then(|v| v.as_str()).unwrap_or("");
    let content = args.get("content").and_then(|v| v.as_str()).unwrap_or("");
    let plan = match append_under_heading(&raw, heading, content) {
        Ok(p) => p,
        Err(e) => return Ok(e),
    };
    std::fs::write(&abs, plan.text.as_bytes()).map_err(|e| format!("写入失败：{}", e))?;
    Ok(format!(
        "已追加到 {} 的「{}」小节末尾（标题在第 {} 行）",
        rel,
        heading.trim(),
        plan.heading_line
    ))
}

/// 工具执行统一入口：只读 5 + 写工具三只（v3.23.0）；其余 wire 一律「未知工具」
/// v3.31.0：pub(crate) —— mcp_server.rs 无头 MCP server 的 tools/call 复用同一执行核心
/// （GUI 工具循环与外部 MCP 客户端同一把尺子，绝不两套实现）
pub(crate) fn exec_tool(app: &AppHandle, wire: &str, args: &Value) -> Result<String, String> {
    let id = wire_to_id(wire);
    match id.as_str() {
        "glean.append_diary" => return exec_append_diary(app, args),
        "glean.append_section" => return exec_append_section(app, args),
        "glean.meeting_extract_actions" => return exec_meeting_extract_actions(app, args),
        "glean.create_folder" => return exec_create_folder(app, args),
        // v3.38.0（M5.59）：MCP 阅读进度置位（写档；读走 exec_read_tool 免审批）
        "glean.reading_progress_set" => return exec_reading_progress_set(app, args),
        _ => {}
    }
    exec_read_tool(app, wire, args)
}

// ---------------------------------------------------------------------
// v3.23.0 写工具（迁移第三批收尾：meeting_extract_actions + create_folder
// —— 与 tools/glean-tools.js callTool / createFolder 逐字对齐）
// ---------------------------------------------------------------------

/// 拒绝文案里的「判定依据」——与 glean-tools.js MEET_MIN_CRITERIA 逐字节相同
/// （用户被拒后要知道该补什么，不能只说「不像」）。
const MEET_MIN_CRITERIA: &str = "判定依据：需至少满足一项 —— ①「| 参与人 | 姓名 |」表格行；\
②「**标签：** 会议…」标签行；③ 同时有「## 议题」与「## 结论与决议」小节。";

/// 行动项行（格式与会议模板示例行逐字节同口径）：
///   `- [ ] 事项描述 @负责人 截止 YYYY-MM-DD`（负责人 / 截止可缺）
/// 事项为空 → ''（绝不产出裸 `- [ ] `，那会被扫成一条空待办）
fn meeting_action_line(item: &Value) -> String {
    let clean = |v: &Value| -> String {
        let s = match v {
            Value::String(s) => s.clone(),
            Value::Null => String::new(),
            other => other.to_string(),
        };
        // 与 JS replace(/[\r\n\t]+/g,' ').replace(/\s+/g,' ').trim() 等价
        s.split_whitespace().collect::<Vec<_>>().join(" ")
    };
    let it = item.as_object();
    let text = it
        .and_then(|o| o.get("text"))
        .map(|v| clean(v))
        .unwrap_or_default();
    if text.is_empty() {
        return String::new();
    }
    let mut line = format!("- [ ] {}", text);
    let owner = it
        .and_then(|o| o.get("owner"))
        .map(|v| clean(v))
        .unwrap_or_default();
    let owner = owner.trim_start_matches('@').to_string();
    if !owner.is_empty() {
        line.push_str(&format!(" @{}", owner));
    }
    let due = it
        .and_then(|o| o.get("due"))
        .map(|v| clean(v))
        .unwrap_or_default();
    let due_re = Regex::new(r"^(\d{4})-(\d{2})-(\d{2})$").unwrap();
    if due_re.is_match(&due) {
        line.push_str(&format!(" 截止 {}", due));
    }
    line
}

/// 「待办」小节范围：[head, end) —— end = 下一个同级或更高级标题（或文末）。
/// 标题识别跳过代码围栏（与 main.js 扫描器同口径：围栏里的 ## 不是标题）。
fn meeting_section_range(lines: &[&str]) -> Option<(usize, usize)> {
    let fence_re = Regex::new(r"^\s*(```|~~~)").unwrap();
    let head_re = Regex::new(r"^(#{1,6})\s*").unwrap();
    let todo_re = Regex::new(r"(?i)^#{1,6}\s*(待办|待办事项|Action|TODO)").unwrap();
    let mut head: i64 = -1;
    let mut level: usize = 0;
    let mut fence = false;
    for (i, ln) in lines.iter().enumerate() {
        if fence_re.is_match(ln) {
            fence = !fence;
        }
        if fence {
            continue;
        }
        if let Some(c) = head_re.captures(ln) {
            let lv = c.get(1).map(|m| m.as_str().chars().count()).unwrap_or(0);
            if head >= 0 {
                if lv <= level {
                    return Some((head as usize, i));
                }
                continue;
            }
            if todo_re.is_match(ln) {
                head = i as i64;
                level = lv;
            }
        }
    }
    if head < 0 {
        None
    } else {
        Some((head as usize, lines.len()))
    }
}

/// 只往「待办」小节**末尾追加**行动项：既有行逐字保留、其他段 byte 级不动、绝不覆盖整篇。
/// 没有待办小节 → 在文末新建（不塞进无关段落）。
/// 抽不出（空数组 / 全是空事项）→ None 且 text 与输入逐字节相同（不许写空行）。
/// 返回 (created, 新全文, added)。
fn meeting_append_actions(raw: &str, items: Option<&Vec<Value>>) -> Option<(bool, String, usize)> {
    let mut list: Vec<String> = Vec::new();
    if let Some(arr) = items {
        for it in arr {
            let one = meeting_action_line(it);
            if !one.is_empty() {
                list.push(one);
            }
        }
    }
    if list.is_empty() {
        return None;
    }
    let lines: Vec<&str> = raw.split('\n').collect();
    match meeting_section_range(&lines) {
        None => {
            let mut out: Vec<String> = lines.iter().map(|s| s.to_string()).collect();
            while out.last().map(|l| l.trim().is_empty()).unwrap_or(false) {
                out.pop();
            }
            out.push(String::new());
            out.push("## 待办".to_string());
            out.push(String::new());
            for ln in &list {
                out.push(ln.clone());
            }
            out.push(String::new());
            Some((true, out.join("\n"), list.len()))
        }
        Some((head, end)) => {
            // 插入点 = 小节内最后一条非空行之后（空小节则紧跟标题下一行）
            let mut ins = head + 1;
            for i in head + 1..end {
                if !lines[i].trim().is_empty() {
                    ins = i + 1;
                }
            }
            let mut out: Vec<String> = Vec::with_capacity(lines.len() + list.len());
            for i in 0..ins {
                out.push(lines[i].to_string());
            }
            for ln in &list {
                out.push(ln.clone());
            }
            for i in ins..lines.len() {
                out.push(lines[i].to_string());
            }
            Some((false, out.join("\n"), list.len()))
        }
    }
}

/// 文档类型判定：只给「会议纪要」写行动项（别的文档一律拒绝）。
/// 三处签名任一命中即认：参与人表格行 / 会议类标签 / 议题 + 结论与决议双段。
/// 头部窗口取前 1200 **字符**（char 空间切片，绝不切进 UTF-8 边界）。
fn meeting_is_minutes(raw: &str) -> bool {
    let head: String = raw.chars().take(1200).collect();
    if !Regex::new(r"(?m)^\s*#\s+\S").unwrap().is_match(&head) {
        return false;
    }
    if Regex::new(r"\|\s*参与人\s*\|").unwrap().is_match(&head) {
        return true;
    }
    if Regex::new(r"\*\*标签：\*\*\s*会议").unwrap().is_match(&head) {
        return true;
    }
    Regex::new(r"(?m)^#{1,6}\s*议题\s*$").unwrap().is_match(&head)
        && Regex::new(r"(?m)^#{1,6}\s*(结论与决议|结论|决议)\s*$").unwrap().is_match(&head)
}

/// meeting_extract_actions 执行（与 glean-tools.js callTool 同名 case 逐字对齐）
fn exec_meeting_extract_actions(app: &AppHandle, args: &Value) -> Result<String, String> {
    let rel = args
        .get("rel")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if rel.is_empty() {
        return Ok("rel 不能为空".to_string());
    }
    let hit = match resolve_doc(app, &rel) {
        Some(h) => h,
        None => return Ok(format!("未找到文档：{}", rel)),
    };
    let raw = match read_doc(app, &hit) {
        Some(r) => r,
        None => return Ok(format!("读取失败：{}", hit)),
    };
    // 先判类型：非会议纪要一律拒绝（绝不往技术笔记 / 正文里写行动项）
    if !meeting_is_minutes(&raw) {
        return Ok(format!(
            "拒绝：{} 不像会议纪要，未改动文件。{} 补齐后再试。",
            hit, MEET_MIN_CRITERIA
        ));
    }
    let items = args.get("items").and_then(|v| v.as_array());
    let (created, text, added) = match meeting_append_actions(&raw, items) {
        Some(r) => r,
        None => {
            return Ok("没抽到行动项（正文里没有可执行的决议）—— 未改动文件".to_string());
        }
    };
    let root = lib_root(app).ok_or_else(|| "未选择文档库".to_string())?;
    let abs = crate::ai_migrate::safe_join(&root, &hit)
        .ok_or_else(|| format!("路径越界，拒绝写入：{}", hit))?;
    std::fs::write(&abs, text).map_err(|e| format!("写入失败：{}", e))?;
    Ok(format!(
        "已追加 {} 条行动项到 {}{}",
        added,
        hit,
        if created {
            "（文末新建了「## 待办」小节）".to_string()
        } else {
            " 的「## 待办」小节末尾".to_string()
        }
    ))
}

/// create_folder 执行（与 glean-tools.js createFolder + ai/index.js handler 逐字对齐）。
/// ★ 刻意不进 MCP toolDefs（toolDefs 是外部 MCP 暴露面，写文件夹不对外）；GUI 注册表专属。
fn exec_create_folder(app: &AppHandle, args: &Value) -> Result<String, String> {
    let arg_str = |k: &str| -> String {
        match args.get(k) {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Null) | None => String::new(),
            Some(other) => other.to_string(),
        }
    };
    let root = match lib_root(app) {
        Some(r) => r,
        None => return Ok("失败：未选择文档库".to_string()),
    };
    let name = arg_str("name").trim().to_string();
    if name.is_empty() || name == "." || name == ".." {
        return Ok("失败：文件夹名称不能为空".to_string());
    }
    if Regex::new(r#"[\\/:*?"<>|]"#).unwrap().is_match(&name) {
        return Ok("失败：名称不能包含 \\ / : * ? \" < > | 等字符".to_string());
    }
    // parent 允许多级（如 "日记/2026"），统一成正斜杠相对路径并做逐段越界检查
    let parent = arg_str("parent").trim().replace('\\', "/");
    let parent = parent.trim_matches('/').to_string();
    if !parent.is_empty() && parent.split('/').any(|seg| seg == "." || seg == "..") {
        return Ok("失败：父路径不合法".to_string());
    }
    let rel = if parent.is_empty() {
        name.clone()
    } else {
        format!("{}/{}", parent, name)
    };
    let abs = match crate::ai_migrate::safe_join(&root, &rel) {
        Some(p) => p,
        None => return Ok("失败：路径越出文档库范围".to_string()),
    };
    if abs.exists() {
        return Ok(format!("失败：同名文件夹已存在：{}", rel));
    }
    // recursive：父级缺失时一并建齐（AI 场景比 UI 的单级更友好）
    std::fs::create_dir_all(&abs).map_err(|e| format!("失败：{}", e))?;
    Ok(format!("已新建文件夹：{}", rel))
}

// ---------------------------------------------------------------------
// v3.38.0（M5.59）：MCP 阅读进度读/置（对标 Readwise Reader/Books API reading_progress
// 可读写）。存储复用 reading_migrate 的库内 .glean-reading/positions.json（与跨设备续读
// 同一份真源）；文案与 tools/glean-tools.js callTool 逐字对齐。
// ---------------------------------------------------------------------

/// 百分比整数：pct(0..1)×100 四舍五入（正数域与 JS Math.round 一致）
fn rp_percent(pct: f64) -> i64 {
    (pct * 100.0).round().max(0.0) as i64
}

/// 时间戳（毫秒）→ 本地 YYYY-MM-DD HH:mm（与 JS rpStampText 同口径）
fn rp_stamp(ts: i64) -> String {
    use chrono::TimeZone;
    match chrono::Local.timestamp_millis_opt(ts).single() {
        Some(dt) => dt.format("%Y-%m-%d %H:%M").to_string(),
        None => String::new(),
    }
}

fn exec_reading_progress_set(app: &AppHandle, args: &Value) -> Result<String, String> {
    let key = args.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let lib = match crate::commands::active_lib(app) {
        Some(l) => l,
        None => return Ok("未选择文档库".to_string()),
    };
    let rel = match resolve_doc(app, &key) {
        Some(r) => r,
        None => return Ok(format!("未找到文档：{}", key)),
    };
    let pct_raw = match args.get("pct").and_then(|v| v.as_f64()) {
        Some(p) if p.is_finite() => p,
        _ => return Ok("pct 必须是 0..1 之间的数字（如 0.62 表示 62%）".to_string()),
    };
    if lib.get("single").and_then(|v| v.as_bool()).unwrap_or(false) {
        return Ok(format!("单文件库不记录阅读位置：{}", rel));
    }
    let lib_path = lib.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if crate::commands::safe_join(&lib_path, &rel).is_err() {
        return Ok(format!("路径越界，拒绝写入：{}", rel));
    }
    let file = crate::reading_migrate::rd_file_of(&lib_path);
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("写入失败：{}", e))?;
    }
    let current = crate::reading_migrate::rd_read_positions(&lib_path);
    let now_ms = chrono::Utc::now().timestamp_millis();
    let next = crate::reading_migrate::rd_prune(
        &crate::reading_migrate::rd_merge(&current, &rel, pct_raw, now_ms),
        crate::reading_migrate::RD_MAX_ENTRIES,
    );
    std::fs::write(&file, serde_json::to_string(&json!({ "positions": next })).unwrap_or_default())
        .map_err(|e| format!("写入失败：{}", e))?;
    Ok(format!(
        "已置到 {}%：{}",
        rp_percent(crate::reading_migrate::rd_clamp_pct(pct_raw)),
        rel
    ))
}

// ---------------------------------------------------------------------
// v3.22.0 审批闸门（§7.2）—— 与 ai/index.js approvalGate 逐条对齐
// ---------------------------------------------------------------------

enum GateOutcome {
    Allowed,          // read 免审批 / session / always / once 批准
    Denied(String),   // 闸门拒绝（reason 逐字回填，拒绝是正常回路）
}

async fn approval_gate(
    app: &AppHandle,
    tool_id: &str,
    wire: &str,
    args: &Value,
    req_id: &str,
    turn: i64,
    call_id: &str,
    flag: &Arc<AtomicBool>,
) -> GateOutcome {
    // allowAppend 双重保险之二：即便模型硬调 append 家族，闸门也拒（逐臂精确文案，不许改）
    // v3.23.0：meeting_extract_actions 同为 append 写入口，纳入同一总闸（口径不变：缺省 fail-open）
    if tool_id == "glean.append_diary" && !append_allowed(app) {
        return GateOutcome::Denied("append_diary 已在设置中关闭（allowAppend=false）".to_string());
    }
    if tool_id == "glean.meeting_extract_actions" && !append_allowed(app) {
        return GateOutcome::Denied(
            "meeting_extract_actions 已在设置中关闭（allowAppend=false）".to_string(),
        );
    }
    // 只读免审批（本循环内 read 工具恒免；wire 档位与注册表 catalog 声明一致；
    // v3.23.0：写工具集三只均为 write 档——create_folder 不挂总闸、走常规审批）
    let side_effect = if WRITE_TOOL_IDS.contains(&tool_id) { "write" } else { "read" };
    if side_effect == "read" {
        return GateOutcome::Allowed; // decision: auto
    }
    // ① 本次会话允许（内存 Set，进程结束失效）② always 授权（settings.mcpGrants 落盘）
    if session_grants().lock().unwrap().contains(tool_id) {
        return GateOutcome::Allowed; // decision: session
    }
    if get_always_grant(app, tool_id) {
        return GateOutcome::Allowed; // decision: always
    }

    // 发 await：args 脱敏（原文仅走 ai:tool:detail 按需取；gate/execute 仍拿原文）
    let (red, did_redact) = redact_args(args);
    let mut ev = json!({
        "reqId": req_id, "phase": "await", "id": call_id, "name": wire,
        "args": red, "turn": turn,
        "policy": { "sideEffect": side_effect, "source": "builtin", "requiresApproval": true },
    });
    if did_redact {
        ev[REDACTED_FLAG] = json!(true);
    }
    let _ = app.emit("ai:tool", ev);

    // 等一个审批决策；超时（APPROVAL_MS）/ loop 中止 → fail-closed deny，且不留悬挂
    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    register_approval(call_id, tx);
    let decision = tokio::select! {
        r = rx => r.unwrap_or_else(|_| "deny".to_string()), // 发送端已摘（幂等乱序）→ 视同拒绝
        _ = tokio::time::sleep(Duration::from_millis(APPROVAL_TIMEOUT_MS)) => {
            "__timeout__".to_string()
        }
        _ = async {
            let mut tick = tokio::time::interval(Duration::from_millis(200));
            loop {
                tick.tick().await;
                if flag.load(Ordering::SeqCst) {
                    break;
                }
            }
        } => {
            "__abort__".to_string()
        }
    };
    remove_approval(call_id); // 决策后条目必须删干净（防泄漏）

    let (d, reason) = match decision.as_str() {
        "__timeout__" => ("deny".to_string(), "审批超时，已拒绝".to_string()),
        "__abort__" => ("deny".to_string(), DENY_CONTENT.to_string()),
        "once" | "session" | "always" => (decision.clone(), String::new()),
        _ => ("deny".to_string(), DENY_CONTENT.to_string()), // deny / 未知值 → fail-closed
    };
    // danger 禁 always/session → 强制 once（append_diary 是 write，不触发；语义单一实现）
    let d = effective_decision(side_effect, &d);
    if d == "deny" {
        return GateOutcome::Denied(if reason.is_empty() { DENY_CONTENT.to_string() } else { reason });
    }
    if d == "session" {
        session_grants().lock().unwrap().insert(tool_id.to_string());
    } else if d == "always" {
        set_always_grant(app, tool_id);
    }
    GateOutcome::Allowed
}

// ---------------------------------------------------------------------
// §7.7 脱敏（只作用于发给渲染层的 ai:tool 载荷；执行仍拿原文）
// ---------------------------------------------------------------------

// v3.26.0：cloud 通道的 UI 发起审批（cloud_migrate.rs）共用同一脱敏口径 → 开放 crate 内可见
pub(crate) fn redact_args(args: &Value) -> (Value, bool) {
    let key_re = Regex::new(SENSITIVE_KEY_RE).unwrap();
    let val_re = Regex::new(SENSITIVE_VALUE_RE).unwrap();
    let mut redacted = false;
    fn walk(v: &Value, key_re: &Regex, val_re: &Regex, redacted: &mut bool) -> Value {
        match v {
            Value::Array(a) => Value::Array(a.iter().map(|x| walk(x, key_re, val_re, redacted)).collect()),
            Value::Object(o) => {
                let mut out = serde_json::Map::new();
                for (k, val) in o {
                    let sensitive = key_re.is_match(k)
                        || (val.is_string() && val_re.is_match(val.as_str().unwrap_or("")));
                    if sensitive {
                        out.insert(k.clone(), json!(REDACTED_VALUE));
                        *redacted = true;
                        continue;
                    }
                    out.insert(k.clone(), walk(val, key_re, val_re, redacted));
                }
                Value::Object(out)
            }
            other => other.clone(),
        }
    }
    let value = walk(args, &key_re, &val_re, &mut redacted);
    (value, redacted)
}

/// §3.5 工具结果回填截断（先拼完整串，再 slice，再追加尾注）
fn clamp_text(s: &str) -> String {
    let total = s.chars().count();
    if total <= TOOL_RESULT_MAX_CHARS {
        return s.to_string();
    }
    let head: String = s.chars().take(TOOL_RESULT_MAX_CHARS).collect();
    format!("{}\n…[已截断]", head)
}

// ---------------------------------------------------------------------
// 工具循环（与 Electron runAgentLoop 逐条对齐）
// ---------------------------------------------------------------------

#[allow(clippy::too_many_arguments)]
pub(crate) async fn run_tool_loop(
    app: &AppHandle,
    client: &reqwest::Client,
    url: &str,
    key: &str,
    model: &str,
    req_id: &str,
    flag: &Arc<AtomicBool>,
    messages: Vec<Value>,
    opts: &Value,
    wire_tools: Vec<Value>,
    retry_max: i64,
    backoff_base: i64,
) -> Value {
    let max_turns = opts
        .get("maxTurns")
        .and_then(|v| v.as_f64())
        .map(|n| n as i64)
        .filter(|n| *n >= 1)
        .map(|n| n.min(HARD_MAX_TURNS))
        .unwrap_or(DEFAULT_MAX_TURNS);

    let mut working: Vec<Value> = messages;
    let mut degraded = false;
    let mut turns_used: i64 = 0;
    let mut last_text = String::new();
    let mut consec_fail: u32 = 0;
    let mut stop_reason: Option<&'static str> = None;
    let mut trace: Vec<Value> = Vec::new();
    let started = Instant::now();

    for turn in 1..=max_turns {
        if flag.load(Ordering::SeqCst) {
            stop_reason = Some("user-abort");
            break;
        }
        turns_used = turn;
        let send_tools = !degraded;
        let mut body = json!({ "model": model, "messages": working.clone(), "stream": true });
        if send_tools {
            body["tools"] = json!(wire_tools);
            body["tool_choice"] = json!("auto");
        }
        let mut r = run_chat_attempts(app, client, url, key, &body, req_id, flag, retry_max, backoff_base).await;

        // ③ 降级：端点不支持 tools（HTTP 400 且带 tools）→ 摘工具重试一次，degraded 如实上报
        let was_400 = r.get("code").and_then(|v| v.as_i64()) == Some(2002)
            && r.get("error").and_then(|v| v.as_str()).unwrap_or("").starts_with("HTTP 400");
        if !r.get("ok").and_then(|v| v.as_bool()).unwrap_or(false) && send_tools && was_400 {
            degraded = true;
            body.as_object_mut().map(|o| {
                o.remove("tools");
                o.remove("tool_choice");
            });
            r = run_chat_attempts(app, client, url, key, &body, req_id, flag, retry_max, backoff_base).await;
        }
        if !r.get("ok").and_then(|v| v.as_bool()).unwrap_or(false) {
            return r; // 请求级失败向上抛（与 Electron 相同：不包装）
        }
        if let Some(t) = r.get("text").and_then(|v| v.as_str()) {
            if !t.is_empty() {
                last_text = t.to_string();
            }
        }
        if flag.load(Ordering::SeqCst) {
            stop_reason = Some("user-abort");
            break;
        }
        let calls = r.get("toolCalls").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        if calls.is_empty() {
            stop_reason = None;
            return finish(app, req_id, turn, &last_text, degraded, stop_reason, &trace);
        }

        // ① assistant(tool_calls) 先入队（顺序错下一轮 400）；parseError 的回填空 arguments
        let mut tool_calls_wire: Vec<Value> = Vec::new();
        for c in &calls {
            let args_wire = if c.get("parseError").and_then(|v| v.as_bool()).unwrap_or(false) {
                json!({})
            } else {
                c.get("args").cloned().unwrap_or(json!({}))
            };
            tool_calls_wire.push(json!({
                "id": c.get("id").cloned().unwrap_or(json!("")),
                "type": "function",
                "function": {
                    "name": c.get("name").cloned().unwrap_or(json!("")),
                    "arguments": serde_json::to_string(&args_wire).unwrap_or_else(|_| "{}".to_string()),
                },
            }));
        }
        working.push(json!({
            "role": "assistant",
            "content": r.get("text").and_then(|v| v.as_str()).unwrap_or(""),
            "tool_calls": tool_calls_wire,
        }));

        // ② 逐个执行 + 回填 tool 消息
        for call in &calls {
            let call_id = call.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let call_name = call.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let parse_error = call.get("parseError").and_then(|v| v.as_bool()).unwrap_or(false);
            let args = call.get("args").cloned().unwrap_or(json!({}));

            // §7.7：事件载荷发前脱敏；执行拿原文
            let (red_args, did_redact) = redact_args(&args);
            let mut call_ev = json!({
                "reqId": req_id, "phase": "call", "id": call_id,
                "name": call_name, "args": red_args, "turn": turn,
            });
            if did_redact {
                call_ev[REDACTED_FLAG] = json!(true);
            }
            let _ = app.emit("ai:tool", call_ev);

            let t0 = Instant::now();
            // §7.7：在途原文留档（限 64 条，调用结束即清）——仅供 ai:tool:detail 按需取
            if !parse_error {
                remember_detail(&call_id, &args);
            }
            // 审批闸门（§7.2）：parse_error 不走闸（与 Electron 一致，直接按执行失败回填）；
            // phase:'await' 由闸门在真正需要等审批时发（read 免审批与已授权免问两路不多发）
            let gate = if parse_error {
                GateOutcome::Allowed
            } else {
                approval_gate(app, &wire_to_id(&call_name), &call_name, &args, req_id, turn, &call_id, flag).await
            };
            let denied = matches!(gate, GateOutcome::Denied(_));
            let deny_reason = match gate {
                GateOutcome::Denied(r) => Some(r),
                GateOutcome::Allowed => None,
            };
            let outcome: Result<String, String> = if parse_error {
                Err("工具参数不是合法 JSON".to_string())
            } else if let Some(r) = deny_reason.clone() {
                Err(r)
            } else {
                exec_tool(app, &call_name, &args)
            };
            forget_detail(&call_id);
            let gate_denied = denied;
            // 回填三分支（§7.2 拒绝是正常回路：denied 取闸门精确 reason，不加失败前缀；
            // §3.5 失败带 [工具执行失败] 前缀；成功文本化+截断）
            let (ok, err_text, content) = match outcome {
                Ok(text) => (true, None, clamp_text(&text)),
                Err(e) => (
                    false,
                    Some(e.clone()),
                    if gate_denied { e } else { format!("[工具执行失败] {}", e) },
                ),
            };
            let ms = t0.elapsed().as_millis() as i64;

            trace.push(json!({
                "turn": turn, "id": call_id, "name": call_name,
                "args": red_args, "ok": ok, "denied": denied,
                "error": err_text.clone(), "ms": ms,
            }));

            if denied {
                // ★ 裁定 3：denied 取闸门给的精确 reason（显式拒绝 / 超时 / allowAppend 关闭各归其位）
                let _ = app.emit("ai:tool", json!({
                    "reqId": req_id, "phase": "denied", "id": call_id,
                    "reason": err_text.clone().unwrap_or_else(|| "未获授权".to_string()), "turn": turn,
                }));
            } else {
                let _ = app.emit("ai:tool", json!({
                    "reqId": req_id, "phase": "result", "id": call_id, "ok": ok,
                    "summary": Value::Null,
                    "error": if ok { Value::Null } else { json!(err_text.clone().unwrap_or_else(|| "未知错误".to_string())) },
                    "turn": turn,
                }));
            }

            // 回填三分支（§7.2 拒绝是正常回路，content = 闸门精确 reason）
            working.push(json!({ "role": "tool", "tool_call_id": call_id, "content": content }));

            if ok { consec_fail = 0; } else { consec_fail += 1; }
        }
        if consec_fail >= CONSEC_FAIL_STOP {
            stop_reason = Some("tool-failures");
            break;
        }
        if started.elapsed().as_millis() >= WALL_MS {
            stop_reason = Some("wall-clock");
            break;
        }
    }

    if stop_reason.is_none() && turns_used >= max_turns {
        stop_reason = Some("max-turns");
    }
    finish(app, req_id, turns_used, &last_text, degraded, stop_reason, &trace)
}

fn finish(
    app: &AppHandle,
    req_id: &str,
    turns: i64,
    text: &str,
    degraded: bool,
    stop_reason: Option<&'static str>,
    trace: &[Value],
) -> Value {
    if let Some(reason) = stop_reason {
        // 唯一 aborted 发射口（与 Electron 相同：aborted 事件只发一次）
        let _ = app.emit("ai:tool", json!({
            "reqId": req_id, "phase": "aborted", "reason": reason, "turn": turns,
        }));
        return json!({
            "ok": true, "text": text, "turns": turns, "trace": trace,
            "aborted": reason,
            "degraded": if degraded { json!(true) } else { Value::Null },
        });
    }
    json!({
        "ok": true, "text": text, "turns": turns, "trace": trace,
        "degraded": if degraded { json!(true) } else { Value::Null },
    })
}

// ---------------------------------------------------------------------
// v3.23.0 纯函数单测（与 glean-tools.js _check_v3_meeting.js A 段同口径：
// 真跑产出、逐字段比对 —— 产出的行必须被既有 checkbox 扫描器原样解析回来）
// ---------------------------------------------------------------------
#[cfg(test)]
mod v3230_tests {
    use super::*;

    #[test]
    fn action_line_formats() {
        // 基本形：- [ ] text @owner 截止 due
        let it = json!({"text": "整理会议结论", "owner": "@张三", "due": "2026-11-20"});
        assert_eq!(meeting_action_line(&it), "- [ ] 整理会议结论 @张三 截止 2026-11-20");
        // owner 去多余 @；due 非 YYYY-MM-DD 不带「截止」
        let it2 = json!({"text": "发周报", "owner": "李四", "due": "下周三"});
        assert_eq!(meeting_action_line(&it2), "- [ ] 发周报 @李四");
        // 空 text → 空行（绝不产出裸 - [ ]）
        assert_eq!(meeting_action_line(&json!({"text": ""})), "");
        assert_eq!(meeting_action_line(&json!({})), "");
        // 多空白折叠
        let it3 = json!({"text": "a\r\nb\t c"});
        assert_eq!(meeting_action_line(&it3), "- [ ] a b c");
    }

    #[test]
    fn append_actions_no_section() {
        let raw = "标题\n\n正文尾行\n\n\n";
        let items = vec![json!({"text": "任务一"}), json!({"text": "任务二"})];
        let (created, text, added) = meeting_append_actions(raw, Some(&items)).unwrap();
        assert!(created);
        assert_eq!(added, 2);
        assert_eq!(text, "标题\n\n正文尾行\n\n## 待办\n\n- [ ] 任务一\n- [ ] 任务二\n");
    }

    #[test]
    fn append_actions_existing_section() {
        // 插入点 = 小节内最后一条非空行之后；下一级标题不动
        let raw = "# 会\n## 待办\n- [ ] 旧任务\n\n## 议题\n正文";
        let items = vec![json!({"text": "新任务"})];
        let (created, text, added) = meeting_append_actions(raw, Some(&items)).unwrap();
        assert!(!created);
        assert_eq!(added, 1);
        assert_eq!(text, "# 会\n## 待办\n- [ ] 旧任务\n- [ ] 新任务\n\n## 议题\n正文");
        // 空小节 → 紧跟标题下一行
        let raw2 = "# 会\n## 待办\n## 议题\n正文";
        let (_, text2, _) = meeting_append_actions(raw2, Some(&items)).unwrap();
        assert_eq!(text2, "# 会\n## 待办\n- [ ] 新任务\n## 议题\n正文");
    }

    #[test]
    fn append_actions_empty_items() {
        // 空数组 / 全空事项 → None（不许写空行、不改原文）
        assert!(meeting_append_actions("abc", Some(&Vec::new())).is_none());
        assert!(meeting_append_actions("abc", Some(&vec![json!({"text": " "})])).is_none());
        assert!(meeting_append_actions("abc", None).is_none());
    }

    #[test]
    fn section_range_skips_fence() {
        // 围栏里的 ## 不是标题（与 main.js 扫描器同口径）
        let lines = ["## 待办", "```", "## 结论与决议", "```", "尾"].iter().map(|s| *s).collect::<Vec<_>>();
        let (head, end) = meeting_section_range(&lines).unwrap();
        assert_eq!((head, end), (0, lines.len()));
        // 同级标题截断
        let lines2 = ["## 待办", "a", "## 结论与决议", "b"].iter().map(|s| *s).collect::<Vec<_>>();
        let (h2, e2) = meeting_section_range(&lines2).unwrap();
        assert_eq!((h2, e2), (0, 2));
    }

    #[test]
    fn is_minutes_signatures() {
        // ① 参与人表格行
        assert!(meeting_is_minutes("# 周会\n| 参与人 | 姓名 |\n|---|---|\n| 主讲 | 甲 |"));
        // ② 会议标签行
        assert!(meeting_is_minutes("# 会\n\n**标签：** 会议\n"));
        // ③ 议题 + 结论与决议双段
        assert!(meeting_is_minutes("# 会\n## 议题\nx\n## 结论与决议\ny"));
        // 只有议题 → 拒
        assert!(!meeting_is_minutes("# 会\n## 议题\nx\n## 其他\ny"));
        // 无一级标题 → 拒
        assert!(!meeting_is_minutes("## 议题\n## 结论与决议"));
        // 中文头窗 char 切片不 panic：1200 字符外放参与人表（不应误判为 false 前置崩）
        let mut far = String::from("# 会\n");
        for _ in 0..1199 { far.push('长'); }
        far.push_str("| 参与人 | 姓名 |");
        // 参与人在 1200 字符窗口之外 → 按口径不认（head 窗口即 1200 字符）
        assert!(!meeting_is_minutes(&far));
        let mut inner = String::from("# 会\n");
        for _ in 0..1100 { inner.push('长'); }
        inner.push_str("| 参与人 | 姓名 |");
        assert!(meeting_is_minutes(&inner));
    }
}

// ---------------------------------------------------------------------
// v3.38.0 纯函数单测（M5.59 阅读进度文案：百分比与时间戳与 JS 同口径）
// ---------------------------------------------------------------------
#[cfg(test)]
mod v3380_tests {
    use super::*;

    #[test]
    fn rp_percent_matches_js_round() {
        assert_eq!(rp_percent(0.62), 62);
        assert_eq!(rp_percent(0.61803), 62);
        assert_eq!(rp_percent(0.625), 63); // JS Math.round(62.5)=63（正数域 half-up）
        assert_eq!(rp_percent(1.0), 100);
        assert_eq!(rp_percent(0.0), 0);
    }

    #[test]
    fn rp_stamp_shape() {
        let s = rp_stamp(1699999999999);
        assert_eq!(s.len(), 16, "YYYY-MM-DD HH:mm = 16 字符");
        assert_eq!(s.as_bytes()[4], b'-');
        assert_eq!(s.as_bytes()[10], b' ');
        assert_eq!(s.as_bytes()[13], b':');
    }

    // ---- v3.42.0（M5.63）：MCP 划线库限流 / 文案 ----

    #[test]
    fn mk_mcp_limit_matches_js() {
        assert_eq!(mk_mcp_limit(None), 40); // 缺省 40（比 GUI 面板 200 更紧）
        assert_eq!(mk_mcp_limit(Some(0.0)), 40);
        assert_eq!(mk_mcp_limit(Some(-3.0)), 40);
        assert_eq!(mk_mcp_limit(Some(f64::NAN)), 40);
        assert_eq!(mk_mcp_limit(Some(99999.0)), 200); // 硬上限
        assert_eq!(mk_mcp_limit(Some(5.4)), 5);
        assert_eq!(mk_mcp_limit(Some(5.5)), 6); // 与 JS Math.round 同为 half-up
    }

    /// ★ 与 _check_v3420_mcp_marks.js 的 C1 段同一份 fixture 期望（改一处即双端红）
    #[test]
    fn marks_list_text_parity_with_electron_fixture() {
        let data = json!({
            "docs": [
                { "rel": "a.md", "marks": [
                    { "quote": "第一处划线", "before": "正文有 ", "after": " 和 " },
                    { "quote": "第二处", "before": " 和 ", "after": "。" }
                ] },
                { "rel": "b.md", "marks": [
                    { "quote": "另一句高亮", "before": "", "after": "" }
                ] }
            ],
            "matched": 3, "total": 3, "skippedBig": 0, "truncated": false, "message": ""
        });
        let plain = marks_list_text(&data, "", 3, 3, 0, false, false, false);
        assert_eq!(
            plain,
            "共 3 条划线\n\n## a.md（2 条）\n- 第一处划线\n- 第二处\n\n## b.md（1 条）\n- 另一句高亮"
        );
        // withContext=true：整行就是这一句（前后皆空）不给空上下文行
        let ctx = marks_list_text(&data, "", 3, 3, 0, false, true, false);
        assert_eq!(
            ctx,
            "共 3 条划线\n\n## a.md（2 条）\n- 第一处划线\n  ↳ 正文有 ▸ 和 \n- 第二处\n  ↳  和 ▸。\n\n## b.md（1 条）\n- 另一句高亮"
        );
        // 关键词 + 截断footer
        let cut = marks_list_text(&data, "第二", 5, 2, 1, true, false, false);
        assert!(cut.starts_with("共 5 条划线（关键词「第二」）"));
        assert!(cut.contains("（还有 3 条未列出 —— 用 kw 缩小范围，或调大 limit（上限 200））"));
        assert!(cut.contains("（1 个超过 2MB 的文件未扫描）"));
        // 空态两态
        assert_eq!(
            marks_list_text(&json!({}), "", 0, 0, 0, false, false, false),
            "（这个库里还没有划线 —— 正文里用 ==这样== 标出的句子会进划线库）"
        );
        assert_eq!(marks_list_text(&json!({}), "围栏", 0, 0, 0, false, false, false), "（没有匹配「围栏」的划线）");
        // v3.53.0 收藏线索出口：指针行 / threads=true 清单（与 JS marksListText 逐字同口径）/ matched=0 也给
        let d2 = json!({
            "docs": [], "matched": 0, "total": 0, "skippedBig": 0, "truncated": false,
            "threads": [
                { "term": "注意力", "title": "注意力机制与写作", "saved": 5, "alive": 4, "updated": "2026-11-18" },
                { "term": "记忆", "title": "间隔重复", "saved": 3, "alive": 0, "updated": "2026-11-12" }
            ]
        });
        let ptr = marks_list_text(&d2, "", 0, 0, 0, false, false, false);
        assert!(ptr.starts_with("（这个库里还没有划线"));
        assert!(ptr.contains("

（另有 2 条收藏线索 —— threads=true 列出）"), "matched=0 指针行也在");
        let listed = marks_list_text(&d2, "", 0, 0, 0, false, false, true);
        assert!(listed.contains("## 收藏的线索（2 条）"));
        assert!(listed.contains("- 「注意力机制与写作」[注意力] 存5仍在4 更新 2026-11-18"));
        assert!(listed.contains("- 「间隔重复」[记忆] 存3仍在0 更新 2026-11-12"));
        assert!(listed.contains("（引文不在列 —— 拿上面的词调 marks_list kw=<词> 按需取材）"));
        assert!(!listed.contains("- 第一处"), "compact 清单不给划线引文");
        let miss = marks_list_text(&json!({ "threads": [] }), "注意力", 0, 0, 0, false, false, true);
        assert_eq!(miss, "（没有匹配「注意力」的划线）

（没有匹配「注意力」的收藏线索）");
        let d3 = json!({
            "docs": [{ "rel": "a.md", "marks": [{ "quote": "句子", "before": "", "after": "" }] }],
            "matched": 1, "total": 1, "skippedBig": 0, "truncated": false,
            "threads": [ { "term": "注意力", "title": "注意力", "saved": 2, "alive": 2, "updated": "2026-11-18" } ]
        });
        let both = marks_list_text(&d3, "", 1, 1, 0, false, false, false);
        assert!(both.starts_with("共 1 条划线"));
        assert!(both.ends_with("（另有 1 条收藏线索 —— threads=true 列出）"), "收藏段在末尾");
    }
}

#[cfg(test)]
mod v3630_tests {
    use super::*;

    // ---- v3.63.0（需求池 #21 遗留②）：MCP 断链清单 ----

    #[test]
    fn unresolved_limit_matches_js() {
        assert_eq!(unresolved_limit(None), 40); // 缺省 40
        assert_eq!(unresolved_limit(Some(0.0)), 40);
        assert_eq!(unresolved_limit(Some(-7.0)), 40);
        assert_eq!(unresolved_limit(Some(f64::NAN)), 40);
        assert_eq!(unresolved_limit(Some(99999.0)), 200); // 硬上限
        assert_eq!(unresolved_limit(Some(5.5)), 6); // 与 JS Math.round 同为 half-up
    }

    /// v3.79.0：json 进文档口径（与 JS walk/resolveDoc 同权；md/txt 原样不回归）
    #[test]
    fn is_doc_name_and_strip_ext_json_parity() {
        assert!(is_doc_name("config.json"));
        assert!(is_doc_name("大写.JSON")); // 大小写不敏感，与 JS /i 同口径
        assert!(is_doc_name("a.md") && is_doc_name("a.markdown") && is_doc_name("a.txt"));
        assert!(!is_doc_name("x.pdf") && !is_doc_name("x.jsonl") && !is_doc_name("json"));
        assert_eq!(strip_doc_ext("config.JSON"), "config"); // 大小写不敏感剥后缀
        assert_eq!(strip_doc_ext("a.md"), "a");
        assert_eq!(strip_doc_ext("没有后缀"), "没有后缀");
    }

    /// 解析三分支与 JS resolveLinkTarget 同序：精确 rel → 文件名唯一 → 后缀唯一；歧义不认
    #[test]
    fn resolve_link_target_same_order_as_js() {
        let rels: Vec<String> = ["a.md", "子/b.md", "深/x/b.md", "c.md"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(resolve_link_target("a", &rels).as_deref(), Some("a.md")); // 文件名唯一
        assert_eq!(resolve_link_target("a.md", &rels).as_deref(), Some("a.md")); // 精确 rel
        assert_eq!(resolve_link_target("./a", &rels).as_deref(), Some("a.md")); // 剥 ./
        assert_eq!(resolve_link_target("子/b.md", &rels).as_deref(), Some("子/b.md")); // 精确路径
        assert_eq!(resolve_link_target("x/b", &rels).as_deref(), Some("深/x/b.md")); // 后缀唯一
        assert_eq!(resolve_link_target("b", &rels), None); // 同名歧义（两个 b.md）→ 不认
        assert_eq!(resolve_link_target("没有这篇", &rels), None);
        assert_eq!(resolve_link_target("", &rels), None); // 空目标
    }

    /// ★ 与 _check_v3630_unresolved_links.js 的 C1 段同一份 fixture 期望（改一处即双端红）
    #[test]
    fn unresolved_text_parity_with_electron_fixture() {
        let items: Vec<(String, String, i64)> = vec![
            ("a.md".to_string(), "不存在".to_string(), 2),
            ("b.md".to_string(), "同名".to_string(), 5),
        ];
        assert_eq!(
            unresolved_text(2, &items, 40, false),
            "共 2 处断链（2 篇文档）：\n- a.md\n  第 2 行 → [[不存在]]\n- b.md\n  第 5 行 → [[同名]]\n只读清单，未改动任何文件。"
        );
        // limit 生效：只列前 1 处 + 交代总数
        assert_eq!(
            unresolved_text(2, &items, 1, false),
            "共 2 处断链（1 篇文档）：\n- a.md\n  第 2 行 → [[不存在]]\n（只列前 1 处，共 2 处）\n只读清单，未改动任何文件。"
        );
        // 清单截断（200 上限）
        assert!(unresolved_text(2, &items, 40, true).contains("（清单上限 200 处，已截断）"));
        // 空态
        assert_eq!(unresolved_text(0, &[], 40, false), "（没有断链：库里所有 [[双链]] 都能解析到文档）");
    }

    /// v3.75.0（#3 剩余①）：orphan_text 口径 —— 与 _check_v3750_orphans.js 的 C1 段同一份
    ///   fixture 期望（改一处即双端红）。
    #[test]
    fn orphan_text_parity_with_electron_fixture() {
        let items = vec!["a/子.md".to_string(), "b.md".to_string()];
        // 全文：标题行 + 逐行 rel + 尾注
        assert_eq!(
            orphan_text(2, &items, 40, false),
            "共 2 篇孤岛文档（没有任何其他文档的双链指向它们）：\n- a/子.md\n- b.md\n只读清单，未改动任何文件。"
        );
        // limit 生效：只列前 1 篇 + 交代总数
        assert_eq!(
            orphan_text(2, &items, 1, false),
            "共 2 篇孤岛文档（没有任何其他文档的双链指向它们）：\n- a/子.md\n（只列前 1 篇，共 2 篇）\n只读清单，未改动任何文件。"
        );
        // 清单截断（200 上限）
        assert!(orphan_text(2, &items, 40, true).contains("（清单上限 200 篇，已截断）"));
        // 空态
        assert_eq!(orphan_text(0, &[], 40, false), "（没有孤岛：库里每篇文档都至少有一条入链）");
    }

    /// v3.81.0（#3 剩余②）：backlinks_text 口径 —— 与 _check_v3810_backlinks_tool.js 的 C1 段
    ///   同一份 fixture 期望（改一处即双端红）。
    #[test]
    fn backlinks_text_parity_with_electron_fixture() {
        let items: Vec<(String, i64, String)> = vec![
            ("笔记/乙.md".to_string(), 7, "前文 [[甲]] 后文".to_string()),
            ("甲.md".to_string(), 3, "开头 [[甲]] 结尾".to_string()),
        ];
        // 全文：标题行（篇数） + 按 from 排序的条目 + 尾注
        assert_eq!(
            backlinks_text("甲.md", items.clone(), 40),
            "《甲.md》被 2 篇文档引用：\n- 甲.md（第 3 行）\n    …开头 [[甲]] 结尾…\n- 笔记/乙.md（第 7 行）\n    …前文 [[甲]] 后文…\n只读清单，未改动任何文件。"
        );
        // limit 生效：只列前 1 篇 + 交代总数
        assert_eq!(
            backlinks_text("甲.md", items.clone(), 1),
            "《甲.md》被 2 篇文档引用：\n- 甲.md（第 3 行）\n    …开头 [[甲]] 结尾…\n（只列前 1 篇，共 2 篇）\n只读清单，未改动任何文件。"
        );
        // 空态（孤岛）
        assert_eq!(backlinks_text("甲.md", Vec::new(), 40), "没有文档引用《甲.md》（孤岛文档）");
    }

    /// v3.81.0：snippet_of 与 JS `slice(±30)` 同口径（BMP 文本按字符计数；中文不按字节）
    #[test]
    fn snippet_ctx_is_char_based() {
        let raw = "一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉[[甲]]ABC";
        let start = raw.find("[[甲]]").unwrap();
        let end = start + "[[甲]]".len();
        let s = snippet_of(raw, start, end, 4);
        assert_eq!(s, "午未申酉[[甲]]ABC");
    }

    /// v3.66.0（#21 遗留③）：fence_ranges 口径（与 JS fenceRangesOf 同语义，用例与专项门禁 §3 同源）
    #[test]
    fn fence_ranges_gfm_cases() {
        let inside = |rs: &[(usize, usize)], i: usize| rs.iter().any(|&(a, b)| i >= a && i < b);
        // 无围栏字面 → None（零开销路径）
        assert_eq!(fence_ranges("正文 [[a]]\n后文 [[b]]\n"), None);
        // ``` 围栏整段被掩，围栏外不掩
        let raw = "前文 [[a]]\n```js\n代码 [[b]]\n```\n后文 [[c]]\n";
        let rs = fence_ranges(raw).unwrap();
        assert_eq!(rs.len(), 1);
        assert!(!inside(&rs, raw.find("[[a]]").unwrap()));
        assert!(inside(&rs, raw.find("[[b]]").unwrap()));
        assert!(!inside(&rs, raw.find("[[c]]").unwrap()));
        // 未闭合围到文件尾
        let raw2 = "前文 [[a]]\n```\n[[b]]\n还在里面 [[c]]";
        let rs2 = fence_ranges(raw2).unwrap();
        assert!(inside(&rs2, raw2.find("[[b]]").unwrap()));
        assert!(inside(&rs2, raw2.find("[[c]]").unwrap()));
        assert!(!inside(&rs2, raw2.find("[[a]]").unwrap()));
        // ~~~ 围栏：``` 在里面不闭合（同字符才闭合），~~~ 才闭
        let raw3 = "~~~\n``` [[x]]\n~~~\n[[y]]";
        let rs3 = fence_ranges(raw3).unwrap();
        assert!(inside(&rs3, raw3.find("[[x]]").unwrap()));
        assert!(!inside(&rs3, raw3.find("[[y]]").unwrap()));
        // 更长的闭合 run（```` 闭 ```）
        let raw4 = "```\n[[x]]\n````\n[[y]]";
        let rs4 = fence_ranges(raw4).unwrap();
        assert!(inside(&rs4, raw4.find("[[x]]").unwrap()));
        assert!(!inside(&rs4, raw4.find("[[y]]").unwrap()));
        // 行首 2 空格缩进可开围栏；4 空格不行（CommonMark ≤3）
        let raw5 = "  ```\n[[x]]\n  ```\n[[y]]";
        let rs5 = fence_ranges(raw5).unwrap();
        assert!(inside(&rs5, raw5.find("[[x]]").unwrap()));
        assert!(!inside(&rs5, raw5.find("[[y]]").unwrap()));
        let raw6 = "    ```\n[[x]]\n```\n[[y]]";
        let rs6 = fence_ranges(raw6).unwrap();
        // 4 空格行不是围栏开启 → [[x]] 不被掩；后面的 ``` 未闭合 → 掩到文件尾（含 [[y]]）
        assert!(!inside(&rs6, raw6.find("[[x]]").unwrap()));
        assert!(inside(&rs6, raw6.find("[[y]]").unwrap()));
        // 闭合行带 info 串不是闭合（```js 不是闭合行）
        let raw7 = "```\n[[x]]\n```js\n[[y]]";
        let rs7 = fence_ranges(raw7).unwrap();
        assert!(inside(&rs7, raw7.find("[[y]]").unwrap()));
        // CRLF：\r 落在闭合判定里被 trim 吃掉，区间照常闭合
        let raw8 = "```\r\n[[x]]\r\n```\r\n[[y]]";
        let rs8 = fence_ranges(raw8).unwrap();
        assert!(inside(&rs8, raw8.find("[[x]]").unwrap()));
        assert!(!inside(&rs8, raw8.find("[[y]]").unwrap()));
    }

    /// v3.86.0（#3 补充候选收尾）：append_under_heading 口径 —— 与
    /// _check_v3860_append_section.js 的 JS 真跑同一份 fixture 期望（改一处即双端红）。
    #[test]
    fn append_section_parity_with_electron_fixture() {
        // 正常追加：插到「## 参考」小节末尾、与下一同级标题间收敛恰好一个空行
        let raw = "# 甲\n\n## 正文\n\n第一段。\n\n## 参考\n\n旧条目。\n\n## 备注\n\n完。\n";
        let p = append_under_heading(raw, "参考", "新条目。").unwrap();
        assert_eq!(p.heading_line, 7);
        assert_eq!(
            p.text,
            "# 甲\n\n## 正文\n\n第一段。\n\n## 参考\n\n旧条目。\n\n新条目。\n\n## 备注\n\n完。\n"
        );
        // 小节尾部空行收敛（原两个空行 → 追加后恰好一个）
        let raw2 = "# 甲\n\n## 参考\n\n旧条目。\n\n\n\n## 备注\n";
        let p2 = append_under_heading(raw2, "参考", "新条目。").unwrap();
        assert_eq!(p2.text, "# 甲\n\n## 参考\n\n旧条目。\n\n新条目。\n\n## 备注\n");
        // 小节到文件尾（无下一标题）+ 保持原文末换行
        let raw3 = "# 甲\n\n## 参考\n\n旧条目。\n";
        let p3 = append_under_heading(raw3, "参考", "新条目。").unwrap();
        assert_eq!(p3.text, "# 甲\n\n## 参考\n\n旧条目。\n\n新条目。\n");
        // 标题不存在 → 不新建
        let e1 = append_under_heading(raw, "不存在", "x").unwrap_err();
        assert_eq!(e1, "未找到标题「不存在」—— 不新建小节，未改动文件");
        // 重名歧义 → 不猜
        let raw4 = "# 甲\n\n## 参考\n\n一。\n\n## 备注\n\n## 参考\n\n二。\n";
        let e2 = append_under_heading(raw4, "参考", "x").unwrap_err();
        assert_eq!(e2, "标题「参考」出现 2 次（第 3、9 行），歧义不猜，未改动文件");
        // 更高级标题截断小节（## 里的 ### 算同小节；# 是更高一级）
        let raw5 = "# 甲\n\n## 参考\n\n### 子节\n\n子内容。\n\n# 乙\n";
        let p5 = append_under_heading(raw5, "参考", "新条目。").unwrap();
        assert_eq!(p5.text, "# 甲\n\n## 参考\n\n### 子节\n\n子内容。\n\n新条目。\n\n# 乙\n");
        // 围栏代码块里的 ## 参考 不算标题
        let raw6 = "# 甲\n\n```md\n## 参考\n```\n\n## 参考\n\n正文。\n";
        let p6 = append_under_heading(raw6, "参考", "新条目。").unwrap();
        assert_eq!(p6.heading_line, 7);
        assert_eq!(p6.text, "# 甲\n\n```md\n## 参考\n```\n\n## 参考\n\n正文。\n\n新条目。\n");
        // CRLF 保持 + 末换行保持
        let raw7 = "# 甲\r\n\r\n## 参考\r\n\r\n旧条目。\r\n";
        let p7 = append_under_heading(raw7, "参考", "新条目。").unwrap();
        assert_eq!(p7.text, "# 甲\r\n\r\n## 参考\r\n\r\n旧条目。\r\n\r\n新条目。\r\n");
        // 入参守卫
        assert_eq!(append_under_heading(raw, "", "x").unwrap_err(), "heading 不能为空");
        assert_eq!(append_under_heading(raw, "参考", "  \n ").unwrap_err(), "content 不能为空");
    }
}
