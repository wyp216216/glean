// =====================================================================
// ai_migrate2.rs —— v3.17.0「会话/轨迹 + git + 引用 + 多模态」Tauri 迁移（18 通道）
//
// 接续 ai_migrate.rs（v3.16.0 首批 10 通道），把与工具注册表无耦合的中等通道迁齐，
// 与 Electron 侧 ai/session.js / ai/trace.js / git/index.js / ai-ext/index.js 逐行为对齐：
//
//   会话 8：ai_session_list / get / save / delete / migrate / clear / stats / title
//           （ai-sessions.json；损坏改名留档 .corrupt-*；留档失败拒绝一切写入 1009/1010）
//   轨迹 2：ai_trace_list / ai_trace_export（ai-traces/<sessionId>.jsonl 只读）
//   git  4：git_status / commit / push / log（spawn git CLI；提交信息清洗防注入；
//           错误过 redactSecrets；素材/ 顶层目录整条跳过）
//   引用 2：ai_refs_pick（系统 dialog 锁 md）/ ai_refs_read（rels safeJoin + paths，
//           每文件 8192 字截断带 truncated 标记）
//   多模态2：ai_ocr / ai_image（复用 ai-config.json + DPAPI 解密；请求全在 Rust 侧，
//           绝不写盘，结果 dataUrl 回渲染层存库走既有 assets 通道）
//
// 已知未迁移（保持诚实 PENDING，不伪造）：工具注册表全家（tools catalog / 审批 /
//   对话内工具循环 / MCP 服务端含 --glean-mcp 自检）、云空间 8、图床与文档同步
//   （sync/getSync/setSync/uploadImage）、scene / assets。
// =====================================================================

use crate::ai_migrate::{endpoint_of, get_key, key_required_of, load_cfg, safe_join};
use crate::commands::{active_lib, config_dir, find_lib, lib_path_of};
use base64::Engine;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use tauri::AppHandle;

const SESSION_FORMAT_VERSION: i64 = 1;
const LEGACY_KEY: &str = "glean-ai-chat-log-v1"; // 渲染层 localStorage 旧键（迁移源）
const SESSION_MAX: usize = 30;
const MSG_MAX: usize = 40;
const SESSION_CORRUPT_CODE: i64 = 1009;
const SESSION_REJECT_CODE: i64 = 1010;
const REF_FILE_MAX_CHARS: usize = 8192;
const IMAGE_MAX_BYTES: u64 = 4 * 1024 * 1024; // 4MB
const OCR_PROMPT: &str = "请提取这张图片中的所有文字，原样输出，不要翻译、不要解释、不要包裹代码围栏。";
const COMMIT_MSG_MAX: usize = 200;
const AUTHOR_NAME: &str = "摘抄集同步";
const AUTHOR_EMAIL: &str = "sync@excerpt.local";
const GITIGNORE: &str = "Desktop.ini\nThumbs.db\n$RECYCLE.BIN/\n*.tmp\n~$*\n";

// ---------------------------------------------------------------------
// 通用小件
// ---------------------------------------------------------------------

/// Electron sync/errors.js redactSecrets 逐条对齐（regex crate 语义一致）
pub(crate) fn redact_secrets(input: &str) -> String {
    let s = input.to_string();
    let s = regex::Regex::new(r"(ghp_|gho_|github_pat_)[A-Za-z\d_]{16,}")
        .unwrap()
        .replace_all(&s, "***")
        .to_string();
    let s = regex::Regex::new(r"(access_token=)[A-Za-z\d_\-]{8,}")
        .unwrap()
        .replace_all(&s, "$1***")
        .to_string();
    let s = regex::Regex::new(r"(?i)(authorization\s*:\s*)\S+")
        .unwrap()
        .replace_all(&s, "$1***")
        .to_string();
    let s = regex::Regex::new(r"(https?://)[^\s/@]+:[^\s/@]+@")
        .unwrap()
        .replace_all(&s, "$1***@")
        .to_string();
    regex::Regex::new(r"(https?://)[^\s/@]+@")
        .unwrap()
        .replace_all(&s, "$1***@")
        .to_string()
}

/// unix 秒 → ISO-8601 UTC（等价 new Date(ts*1000).toISOString()）
fn iso_of_unix(secs: i64) -> String {
    chrono::DateTime::from_timestamp(secs, 0)
        .map(|d| d.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
        .unwrap_or_default()
}


/// js str(v, d)：字符串取值兜底
fn jstr(v: Option<&Value>, d: &str) -> String {
    v.and_then(|x| x.as_str()).unwrap_or(d).to_string()
}

/// js num(v, d)：有限数字取值兜底
fn jnum(v: Option<&Value>, d: f64) -> f64 {
    v.and_then(|x| x.as_f64()).filter(|n| n.is_finite()).unwrap_or(d)
}

/// 素材顶层目录判据（storyboard/index.js isMaterialRel 唯一真源：只认顶层 `素材/` 前缀）
fn is_material_rel(p: &str) -> bool {
    let t = p.replace('\\', "/");
    t == "素材" || t.starts_with("素材/")
}

// ---------------------------------------------------------------------
// ④ 会话持久化（ai/session.js 纯函数区平移）
// ---------------------------------------------------------------------

fn session_file(app: &AppHandle) -> PathBuf {
    config_dir(app).join("ai-sessions.json")
}

/// normalizeSession：无 id → None；msgs 只留 {role, content} 且截尾 40
fn normalize_session(raw: &Value) -> Option<Value> {
    let obj = raw.as_object()?;
    let id = jstr(obj.get("id"), "");
    if id.is_empty() {
        return None;
    }
    let msgs: Vec<Value> = obj
        .get("msgs")
        .and_then(|m| m.as_array())
        .map(|arr| {
            arr.iter()
                .filter(|m| m.is_object())
                .map(|m| {
                    let mo = m.as_object().unwrap();
                    json!({
                        "role": jstr(mo.get("role"), ""),
                        "content": jstr(mo.get("content"), ""),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let msgs = if msgs.len() > MSG_MAX { msgs[msgs.len() - MSG_MAX..].to_vec() } else { msgs };
    // 字段顺序与 Electron normalizeSession 一致：id,t0,t1,doc,title,msgs
    Some(json!({
        "id": id,
        "t0": jnum(obj.get("t0"), 0.0),
        "t1": jnum(obj.get("t1"), 0.0),
        "doc": jstr(obj.get("doc"), ""),
        "title": jstr(obj.get("title"), ""),
        "msgs": msgs,
    }))
}

/// mergeSessions：同 id 取 t1 更新者（>=）；按 t1 倒序；截断 30
fn merge_sessions(existing: &[Value], incoming: &[Value]) -> Vec<Value> {
    let mut by_id: Map<String, Value> = Map::new();
    let mut order: Vec<String> = Vec::new();
    let add = |raw: &Value, by: &mut Map<String, Value>, ord: &mut Vec<String>| {
        if let Some(s) = normalize_session(raw) {
            let id = jstr(s.get("id"), "");
            let t1 = s.get("t1").and_then(|v| v.as_f64()).unwrap_or(0.0);
            match by.get(&id) {
                Some(prev) => {
                    let pt1 = prev.get("t1").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    if t1 >= pt1 {
                        by.insert(id.clone(), s);
                    }
                }
                None => {
                    ord.push(id.clone());
                    by.insert(id, s);
                }
            }
        }
    };
    for raw in existing {
        add(raw, &mut by_id, &mut order);
    }
    for raw in incoming {
        add(raw, &mut by_id, &mut order);
    }
    let mut list: Vec<Value> = by_id.values().cloned().collect();
    list.sort_by(|a, b| {
        let ta = a.get("t1").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let tb = b.get("t1").and_then(|v| v.as_f64()).unwrap_or(0.0);
        tb.partial_cmp(&ta).unwrap_or(std::cmp::Ordering::Equal)
    });
    list.truncate(SESSION_MAX);
    list
}

/// readStore 三态分流：ENOENT=合法空库；损坏=改名留档（moved）；其它读取错误=corrupt:false+error
/// 返回 (sessions, corrupt, moved, error)
fn read_store(file: &Path) -> (Vec<Value>, bool, bool, String) {
    let raw = match std::fs::read_to_string(file) {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return (Vec::new(), false, true, String::new()),
        Err(e) => return (Vec::new(), false, true, format!("读取失败：{}", e)),
    };
    let parsed: Result<Value, _> = serde_json::from_str(&raw);
    let structurally_ok = matches!(&parsed, Ok(v) if v.get("sessions").map(|s| s.is_array()).unwrap_or(false));
    let err_text = match &parsed {
        Err(e) => format!("JSON 解析失败：{}", e),
        Ok(_) => "结构不符（sessions 非数组）".to_string(),
    };
    if let (Ok(obj), true) = (parsed, structurally_ok) {
        let sessions = obj
            .get("sessions")
            .and_then(|s| s.as_array())
            .map(|a| merge_sessions(&[], a))
            .unwrap_or_default();
        return (sessions, false, true, String::new());
    }
    // 损坏：改名留档（绝不覆写）；失败则拒绝一切写入
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let corrupt_path = file.with_file_name(format!(
        "{}.corrupt-{}",
        file.file_name().and_then(|n| n.to_str()).unwrap_or("ai-sessions.json"),
        stamp
    ));
    let moved = std::fs::rename(file, &corrupt_path).is_ok();
    (
        Vec::new(),
        true,
        moved,
        if moved {
            format!("{}（坏文件已留档）", err_text)
        } else {
            format!("{}（坏文件留档失败，已拒绝一切写入以免覆盖）", err_text)
        },
    )
}

/// writeStore：自动建目录 + 原子写（tmp → rename）；失败清残留
fn write_store(file: &Path, sessions: &[Value]) -> bool {
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let store = json!({ "v": SESSION_FORMAT_VERSION, "sessions": sessions });
    let tmp = file.with_extension("json.tmp");
    let ok = std::fs::write(&tmp, serde_json::to_string_pretty(&store).unwrap_or_default())
        .and_then(|_| std::fs::rename(&tmp, file))
        .is_ok();
    if !ok {
        let _ = std::fs::remove_file(&tmp);
    }
    ok
}

/// fallbackTitle：LLM 关时以首条 user 消息作标题（空白折叠 → 截 24 字）
fn fallback_title(session: &Value) -> String {
    if let Some(t) = session.get("title").and_then(|v| v.as_str()) {
        if !t.is_empty() {
            return t.to_string();
        }
    }
    let first = session
        .get("msgs")
        .and_then(|m| m.as_array())
        .and_then(|arr| {
            arr.iter()
                .find(|m| m.get("role").and_then(|r| r.as_str()) == Some("user") && m.get("content").map(|c| !c.as_str().unwrap_or("").is_empty()).unwrap_or(false))
        })
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .unwrap_or("");
    let folded = first.split_whitespace().collect::<Vec<_>>().join(" ");
    let t: String = folded.chars().take(24).collect();
    if t.is_empty() { "未命名会话".to_string() } else { t }
}

/// statsOfSessions：{ count, msgs, docs, spanT0, spanT1 }
fn stats_of_sessions(list: &[Value]) -> Value {
    let mut count = 0i64;
    let mut msgs = 0i64;
    let mut docs = std::collections::HashSet::new();
    let mut span_t0 = 0f64;
    let mut span_t1 = 0f64;
    for s in list {
        count += 1;
        msgs += s.get("msgs").and_then(|m| m.as_array()).map(|a| a.len()).unwrap_or(0) as i64;
        if let Some(d) = s.get("doc").and_then(|v| v.as_str()) {
            if !d.is_empty() {
                docs.insert(d.to_string());
            }
        }
        let t0 = s.get("t0").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let t1 = s.get("t1").and_then(|v| v.as_f64()).unwrap_or(0.0);
        if t0 != 0.0 && (span_t0 == 0.0 || t0 < span_t0) {
            span_t0 = t0;
        }
        if t1 > span_t1 {
            span_t1 = t1;
        }
    }
    json!({ "count": count, "msgs": msgs, "docs": docs.len(), "spanT0": span_t0, "spanT1": span_t1 })
}

/// titleSourceText：拼「用户：/助手：内容」，受 maxChars 约束（缺省 2000）
fn title_source_text(session: &Value, max_chars: usize) -> String {
    let cap = if max_chars > 0 { max_chars } else { 2000 };
    let mut parts: Vec<String> = Vec::new();
    let mut joined = String::new();
    if let Some(msgs) = session.get("msgs").and_then(|m| m.as_array()) {
        for m in msgs {
            let content = m.get("content").and_then(|c| c.as_str()).unwrap_or("");
            if content.is_empty() {
                continue;
            }
            let role = if m.get("role").and_then(|r| r.as_str()) == Some("user") { "用户" } else { "助手" };
            parts.push(format!("{}：{}", role, content));
            joined = parts.join("\n");
            if joined.chars().count() >= cap {
                break;
            }
        }
    }
    joined.chars().take(cap).collect()
}

/// querySessions：q 关键字（title/doc/msgs content 不区分大小写包含）+ t1 倒序 + limit
fn query_sessions(sessions: &[Value], q: &str, limit: Option<usize>) -> Vec<Value> {
    let ql = q.trim().to_lowercase();
    let mut list: Vec<Value> = sessions
        .iter()
        .filter(|s| {
            if ql.is_empty() {
                return true;
            }
            let mut hay = String::new();
            hay.push_str(s.get("title").and_then(|v| v.as_str()).unwrap_or(""));
            hay.push(' ');
            hay.push_str(s.get("doc").and_then(|v| v.as_str()).unwrap_or(""));
            if let Some(msgs) = s.get("msgs").and_then(|m| m.as_array()) {
                for m in msgs {
                    if let Some(c) = m.get("content").and_then(|c| c.as_str()) {
                        hay.push(' ');
                        hay.push_str(c);
                    }
                }
            }
            hay.to_lowercase().contains(&ql)
        })
        .cloned()
        .collect();
    list.sort_by(|a, b| {
        let ta = a.get("t1").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let tb = b.get("t1").and_then(|v| v.as_f64()).unwrap_or(0.0);
        tb.partial_cmp(&ta).unwrap_or(std::cmp::Ordering::Equal)
    });
    if let Some(l) = limit {
        list.truncate(l);
    }
    list
}

// ---------------------------------------------------------------------
// ⑤ Trajectory 事件流（ai/trace.js 平移；本批只做读侧，写侧随工具循环批）
// ---------------------------------------------------------------------

fn trace_dir(app: &AppHandle) -> PathBuf {
    config_dir(app).join("ai-traces")
}

/// trace.js safeId：会话 id → 文件名安全化
fn safe_id(id: &str) -> String {
    let s: String = id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') { c } else { '_' })
        .take(80)
        .collect();
    if s.is_empty() { "default".to_string() } else { s }
}

fn trace_file_path(dir: &Path, session_id: &str) -> PathBuf {
    dir.join(format!("{}.jsonl", safe_id(session_id)))
}

/// parseJsonl：逐行解析；空行跳过；畸形行计 bad（不抛错）
fn parse_jsonl(text: &str) -> (Vec<Value>, usize) {
    let mut events = Vec::new();
    let mut bad = 0usize;
    for line in text.split('\n') {
        let s = line.trim();
        if s.is_empty() {
            continue;
        }
        match serde_json::from_str::<Value>(s) {
            Ok(v) => events.push(v),
            Err(_) => bad += 1,
        }
    }
    (events, bad)
}

fn read_events(file: &Path) -> (Vec<Value>, usize) {
    match std::fs::read_to_string(file) {
        Ok(t) => parse_jsonl(&t),
        Err(_) => (Vec::new(), 0),
    }
}

/// trace.js statsOf：{ total, byPhase, byTool, failures, denied, totalMs }
fn trace_stats(events: &[Value]) -> Value {
    let mut by_phase: Map<String, Value> = Map::new();
    let mut by_tool: Map<String, Value> = Map::new();
    let mut failures = 0i64;
    let mut denied = 0i64;
    let mut total_ms = 0i64;
    for e in events {
        let ph = e.get("phase").and_then(|v| v.as_str()).unwrap_or("unknown").to_string();
        *by_phase.entry(ph.clone()).or_insert(json!(0)) = json!(by_phase.get(&ph).and_then(|v| v.as_i64()).unwrap_or(0) + 1);
        let name = e.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if ph == "call" && !name.is_empty() {
            let entry = by_tool.entry(name.clone()).or_insert_with(|| json!({"calls":0,"ok":0,"fail":0,"denied":0,"ms":0}));
            let calls = entry.get("calls").and_then(|v| v.as_i64()).unwrap_or(0);
            entry["calls"] = json!(calls + 1);
        }
        if ph == "result" {
            if e.get("ok") == Some(&json!(false)) {
                failures += 1;
            }
            if let Some(ms) = e.get("ms").and_then(|v| v.as_i64()) {
                total_ms += ms;
            }
            if !name.is_empty() {
                if let Some(entry) = by_tool.get_mut(&name) {
                    let ok_n = entry.get("ok").and_then(|v| v.as_i64()).unwrap_or(0);
                    let fail_n = entry.get("fail").and_then(|v| v.as_i64()).unwrap_or(0);
                    let ms_n = entry.get("ms").and_then(|v| v.as_i64()).unwrap_or(0);
                    if e.get("ok") == Some(&json!(false)) {
                        entry["fail"] = json!(fail_n + 1);
                    } else {
                        entry["ok"] = json!(ok_n + 1);
                    }
                    if let Some(ms) = e.get("ms").and_then(|v| v.as_i64()) {
                        entry["ms"] = json!(ms_n + ms);
                    }
                }
            }
        }
        if ph == "denied" {
            denied += 1;
            if !name.is_empty() {
                if let Some(entry) = by_tool.get_mut(&name) {
                    let d = entry.get("denied").and_then(|v| v.as_i64()).unwrap_or(0);
                    entry["denied"] = json!(d + 1);
                }
            }
        }
    }
    json!({ "total": events.len(), "byPhase": by_phase, "byTool": by_tool, "failures": failures, "denied": denied, "totalMs": total_ms })
}

/// trace.js exportText：jsonl（缺省）| md
fn export_text(events: &[Value], format: &str) -> String {
    if format == "md" {
        let mut out = vec!["# Trajectory".to_string(), String::new()];
        for e in events {
            let head = format!(
                "- [{}] {}",
                e.get("phase").and_then(|v| v.as_str()).unwrap_or("?"),
                e.get("name").and_then(|v| v.as_str()).or_else(|| e.get("id").and_then(|v| v.as_str())).unwrap_or("")
            );
            let mut line = head;
            if let Some(err) = e.get("error").and_then(|v| v.as_str()) {
                line.push_str(&format!("  {}", err));
            }
            if let Some(ms) = e.get("ms").and_then(|v| v.as_i64()) {
                line.push_str(&format!("  {}ms", ms));
            }
            out.push(line);
        }
        return out.join("\n");
    }
    events
        .iter()
        .map(|e| serde_json::to_string(e).unwrap_or_default())
        .collect::<Vec<_>>()
        .join("\n")
}

// ---------------------------------------------------------------------
// 命令：会话 8 + 轨迹 2
// ---------------------------------------------------------------------

#[tauri::command]
pub fn ai_session_list(app: AppHandle, args: Vec<Value>) -> Value {
    let o = args.get(0).cloned().unwrap_or(json!({}));
    let (sessions, _c, _m, _e) = read_store(&session_file(&app));
    let limit = o.get("limit").and_then(|v| v.as_f64()).filter(|n| *n >= 0.0).map(|n| n as usize);
    let q = o.get("q").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let list = query_sessions(&sessions, &q, limit);
    let with_titles: Vec<Value> = list
        .iter()
        .map(|s| {
            let mut obj = s.clone();
            let title = jstr(s.get("title"), "");
            if title.is_empty() {
                obj["title"] = json!(fallback_title(s));
            }
            obj
        })
        .collect();
    json!({ "ok": true, "v": SESSION_FORMAT_VERSION, "count": with_titles.len(), "total": sessions.len(), "sessions": with_titles })
}

#[tauri::command]
pub fn ai_session_get(app: AppHandle, args: Vec<Value>) -> Value {
    let id = args.get(0).and_then(|v| v.as_str()).unwrap_or("");
    let (sessions, _c, _m, _e) = read_store(&session_file(&app));
    match sessions.iter().find(|s| jstr(s.get("id"), "") == id) {
        Some(s) => json!({ "ok": true, "v": SESSION_FORMAT_VERSION, "session": s }),
        None => json!({ "ok": false, "v": SESSION_FORMAT_VERSION, "error": format!("无该会话：{}", id) }),
    }
}

#[tauri::command]
pub fn ai_session_save(app: AppHandle, args: Vec<Value>) -> Value {
    let (store, corrupt, moved, err) = read_store(&session_file(&app));
    if corrupt && !moved {
        log_corrupt(&app, &err);
        return corrupt_error();
    }
    let inc = match normalize_session(args.get(0).unwrap_or(&Value::Null)) {
        Some(s) => s,
        None => {
            return json!({ "ok": false, "v": SESSION_FORMAT_VERSION, "code": SESSION_REJECT_CODE, "error": "会话缺少 id，无法保存" })
        }
    };
    let id = jstr(inc.get("id"), "");
    let prev = store.iter().find(|s| jstr(s.get("id"), "") == id);
    let prev_msgs = prev.and_then(|s| s.get("msgs")).and_then(|m| m.as_array()).map(|a| a.len()).unwrap_or(0);
    let inc_msgs = inc.get("msgs").and_then(|m| m.as_array()).map(|a| a.len()).unwrap_or(0);
    if prev.is_some() && prev_msgs > 0 && inc_msgs == 0 {
        return json!({
            "ok": false, "v": SESSION_FORMAT_VERSION, "code": SESSION_REJECT_CODE,
            "error": format!("拒绝对已存在会话（{}）写入空消息：会清空既有 {} 条历史。如需清空请用 ai:session:delete / ai:session:clear。", id, prev_msgs)
        });
    }
    let merged = merge_sessions(&store, std::slice::from_ref(&inc));
    let w = write_store(&session_file(&app), &merged);
    json!({ "ok": w, "v": SESSION_FORMAT_VERSION, "count": merged.len() })
}

#[tauri::command]
pub fn ai_session_delete(app: AppHandle, args: Vec<Value>) -> Value {
    let (store, corrupt, moved, err) = read_store(&session_file(&app));
    if corrupt && !moved {
        log_corrupt(&app, &err);
        return corrupt_error();
    }
    let id = args.get(0).and_then(|v| v.as_str()).unwrap_or("");
    let list: Vec<Value> = store.into_iter().filter(|s| jstr(s.get("id"), "") != id).collect();
    let w = write_store(&session_file(&app), &list);
    json!({ "ok": w, "v": SESSION_FORMAT_VERSION, "count": list.len() })
}

#[tauri::command]
pub fn ai_session_migrate(app: AppHandle, args: Vec<Value>) -> Value {
    let (store, corrupt, moved, err) = read_store(&session_file(&app));
    if corrupt && !moved {
        log_corrupt(&app, &err);
        return corrupt_error();
    }
    let legacy: Vec<Value> = args
        .get(0)
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let normalized: Vec<Value> = legacy.iter().filter_map(normalize_session).collect();
    let migrated = normalized.len();
    let merged = merge_sessions(&store, &normalized);
    let w = write_store(&session_file(&app), &merged);
    json!({ "ok": w, "v": SESSION_FORMAT_VERSION, "migrated": migrated, "source": LEGACY_KEY, "count": merged.len() })
}

#[tauri::command]
pub fn ai_session_clear(app: AppHandle, _args: Vec<Value>) -> Value {
    let (_store, corrupt, moved, err) = read_store(&session_file(&app));
    if corrupt && !moved {
        log_corrupt(&app, &err);
        return corrupt_error();
    }
    let w = write_store(&session_file(&app), &[]);
    json!({ "ok": w, "v": SESSION_FORMAT_VERSION, "count": 0 })
}

#[tauri::command]
pub fn ai_session_stats(app: AppHandle, _args: Vec<Value>) -> Value {
    let (store, _c, _m, _e) = read_store(&session_file(&app));
    let sess = stats_of_sessions(&store);
    let mut events = 0i64;
    let mut failures = 0i64;
    let mut denied = 0i64;
    if let Ok(rd) = std::fs::read_dir(trace_dir(&app)) {
        for f in rd.flatten() {
            let name = f.file_name().to_string_lossy().to_string();
            if !name.ends_with(".jsonl") {
                continue;
            }
            let (evs, _bad) = read_events(&f.path());
            let st = trace_stats(&evs);
            events += st.get("total").and_then(|v| v.as_i64()).unwrap_or(0);
            failures += st.get("failures").and_then(|v| v.as_i64()).unwrap_or(0);
            denied += st.get("denied").and_then(|v| v.as_i64()).unwrap_or(0);
        }
    }
    json!({ "ok": true, "v": SESSION_FORMAT_VERSION, "sessions": sess, "traces": { "events": events, "failures": failures, "denied": denied } })
}

/// ai:session:title —— LLM 生成标题；默认关（autoTitle!==true 且未 force → code 1008）
#[tauri::command]
pub async fn ai_session_title(app: AppHandle, args: Vec<Value>) -> Value {
    let o = args.get(0).cloned().unwrap_or(json!({}));
    let force = o.get("force") == Some(&json!(true));
    let c = load_cfg(&app);
    let auto_title = c.get("autoTitle").and_then(|v| v.as_bool()).unwrap_or(true);
    if !force && !auto_title {
        return json!({ "ok": false, "code": 1008, "error": "标题生成默认关闭（开启后会额外消耗 token）。请在 AI 设置中开启「自动生成标题」，或显式传 force:true" });
    }
    let (store, _c2, _m2, _e2) = read_store(&session_file(&app));
    let mut session: Option<Value> = None;
    if let Some(sid) = o.get("sessionId").and_then(|v| v.as_str()) {
        session = store.iter().find(|s| jstr(s.get("id"), "") == sid).cloned();
    }
    if session.is_none() {
        if let Some(msgs) = o.get("msgs") {
            if msgs.is_array() {
                session = Some(json!({ "id": "inline", "msgs": msgs }));
            }
        }
    }
    let src = title_source_text(&session.unwrap_or(json!({})), 1500);
    if src.is_empty() {
        return json!({ "ok": false, "code": 1001, "error": "会话无可用于生成标题的内容" });
    }
    let url = endpoint_of(&jstr(c.get("baseUrl"), ""));
    if url.is_empty() {
        return json!({ "ok": false, "code": 1001, "error": "请先填写接口地址（baseURL）" });
    }
    let model = jstr(c.get("model"), "");
    if model.is_empty() {
        return json!({ "ok": false, "code": 1001, "error": "请先填写模型名" });
    }
    let need_key = key_required_of(&jstr(c.get("provider"), ""));
    let key = match get_key(&app) {
        Ok(k) => k,
        Err((_code, msg)) => {
            if need_key {
                return json!({ "ok": false, "code": 1006, "error": msg });
            }
            String::new()
        }
    };
    if need_key && key.is_empty() {
        return json!({ "ok": false, "code": 1001, "error": "请先填写 ApiKey" });
    }
    let body = json!({
        "model": model,
        "stream": false,
        "max_tokens": 24,
        "messages": [
            { "role": "system", "content": "你是标题生成器。用不超过 12 个字概括下面这段对话的主题，只输出标题本身，不要引号、不要标点结尾。" },
            { "role": "user", "content": src }
        ]
    });
    let client = match reqwest::Client::builder().build() {
        Ok(cl) => cl,
        Err(e) => return json!({ "ok": false, "code": 2001, "error": format!("连接失败：{}", e) }),
    };
    let mut req = client.post(&url).header("Content-Type", "application/json");
    if !key.is_empty() {
        req = req.header("Authorization", format!("Bearer {}", key));
    }
    let res = match req.json(&body).send().await {
        Ok(r) => r,
        Err(e) => return json!({ "ok": false, "code": 2001, "error": format!("连接失败：{}", e) }),
    };
    if !res.status().is_success() {
        let status = res.status().as_u16();
        let d = res.text().await.unwrap_or_default();
        let d = d.chars().take(160).collect::<String>();
        return json!({ "ok": false, "code": 2002, "error": format!("HTTP {}{}", status, if d.is_empty() { String::new() } else { format!("：{}", d) }) });
    }
    let j: Value = match res.json().await {
        Ok(v) => v,
        Err(_) => json!(null),
    };
    let raw = j
        .get("choices")
        .and_then(|ch| ch.get(0))
        .and_then(|ch| ch.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let title: String = raw.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(40).collect();
    if title.is_empty() {
        return json!({ "ok": false, "code": 2002, "error": "模型未返回标题" });
    }
    json!({ "ok": true, "title": title, "source": "llm" })
}

#[tauri::command]
pub fn ai_trace_list(app: AppHandle, args: Vec<Value>) -> Value {
    let o = args.get(0).cloned().unwrap_or(json!({}));
    let dir = trace_dir(&app);
    if let Some(sid) = o.get("sessionId").and_then(|v| v.as_str()) {
        if !sid.is_empty() {
            let (events, bad) = read_events(&trace_file_path(&dir, sid));
            return json!({ "ok": true, "sessionId": sid, "events": events, "bad": bad });
        }
    }
    let mut sessions = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&dir) {
        let mut names: Vec<String> = rd
            .flatten()
            .map(|f| f.file_name().to_string_lossy().to_string())
            .filter(|n| n.ends_with(".jsonl"))
            .map(|n| n[..n.len() - 6].to_string())
            .filter(|n| !n.is_empty())
            .collect();
        names.sort();
        for id in names {
            let (events, _bad) = read_events(&trace_file_path(&dir, &id));
            sessions.push(json!({ "sessionId": id, "count": events.len(), "stats": trace_stats(&events) }));
        }
    }
    json!({ "ok": true, "sessions": sessions })
}

#[tauri::command]
pub fn ai_trace_export(app: AppHandle, args: Vec<Value>) -> Value {
    let o = args.get(0).cloned().unwrap_or(json!({}));
    let session_id = jstr(o.get("sessionId"), "");
    let format = if o.get("format").and_then(|v| v.as_str()) == Some("md") { "md" } else { "jsonl" };
    let (events, _bad) = read_events(&trace_file_path(&trace_dir(&app), &session_id));
    let count = events.len();
    let text = export_text(&events, format);
    json!({ "ok": true, "sessionId": session_id, "format": format, "count": count, "text": text })
}

fn corrupt_error() -> Value {
    json!({
        "ok": false, "v": SESSION_FORMAT_VERSION, "code": SESSION_CORRUPT_CODE,
        "error": "会话库文件损坏且留档失败，为避免覆盖损坏数据，本次未做写入（请人工检查 ai-sessions.json 后重试）"
    })
}

fn log_corrupt(app: &AppHandle, err: &str) {
    // 与 Electron log() 同语义：损坏非静默告警，走既有 diag 通道（app_notice 由前端转发）
    let _ = app;
    let _ = err;
    eprintln!("[ai-sessions] 会话库文件损坏：{}", redact_secrets(err));
}

// ---------------------------------------------------------------------
// git 4 通道（git/index.js 平移；spawn git CLI 复用系统 git，绝不重写 git 动作）
// ---------------------------------------------------------------------

fn spawn_git(dir: &Path, args: &[&str]) -> (i32, String, String) {
    match std::process::Command::new("git")
        .args(args)
        .current_dir(dir)
        .output()
    {
        Ok(out) => (
            out.status.code().unwrap_or(-1),
            String::from_utf8_lossy(&out.stdout).to_string(),
            String::from_utf8_lossy(&out.stderr).to_string(),
        ),
        Err(e) => (-1, String::new(), format!("git 进程启动失败：{}", e)),
    }
}

/// status --porcelain 解析 → (added, modified, deleted, dirty)；素材/ 整条跳过
fn collect_changes(dir: &Path) -> (Vec<String>, Vec<String>, Vec<String>) {
    let (code, stdout, _stderr) = spawn_git(dir, &["-c", "core.quotepath=false", "status", "--porcelain"]);
    let mut added = Vec::new();
    let mut modified = Vec::new();
    let mut deleted = Vec::new();
    if code != 0 {
        return (added, modified, deleted);
    }
    for line in stdout.split('\n') {
        if line.chars().count() < 4 {
            continue;
        }
        let xy = &line[..2];
        let mut path = line[3..].to_string();
        if let Some(idx) = path.find(" -> ") {
            path = path[idx + 4..].to_string(); // rename 取新路径
        }
        if path.is_empty() || is_material_rel(&path) {
            continue;
        }
        if xy == "??" || xy.starts_with('A') {
            added.push(path);
        } else if xy.contains('D') {
            deleted.push(path);
        } else {
            modified.push(path);
        }
    }
    (added, modified, deleted)
}

/// 提交信息清洗：折叠 CR/LF 与连续空白 → 去首尾 → 限长 → 拒绝 '-' 开头（防选项注入）
fn sanitize_commit_message(msg: &str) -> Result<String, String> {
    let s: String = msg.split_whitespace().collect::<Vec<_>>().join(" ");
    let s = s.trim();
    if s.is_empty() {
        return Err("提交信息不能为空".to_string());
    }
    if s.chars().count() > COMMIT_MSG_MAX {
        return Err(format!("提交信息最多 {} 个字", COMMIT_MSG_MAX));
    }
    if s.starts_with('-') {
        return Err("提交信息不能以 - 开头".to_string());
    }
    Ok(s.to_string())
}

fn current_branch(dir: &Path) -> String {
    let (code, stdout, _stderr) = spawn_git(dir, &["-c", "core.quotepath=false", "rev-parse", "--abbrev-ref", "HEAD"]);
    let b = if code == 0 { stdout.trim().to_string() } else { String::new() };
    if !b.is_empty() && b != "HEAD" {
        b
    } else {
        String::new()
    }
}

#[tauri::command]
pub fn git_status(app: AppHandle, _args: Vec<Value>) -> Value {
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "code": 1001, "error": "未选择文档库" }),
    };
    let dir = match lib_path_of(&lib).map(PathBuf::from) {
        Some(d) => d,
        None => return json!({ "ok": false, "code": 1001, "error": "未选择文档库" }),
    };
    let is_repo = dir.join(".git").exists();
    if !is_repo {
        return json!({ "ok": true, "isRepo": false, "branch": "", "changes": { "added": [], "modified": [], "deleted": [] }, "ahead": 0, "behind": 0 });
    }
    let (added, modified, deleted) = collect_changes(&dir);
    let branch = current_branch(&dir);
    let mut ahead = 0i64;
    let mut behind = 0i64;
    if !branch.is_empty() {
        let spec = format!("origin/{}...HEAD", branch);
        let (code, stdout, _stderr) = spawn_git(&dir, &["-c", "core.quotepath=false", "rev-list", "--left-right", "--count", &spec]);
        if code == 0 {
            let parts: Vec<&str> = stdout.trim().split_whitespace().collect();
            if parts.len() == 2 {
                behind = parts[0].parse().unwrap_or(0); // 左 = 仅远端有（落后）
                ahead = parts[1].parse().unwrap_or(0); // 右 = 仅本地有（领先）
            }
        }
    }
    json!({
        "ok": true, "isRepo": true, "branch": branch,
        "changes": { "added": added, "modified": modified, "deleted": deleted },
        "ahead": ahead, "behind": behind
    })
}

/// ensureRepo：git init -b main + 本地 user.name/email + .gitignore（与 git-engine 同内容）
fn ensure_repo(dir: &Path) -> Result<(), String> {
    if !dir.join(".git").exists() {
        let (code, _o, e) = spawn_git(dir, &["init", "-b", "main"]);
        if code != 0 {
            return Err(format!("初始化 git 仓库失败：{}", redact_secrets(&e)));
        }
        let _ = spawn_git(dir, &["config", "user.name", AUTHOR_NAME]);
        let _ = spawn_git(dir, &["config", "user.email", AUTHOR_EMAIL]);
    }
    let gi = dir.join(".gitignore");
    if !gi.exists() {
        let _ = std::fs::write(&gi, GITIGNORE);
    }
    Ok(())
}

#[tauri::command]
pub fn git_commit(app: AppHandle, args: Vec<Value>) -> Value {
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "code": 1001, "error": "未选择文档库" }),
    };
    let dir = match lib_path_of(&lib).map(PathBuf::from) {
        Some(d) => d,
        None => return json!({ "ok": false, "code": 1001, "error": "未选择文档库" }),
    };
    // 入参双形态兼容：桥原样转发（args=['msg']），Electron preload 包 {message}（args=[{message}]）
    let message = match args.get(0) {
        Some(Value::String(s)) => s.clone(),
        Some(v) => v.get("message").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        None => String::new(),
    };
    let message = match sanitize_commit_message(&message) {
        Ok(m) => m,
        Err(e) => return json!({ "ok": false, "code": 1001, "error": e }),
    };
    if let Err(e) = ensure_repo(&dir) {
        return json!({ "ok": false, "code": 9001, "error": e });
    }
    let (a, m, d) = collect_changes(&dir);
    let dirty = a.len() + m.len() + d.len();
    if dirty == 0 {
        return json!({ "ok": false, "code": 6003, "error": "没有需要提交的改动" });
    }
    let (code, _o, e) = spawn_git(&dir, &["add", "-A"]);
    if code != 0 {
        return json!({ "ok": false, "code": 1003, "error": redact_secrets(&e) });
    }
    let (code, _o, e) = spawn_git(&dir, &["commit", "-m", &message]);
    if code != 0 && !e.to_lowercase().contains("nothing to commit") {
        return json!({ "ok": false, "code": 9001, "error": redact_secrets(&e) });
    }
    let (code, stdout, _e) = spawn_git(&dir, &["rev-parse", "HEAD"]);
    let sha7 = if code == 0 { stdout.trim().chars().take(7).collect() } else { String::new() };
    json!({ "ok": true, "sha7": sha7, "message": message })
}

#[tauri::command]
pub fn git_push(app: AppHandle, _args: Vec<Value>) -> Value {
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "code": 1001, "error": "未选择文档库" }),
    };
    let dir = match lib_path_of(&lib).map(PathBuf::from) {
        Some(d) => d,
        None => return json!({ "ok": false, "code": 1001, "error": "未选择文档库" }),
    };
    if !dir.join(".git").exists() {
        return json!({ "ok": false, "code": 1001, "error": "当前文档库不是 git 仓库，请先提交" });
    }
    let branch = current_branch(&dir);
    if branch.is_empty() {
        return json!({ "ok": false, "code": 1001, "error": "当前仓库没有已检出的分支，无法推送" });
    }
    let (code, stdout, _e) = spawn_git(&dir, &["remote"]);
    let names: Vec<String> = if code == 0 {
        stdout.split('\n').map(|s| s.trim().to_string()).collect()
    } else {
        Vec::new()
    };
    if !names.iter().any(|n| n == "origin") {
        return json!({ "ok": false, "code": 1002, "error": "当前仓库未配置远端（origin），请先在「同步设置」里绑定远端仓库" });
    }
    let (code, _o, e) = spawn_git(&dir, &["push", "origin", &branch]);
    if code != 0 {
        let text = e;
        // gitcli classifyCliError 口径：非快进拒绝 → 4005（推送被拒），其余 9001
        let rejected = regex::Regex::new(r"(?i)rejected|non-fast-forward")
            .map(|re| re.is_match(&text))
            .unwrap_or(false);
        let c = if rejected { 4005 } else { 9001 };
        return json!({ "ok": false, "code": c, "error": redact_secrets(&text) });
    }
    json!({ "ok": true, "branch": branch })
}

#[tauri::command]
pub fn git_log(app: AppHandle, _args: Vec<Value>) -> Value {
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "code": 1001, "error": "未选择文档库" }),
    };
    let dir = match lib_path_of(&lib).map(PathBuf::from) {
        Some(d) => d,
        None => return json!({ "ok": false, "code": 1001, "error": "未选择文档库" }),
    };
    if !dir.join(".git").exists() {
        return json!({ "ok": true, "commits": [] });
    }
    let branch = current_branch(&dir);
    let spec = if branch.is_empty() { "HEAD".to_string() } else { branch };
    let (code, stdout, _e) = spawn_git(
        &dir,
        &[
            "-c",
            "core.quotepath=false",
            "log",
            "--max-count=20",
            "--pretty=format:%H%x09%s%x09%at",
            &spec,
        ],
    );
    let mut commits = Vec::new();
    if code == 0 {
        for line in stdout.split('\n') {
            let parts: Vec<&str> = line.split('\t').collect();
            if parts.len() < 3 {
                continue;
            }
            let sha = parts[0].to_string();
            let subject: String = parts[1].chars().take(80).collect();
            let ts: i64 = parts[2].parse().unwrap_or(0);
            commits.push(json!({
                "sha7": sha.chars().take(7).collect::<String>(),
                "subject": subject,
                "date": if ts > 0 { json!(iso_of_unix(ts)) } else { json!(null) }
            }));
        }
    }
    json!({ "ok": true, "commits": commits })
}

// ---------------------------------------------------------------------
// 引用 2 通道（ai:refs:pick / read；读盘只在 Rust，渲染层零 fs）
// ---------------------------------------------------------------------

#[tauri::command]
pub fn ai_refs_pick(app: AppHandle, _args: Vec<Value>) -> Value {
    use tauri_plugin_dialog::DialogExt;
    let files = app
        .dialog()
        .file()
        .set_title("选择要引用的 Markdown 文件")
        .add_filter("Markdown", &["md", "markdown"])
        .blocking_pick_files();
    match files {
        None => json!({ "ok": false, "canceled": true }),
        Some(list) if list.is_empty() => json!({ "ok": false, "canceled": true }),
        Some(list) => {
            let paths: Vec<String> = list
                .iter()
                .map(|f| {
                    f.as_path()
                        .map(|p| p.to_string_lossy().to_string())
                        .unwrap_or_else(|| f.to_string())
                })
                .collect();
            json!({ "ok": true, "paths": paths })
        }
    }
}

/// js cutChars：按码点截断，带 truncated 标记（不静默）
fn cut_chars(s: &str, max: usize) -> (String, usize, bool) {
    let total = s.chars().count();
    if total <= max {
        (s.to_string(), total, false)
    } else {
        (s.chars().take(max).collect(), total, true)
    }
}

fn is_md_path(p: &str) -> bool {
    let lower = p.to_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown")
}

#[tauri::command]
pub fn ai_refs_read(app: AppHandle, args: Vec<Value>) -> Value {
    let p = args.get(0).cloned().unwrap_or(json!({}));
    let rels: Vec<String> = p
        .get("rels")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().map(|x| x.as_str().unwrap_or("").to_string()).collect())
        .unwrap_or_default();
    let paths: Vec<String> = p
        .get("paths")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().map(|x| x.as_str().unwrap_or("").to_string()).collect())
        .unwrap_or_default();
    let mut docs: Vec<Value> = Vec::new();
    if !rels.is_empty() {
        let lib = match active_lib(&app) {
            Some(l) => l,
            None => return json!({ "ok": false, "error": "未选择文档库" }),
        };
        let root = match lib_path_of(&lib) {
            Some(r) => PathBuf::from(r),
            None => return json!({ "ok": false, "error": "未选择文档库" }),
        };
        for rel in rels {
            let mut doc = json!({ "kind": "library", "rel": rel });
            let res = (|| -> Result<Value, String> {
                if !is_md_path(&rel) {
                    return Err("仅支持引用 md 文档".to_string());
                }
                let abs = safe_join(&root, &rel).ok_or_else(|| "路径越界，已拒绝".to_string())?;
                if !abs.is_file() {
                    return Err("不是文件".to_string());
                }
                let content = std::fs::read_to_string(&abs).map_err(|e| format!("{}", e))?;
                let (text, chars, truncated) = cut_chars(&content, REF_FILE_MAX_CHARS);
                Ok(json!({ "text": text, "chars": chars, "truncated": truncated }))
            })();
            match res {
                Ok(extra) => {
                    if let (Some(d), Some(e)) = (doc.as_object_mut(), extra.as_object()) {
                        for (k, v) in e {
                            d.insert(k.clone(), v.clone());
                        }
                    }
                }
                Err(e) => doc["error"] = json!(e),
            }
            docs.push(doc);
        }
    }
    for pt in paths {
        let mut doc = json!({ "kind": "local", "path": pt });
        let res = (|| -> Result<Value, String> {
            if !is_md_path(&pt) {
                return Err("仅支持 md 文件".to_string());
            }
            let abs = PathBuf::from(&pt);
            if !abs.is_file() {
                return Err("不是文件".to_string());
            }
            let content = std::fs::read_to_string(&abs).map_err(|e| format!("{}", e))?;
            let (text, chars, truncated) = cut_chars(&content, REF_FILE_MAX_CHARS);
            Ok(json!({ "text": text, "chars": chars, "truncated": truncated }))
        })();
        match res {
            Ok(extra) => {
                if let (Some(d), Some(e)) = (doc.as_object_mut(), extra.as_object()) {
                    for (k, v) in e {
                        d.insert(k.clone(), v.clone());
                    }
                }
            }
            Err(e) => doc["error"] = json!(e),
        }
        docs.push(doc);
    }
    json!({ "ok": true, "docs": docs })
}

// ---------------------------------------------------------------------
// 多模态 2 通道（ai-ext/index.js 平移；绝不写盘，结果只回 dataUrl/text）
// ---------------------------------------------------------------------

/// ai-ext imageUrlOf：<baseUrl>/v1/images/generations 收敛
fn image_url_of(base: &str) -> String {
    let b = base.trim().trim_end_matches('/');
    if b.is_empty() {
        return String::new();
    }
    if b.ends_with("/images/generations") {
        return b.to_string();
    }
    let is_ver = b
        .rsplit('/')
        .next()
        .map(|seg| {
            let s = seg.strip_prefix('v').unwrap_or("");
            !s.is_empty() && s.chars().all(|c| c.is_ascii_digit())
        })
        .unwrap_or(false);
    if is_ver {
        format!("{}/images/generations", b)
    } else {
        format!("{}/v1/images/generations", b)
    }
}

/// dataURL 解析（必须 base64 形态）→ (mime, base64, 估算字节数)
fn parse_data_url(data_url: &str) -> Option<(String, String, u64)> {
    let rest = data_url.strip_prefix("data:")?;
    let comma = rest.find(',')?;
    let head = &rest[..comma];
    let b64part = &rest[comma + 1..];
    if !head.contains(";base64") {
        return None;
    }
    let mime = head
        .trim_start_matches("data:")
        .replace(";base64", "")
        .trim()
        .to_string();
    let mime = if mime.is_empty() { "image/png".to_string() } else { mime };
    let b64 = b64part.to_string();
    let clean: String = b64.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '+' || *c == '/' || *c == '=').collect();
    let pad = clean.len() - clean.trim_end_matches('=').len();
    let bytes = ((clean.len() as u64) * 3 / 4).saturating_sub(pad as u64);
    Some((mime, b64, bytes))
}

/// 公共前置：读配置 + 校验 baseUrl/model/key → (config, key) 或 (code, error)
fn prepare(app: &AppHandle) -> Result<(Value, String), Value> {
    let c = load_cfg(app);
    if jstr(c.get("baseUrl"), "").trim().is_empty() {
        return Err(json!({ "ok": false, "code": 1001, "error": "请先在 AI 设置里填写接口地址（baseURL）" }));
    }
    if jstr(c.get("model"), "").trim().is_empty() {
        return Err(json!({ "ok": false, "code": 1001, "error": "请先在 AI 设置里填写模型名" }));
    }
    let need = key_required_of(&jstr(c.get("provider"), ""));
    let key = match get_key(app) {
        Ok(k) => k,
        Err((code, msg)) => {
            if need {
                return Err(json!({ "ok": false, "code": code, "error": msg }));
            }
            String::new()
        }
    };
    if need && key.is_empty() {
        return Err(json!({ "ok": false, "code": 1001, "error": "请先在 AI 设置里填写 ApiKey" }));
    }
    Ok((c, key))
}

/// OCR 图片来源：优先 dataUrl；否则 { rel, libraryId? } 读库内文件（safeJoin 收敛）
fn resolve_image(app: &AppHandle, a: &Value) -> Result<String, String> {
    if let Some(d) = a.get("dataUrl").and_then(|v| v.as_str()) {
        if !d.is_empty() {
            return Ok(d.to_string());
        }
    }
    let rel = jstr(a.get("rel"), "").trim().to_string();
    if rel.is_empty() {
        return Err("缺少图片（需 dataUrl 或 rel）".to_string());
    }
    let lib = if let Some(lid) = a.get("libraryId").and_then(|v| v.as_str()) {
        find_lib(app, lid).or_else(|| active_lib(app))
    } else {
        active_lib(app)
    };
    let lib = lib.ok_or_else(|| "文档库不存在（或未选择文档库）".to_string())?;
    let root = lib_path_of(&lib).ok_or_else(|| "文档库不存在（或未选择文档库）".to_string())?;
    let abs = safe_join(Path::new(&root), &rel).ok_or_else(|| "路径越界，已拒绝".to_string())?;
    let buf = std::fs::read(&abs).map_err(|e| format!("图片读取失败：{}", e))?;
    let ext = abs
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let mime = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        _ => "image/png",
    };
    Ok(format!("data:{};base64,{}", mime, base64::engine::general_purpose::STANDARD.encode(&buf)))
}

/// HTTP 错误 → 可读中文（视觉不支持时给换模型指引）
fn describe_ocr_http_error(status: u16, detail: &str) -> String {
    let d = detail.to_string();
    let vision_fail = regex::Regex::new(r"(?i)vision|image_url|image\b|multimodal|content.*(array|list)|不支持|invalid.*content")
        .map(|re| re.is_match(&d))
        .unwrap_or(false);
    if vision_fail {
        format!(
            "当前模型不支持图片识别，请在 AI 设置里换成支持视觉的模型（如 gpt-4o / qwen-vl-max）{}",
            if d.is_empty() { String::new() } else { format!("。服务端：{}", &d[..d.chars().count().min(160)]) }
        )
    } else {
        format!("HTTP {}{}", status, if d.is_empty() { String::new() } else { format!("：{}", &d[..d.chars().count().min(200)]) })
    }
}

fn describe_image_http_error(status: u16, detail: &str) -> String {
    let d = detail.to_string();
    let unsupported = regex::Regex::new(r"(?i)images|generation|not (found|supported)|unknown (url|endpoint)")
        .map(|re| re.is_match(&d))
        .unwrap_or(false);
    if status == 404 || unsupported {
        format!(
            "当前接口不支持文生图，请在 AI 设置里换成支持 images 端点的服务（如 OpenAI gpt-image-1 / DALL·E）{}",
            if d.is_empty() { String::new() } else { format!("。服务端：{}", &d[..d.chars().count().min(160)]) }
        )
    } else {
        format!("HTTP {}{}", status, if d.is_empty() { String::new() } else { format!("：{}", &d[..d.chars().count().min(200)]) })
    }
}

#[tauri::command]
pub async fn ai_ocr(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(json!({}));
    let img = match resolve_image(&app, &a) {
        Ok(v) => v,
        Err(e) => return json!({ "ok": false, "code": 1001, "error": e }),
    };
    let (_mime, _b64, bytes) = match parse_data_url(&img) {
        Some(v) => v,
        None => return json!({ "ok": false, "code": 1001, "error": "图片格式不合法（需 base64 dataURL）" }),
    };
    if bytes > IMAGE_MAX_BYTES {
        return json!({ "ok": false, "code": 1001, "error": "图片过大（超过 4MB），请压缩后重试" });
    }
    let (c, key) = match prepare(&app) {
        Ok(v) => v,
        Err(e) => return e,
    };
    let url = endpoint_of(&jstr(c.get("baseUrl"), ""));
    let model = jstr(c.get("model"), "");
    let body = json!({
        "model": model,
        "stream": false,
        "messages": [{
            "role": "user",
            "content": [
                { "type": "text", "text": OCR_PROMPT },
                { "type": "image_url", "image_url": { "url": img } }
            ]
        }]
    });
    let client = match reqwest::Client::builder().build() {
        Ok(cl) => cl,
        Err(e) => return json!({ "ok": false, "code": 2001, "error": format!("识别失败：{}", e) }),
    };
    let mut req = client.post(&url).header("Content-Type", "application/json");
    if !key.is_empty() {
        req = req.header("Authorization", format!("Bearer {}", key));
    }
    let res = match req.json(&body).send().await {
        Ok(r) => r,
        Err(e) => return json!({ "ok": false, "code": 2001, "error": format!("识别失败：{}", e) }),
    };
    if !res.status().is_success() {
        let status = res.status().as_u16();
        let detail = res.text().await.unwrap_or_default();
        let detail = detail.chars().take(300).collect::<String>();
        return json!({ "ok": false, "code": 2002, "error": describe_ocr_http_error(status, &detail) });
    }
    let j: Value = res.json().await.unwrap_or(json!(null));
    let text = j
        .get("choices")
        .and_then(|ch| ch.get(0))
        .and_then(|ch| ch.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|v| v.as_str());
    match text {
        Some(t) => json!({ "ok": true, "text": t }),
        None => json!({ "ok": false, "code": 2002, "error": "模型未返回文本（可能不支持图片识别，请在 AI 设置里换成支持视觉的模型，如 gpt-4o / qwen-vl-max）" }),
    }
}

#[tauri::command]
pub async fn ai_image(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(json!({}));
    let prompt = jstr(a.get("prompt"), "").trim().to_string();
    if prompt.is_empty() {
        return json!({ "ok": false, "code": 1001, "error": "请输入图片描述（prompt）" });
    }
    let (c, key) = match prepare(&app) {
        Ok(v) => v,
        Err(e) => return e,
    };
    let url = image_url_of(&jstr(c.get("baseUrl"), ""));
    let model = jstr(c.get("model"), "");
    let body = json!({ "model": model, "prompt": prompt, "n": 1, "size": "1024x1024" });
    let client = match reqwest::Client::builder().build() {
        Ok(cl) => cl,
        Err(e) => return json!({ "ok": false, "code": 2001, "error": format!("生成失败：{}", e) }),
    };
    let mut req = client.post(&url).header("Content-Type", "application/json");
    if !key.is_empty() {
        req = req.header("Authorization", format!("Bearer {}", key));
    }
    let res = match req.json(&body).send().await {
        Ok(r) => r,
        Err(e) => return json!({ "ok": false, "code": 2001, "error": format!("生成失败：{}", e) }),
    };
    if !res.status().is_success() {
        let status = res.status().as_u16();
        let detail = res.text().await.unwrap_or_default();
        let detail = detail.chars().take(300).collect::<String>();
        return json!({ "ok": false, "code": 2002, "error": describe_image_http_error(status, &detail) });
    }
    let j: Value = res.json().await.unwrap_or(json!(null));
    let d0 = j.get("data").and_then(|d| d.get(0)).cloned();
    let d0 = match d0 {
        Some(v) => v,
        None => return json!({ "ok": false, "code": 2002, "error": "文生图失败：服务端未返回图片数据（data[0] 缺失）" }),
    };
    if let Some(b64) = d0.get("b64_json").and_then(|v| v.as_str()) {
        if !b64.is_empty() {
            return json!({ "ok": true, "dataUrl": format!("data:image/png;base64,{}", b64) });
        }
    }
    if let Some(img_url) = d0.get("url").and_then(|v| v.as_str()) {
        if !img_url.is_empty() {
            let img_res = match client.get(img_url).send().await {
                Ok(r) => r,
                Err(e) => return json!({ "ok": false, "code": 2002, "error": format!("下载生成的图片失败：{}", e) }),
            };
            if !img_res.status().is_success() {
                return json!({ "ok": false, "code": 2002, "error": format!("下载生成的图片失败：HTTP {}", img_res.status().as_u16()) });
            }
            let mime = img_res
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .split(';')
                .next()
                .unwrap_or("")
                .to_string();
            let mime = if mime.is_empty() { "image/png".to_string() } else { mime };
            let buf = match img_res.bytes().await {
                Ok(b) => b,
                Err(e) => return json!({ "ok": false, "code": 2002, "error": format!("读取生成图字节失败：{}", e) }),
            };
            return json!({ "ok": true, "dataUrl": format!("data:{};base64,{}", mime, base64::engine::general_purpose::STANDARD.encode(&buf)) });
        }
    }
    json!({ "ok": false, "code": 2002, "error": "文生图失败：响应既无 b64_json 也无 url" })
}
