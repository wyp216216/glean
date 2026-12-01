// =====================================================================
// cloud_migrate.rs —— v3.25.0 第四批·中：云端目录「本地 6 通道」迁 Tauri
//
// 缺口（迁移第四批）：
//   Electron 侧 cloud/ 模块 8 通道（catalog / sync / entry / reset / trust /
//   enable / disable / forget）在 Tauri 桥全在 PENDING 清单里 → AI 面板「云端目录」
//   弹窗在 Tauri 版只剩 PENDING 信封，内置基线（随包 6 条）都看不到。
//
// ★★ 切片决策（同 v3.24.0 按依赖拆小先例）：
//   本批只迁**纯本地** 6 通道 —— catalog / entry / reset / trust / disable / forget：
//     · catalog / entry：三层解析（内置基线 + 云端缓存 + 库内覆盖），纯读盘零网络
//     · reset：清缓存回落内置基线（全仓唯一删除点，目录安全性先核再删）
//     · trust / disable / forget：settings.cloudTrust 信任层（降权免审，拍板 D1）
//   sync（联网拉取 + ed25519 验签 + 审批闸）与 enable（提权必经审批卡）**不下发、
//   不假装能用** —— 桥侧保持 PENDING 人话信封，随「cloud 8·下」批一起迁。
//
// 语义逐字对齐 Electron（cloud/index.js + cloud/manifest.js + cloud/trust.js +
// cloud/verify.js），三条红线的落点（R1 只认声明 / R2 档位如实 / R3 授权无关）：
//   · 字段白名单裁剪 + 危险键名**整条拒**（先扫再裁，不「裁掉所以看不见」）
//   · handlerRef 只做**查表**（knownIds = tools-catalog.json 声明集），绝不加载实现
//   · sideEffect 四值闭集，非法/缺失标 invalid **绝不猜 read**
//   · 信任表白名单式重建：只认显式 on:true，其余字段（含任何像授权的字段）一律丢弃
//   · settings.cloudTrust 的写入点**全模块唯一**（commit_trust），写入内容不来自云端条目
//   · 库内层**不要求签名**（用户即信任源）但**填了 checksum 必须相符**，
//     不符**该条**丢弃（L6，与 sync 路径「整批拒」有意不同 —— D2 拍板）
//   · 内置基线是唯一不走校验的一层（随包出厂，本应用自己写下的声明）
//
// 跨语言一致性（checksum 口径）：
//   canonical_json 手写对齐 JS String(n) 数字语义（3.0 → "3"），serde 默认序列化
//   会产出 "3.0" 导致 checksum 漂移 —— 校验向量来自 Node 真源真算（单测硬编码双侧一致）。
// =====================================================================

use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

use crate::assets_migrate::sha256_hex;
use crate::commands::{app_data_dir, load_settings, save_settings};
use crate::tools_migrate::TOOLS_CATALOG_JSON;

// --------------------------- 常量（与 cloud/manifest.js 同值） ---------------------------

const KINDS: [&str; 3] = ["expert", "skill", "connector"];
const MAX_ID: usize = 64;
const MAX_NAME: usize = 60;
const MAX_SUMMARY: usize = 200;
const MAX_REF: usize = 128;
const MAX_ARRAY: usize = 32;
const SIDE_EFFECTS: [&str; 4] = ["read", "write", "network", "danger"];
const TRANSPORTS: [&str; 2] = ["stdio", "http-sse"];

// cloud/index.js 同值
const CACHE_DIR: &str = "cloud-cache";
const META_FILE: &str = "index.json";
const STALE_MS: u64 = 24 * 3600 * 1000;

// cloud/trust.js 同值
const MAX_TRUST_ENTRIES: usize = 500;
const MAX_VERSION_LEN: usize = 32;

// 危险键名（命中即整条拒）。与 cloud/manifest.js DANGER_KEYS **跨源集合相等**
//（门禁 _check_v3250 require 真源逐项比对）。
// CLOUD_DANGER_JSON_BEGIN
const DANGER_KEYS_JSON: &str = r#"["handler","code","script","exec","execsync","eval","function","require","import","module","exports","process","child_process","spawn","globalthis","vm","__proto__","constructor","prototype"]"#;
// CLOUD_DANGER_JSON_END

// 三份清单的字段白名单（白名单之外一律丢弃）。与 cloud/manifest.js FIELDS 跨源相等。
// CLOUD_FIELDS_JSON_BEGIN
const FIELDS_JSON: &str = r#"{"expert":["id","version","displayName","summary","category","tags","systemPromptRef","skillRefs","quickPrompts","minAppVersion","checksum","origin"],"skill":["id","version","displayName","summary","inputs","outputs","sideEffect","handlerRef","permissions","examples","minAppVersion","checksum"],"connector":["id","version","displayName","summary","transport","command","args","envKeys","credentialRef","scope","checksum"]}"#;
// CLOUD_FIELDS_JSON_END

// 内置基线（随包 + 只读 + 永不删；唯一不走校验的一层）。数据与 cloud/builtin.js
// **跨源相等**（门禁 require builtin.js 逐条比对 id/version/displayName/sideEffect/
// handlerRef/extra 关键字段），形态为归一后条目。
// CLOUD_BUILTIN_JSON_BEGIN
const BUILTIN_CATALOG_JSON: &str = r#"{"expert":[{"kind":"expert","id":"builtin-note-organizer","version":"1.0.0","displayName":"摘抄整理员","summary":"把零散摘抄归并成结构化笔记，保留原文出处。","minAppVersion":"","checksum":"","origin":"builtin","sideEffect":"","handlerRef":"","transport":"","tags":["整理","摘抄"],"examples":[],"extra":{"category":"写作","systemPromptRef":"builtin:note-organizer","skillRefs":["search-notes","read-note"],"quickPrompts":["把这些摘抄按主题归并","给我一份本周摘抄提纲"]},"dropped":[],"invalid":""}],"skill":[{"kind":"skill","id":"search-notes","version":"1.0.0","displayName":"库内全文检索","summary":"按关键词在文档库内做全文检索。","minAppVersion":"","checksum":"","origin":"builtin","sideEffect":"read","handlerRef":"glean.search_notes","transport":"","tags":[],"examples":["搜一下「发行认证」相关的内容"],"extra":{"permissions":[],"hasSchema":true},"dropped":[],"invalid":""},{"kind":"skill","id":"read-note","version":"1.0.0","displayName":"读取笔记正文","summary":"读取指定文档的正文内容。","minAppVersion":"","checksum":"","origin":"builtin","sideEffect":"read","handlerRef":"glean.read_note","transport":"","tags":[],"examples":["把「周报-10月.md」的内容读出来"],"extra":{"permissions":[],"hasSchema":true},"dropped":[],"invalid":""},{"kind":"skill","id":"hot-news","version":"1.0.0","displayName":"读取热搜榜","summary":"读取实时热搜榜（**联网**，每次调用都会先弹审批卡）。","minAppVersion":"","checksum":"","origin":"builtin","sideEffect":"network","handlerRef":"net.hot_news","transport":"","tags":[],"examples":["今天有什么热搜？"],"extra":{"permissions":[],"hasSchema":true},"dropped":[],"invalid":""},{"kind":"skill","id":"append-diary","version":"1.0.0","displayName":"追加到日记","summary":"把一段内容追加到今天的日记里（**会写盘**，需你确认）。","minAppVersion":"","checksum":"","origin":"builtin","sideEffect":"write","handlerRef":"glean.append_diary","transport":"","tags":[],"examples":["把上面的总结追加到今天的日记"],"extra":{"permissions":[],"hasSchema":true},"dropped":[],"invalid":""}],"connector":[{"kind":"connector","id":"glean-mcp","version":"1.0.0","displayName":"Glean MCP 服务端","summary":"把本应用的文档能力按 MCP 协议暴露给外部客户端（stdio 传输）。","minAppVersion":"","checksum":"","origin":"builtin","sideEffect":"","handlerRef":"","transport":"stdio","tags":[],"examples":[],"extra":{"command":"glean-mcp.cmd","args":[],"envKeys":[],"credentialRef":"","scope":"本地"},"dropped":[],"invalid":""}]}"#;
// CLOUD_BUILTIN_JSON_END

fn danger_keys() -> Vec<String> {
    serde_json::from_str::<Value>(DANGER_KEYS_JSON)
        .ok()
        .and_then(|v| v.as_array().cloned())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
        .unwrap_or_default()
}

fn fields_of(kind: &str) -> Vec<String> {
    serde_json::from_str::<Value>(FIELDS_JSON)
        .ok()
        .and_then(|v| v.get(kind).cloned())
        .and_then(|v| v.as_array().cloned())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
        .unwrap_or_default()
}

fn builtin_catalog() -> Value {
    serde_json::from_str::<Value>(BUILTIN_CATALOG_JSON).unwrap_or(json!({}))
}

// --------------------------- 小工具（纯，对齐 manifest.js） ---------------------------

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn is_plain_object(v: &Value) -> bool {
    v.is_object()
}

/// manifest.js 的 str()：String(v) → 控制字符折空格 → trim → 按字符数截断
fn js_str(v: &Value, max: usize) -> String {
    let s = match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        _ => String::new(),
    };
    let cleaned: String = s
        .chars()
        .map(|c| {
            let n = c as u32;
            if n <= 0x1f || (0x7f..=0x9f).contains(&n) || n == 0x2028 || n == 0x2029 {
                ' '
            } else {
                c
            }
        })
        .collect();
    let t = cleaned.trim().to_string();
    if max > 0 && t.chars().count() > max {
        t.chars().take(max).collect()
    } else {
        t
    }
}

/// 路径段安全收敛：拒空 / 拒分隔符 / 拒控制字符 / 拒「..」→ '' 表示不安全
fn safe_segment(v: &Value) -> String {
    let s = match v {
        Value::String(s) => s.trim().to_string(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    };
    if s.is_empty() || s.chars().count() > 96 {
        return String::new();
    }
    for c in s.chars() {
        let n = c as u32;
        if matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
            || n <= 0x1f
        {
            return String::new();
        }
    }
    if s == "." || s.contains("..") {
        return String::new();
    }
    s
}

/// 语义化版本比较：a<b → -1 / ==0 / >1。非数字段按 0（非法值不抛错）
fn cmp_version(a: &str, b: &str) -> i32 {
    let pa: Vec<i64> = a.split('.').map(|x| x.parse::<i64>().unwrap_or(0)).collect();
    let pb: Vec<i64> = b.split('.').map(|x| x.parse::<i64>().unwrap_or(0)).collect();
    let n = pa.len().max(pb.len());
    for i in 0..n {
        let x = pa.get(i).copied().unwrap_or(0);
        let y = pb.get(i).copied().unwrap_or(0);
        if x != y {
            return if x < y { -1 } else { 1 };
        }
    }
    0
}

fn normalize_kind(v: &Value) -> String {
    let s = match v {
        Value::String(s) => s.trim().to_lowercase(),
        _ => String::new(),
    };
    if KINDS.contains(&s.as_str()) { s } else { String::new() }
}

fn pick_array(v: &Value) -> Vec<String> {
    let mut out = Vec::new();
    if let Value::Array(a) = v {
        for x in a.iter().take(MAX_ARRAY) {
            let s = js_str(x, MAX_NAME);
            if !s.is_empty() {
                out.push(s);
            }
        }
    }
    out
}

/// 递归扫危险键名（只进对象；数组只扫元素）→ 命中路径。深度护栏 6。
fn find_danger_keys(v: &Value, prefix: &str, out: &mut Vec<String>, depth: usize) {
    if depth > 6 {
        return;
    }
    match v {
        Value::Array(a) => {
            for (i, x) in a.iter().take(MAX_ARRAY * 2).enumerate() {
                let p = format!("{}[{}]", prefix, i);
                find_danger_keys(x, &p, out, depth + 1);
            }
        }
        Value::Object(m) => {
            for (k, val) in m.iter() {
                let kk = k.to_lowercase();
                if danger_keys().contains(&kk) {
                    out.push(if prefix.is_empty() { k.clone() } else { format!("{}.{}", prefix, k) });
                } else {
                    let p = if prefix.is_empty() { k.clone() } else { format!("{}.{}", prefix, k) };
                    find_danger_keys(val, &p, out, depth + 1);
                }
            }
        }
        _ => {}
    }
}

/// R1 支点：handlerRef **查表**校验（绝不加载实现 —— 查不到即拒，保守不 fail-open）
fn resolve_handler_ref(r: &str, known: &HashSet<String>) -> Option<String> {
    static HANDLER_RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = HANDLER_RE.get_or_init(|| regex::Regex::new(r"^(glean|net|cloud)\.[a-z0-9_]+$").unwrap());
    if r.is_empty() || r.chars().count() > MAX_REF {
        return None;
    }
    if !re.is_match(r) {
        return None;
    }
    if known.contains(r) { Some(r.to_string()) } else { None }
}

fn id_re() -> &'static regex::Regex {
    static RE: std::sync::OnceLock<regex::Regex> =
        std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"^[a-z0-9][a-z0-9_-]{0,63}$").unwrap())
}
fn ver_re() -> &'static regex::Regex {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"^\d+(\.\d+){0,3}$").unwrap())
}
fn checksum_re() -> &'static regex::Regex {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"^sha256:[0-9a-f]{64}$").unwrap())
}

/// knownIds：tools-catalog.json 声明集（与 Electron toolRegistry 同源导出）
fn known_ids() -> HashSet<String> {
    match serde_json::from_str::<Value>(TOOLS_CATALOG_JSON) {
        Ok(v) => v
            .get("tools")
            .and_then(|t| t.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|t| t.get("id").and_then(|x| x.as_str()).map(String::from))
                    .collect()
            })
            .unwrap_or_default(),
        Err(_) => HashSet::new(),
    }
}

fn app_version_of(app: &AppHandle) -> String {
    app.package_info().version.to_string()
}

// --------------------------- 内容真验（verify.js L6 口径） ---------------------------

/// canonicalJson：键按字典序、数字对齐 JS String(n)（3.0 → "3"）。
/// ★ 必须手写：serde 默认序列化会把 3.0 输出成 "3.0"，与 Node 侧 checksum 漂移。
fn canonical_json(v: &Value) -> String {
    match v {
        Value::Null => "null".to_string(),
        Value::Bool(b) => if *b { "true".into() } else { "false".into() },
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(f) = n.as_f64() {
                if !f.is_finite() {
                    "null".into()
                } else if f == f.trunc() && f.abs() < 1e15 {
                    format!("{}", f as i64)
                } else {
                    format!("{}", f)
                }
            } else {
                "null".into()
            }
        }
        Value::String(s) => serde_json::to_string(s).unwrap_or_default(),
        Value::Array(a) => {
            let parts: Vec<String> = a.iter().map(canonical_json).collect();
            format!("[{}]", parts.join(","))
        }
        Value::Object(m) => {
            let mut keys: Vec<&String> = m.keys().collect();
            keys.sort();
            let parts: Vec<String> = keys
                .iter()
                .map(|k| format!("{}:{}", serde_json::to_string(k).unwrap_or_default(), canonical_json(&m[*k])))
                .collect();
            format!("{{{}}}", parts.join(","))
        }
    }
}

fn entry_digest(raw: &Value) -> String {
    let mut stripped = raw.clone();
    if let Value::Object(m) = &mut stripped {
        m.remove("checksum");
    }
    format!("sha256:{}", sha256_hex(canonical_json(&stripped).as_bytes()))
}

/// verifyEntryChecksum：未填 → skip；相符 → ok；不符 → fail（绝不抛异常）
fn verify_entry_checksum(raw: &Value) -> &'static str {
    let cs = raw.get("checksum").and_then(|v| v.as_str()).unwrap_or("");
    if cs.is_empty() {
        return "skip";
    }
    if cs == entry_digest(raw) { "ok" } else { "fail" }
}

// --------------------------- 信任层（trust.js 白名单式重建） ---------------------------

fn trust_safe_id(v: &Value) -> String {
    let s = v.as_str().unwrap_or("").trim().to_string();
    if s.is_empty() || s.chars().count() > 64 || !id_re().is_match(&s) {
        return String::new();
    }
    s
}

fn trust_safe_version(v: &Value) -> String {
    let s = v.as_str().unwrap_or("").trim().to_string();
    if s.is_empty() || s.chars().count() > MAX_VERSION_LEN {
        return String::new();
    }
    s
}

/// normalizeTrust：只保留 {on:true, at:number, version:string}，其余一律丢弃
/// v3.30.0：pub(crate) —— scene_migrate.rs 的 cloudSceneTrusted 复用（只读白名单重建）
pub(crate) fn trust_normalize(raw: &Value) -> Value {
    let mut out = Map::new();
    for k in KINDS.iter() {
        out.insert(k.to_string(), json!({}));
    }
    if let Value::Object(m) = raw {
        for k in KINDS.iter() {
            if let Some(src) = m.get(*k).and_then(|v| v.as_object()) {
                let mut table = Map::new();
                let mut n = 0usize;
                for (key, e) in src.iter() {
                    if n >= MAX_TRUST_ENTRIES {
                        break;
                    }
                    let id = trust_safe_id(&Value::String(key.clone()));
                    if id.is_empty() {
                        continue;
                    }
                    if !e.is_object() {
                        continue;
                    }
                    if e.get("on").and_then(|v| v.as_bool()) != Some(true) {
                        continue; // 只认显式 true（'true' / 1 / 缺省一律不认）
                    }
                    let at = e.get("at").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    table.insert(
                        id,
                        json!({
                            "on": true,
                            "at": if at.is_finite() && at > 0.0 { at } else { 0.0 },
                            "version": trust_safe_version(e.get("version").unwrap_or(&Value::Null)),
                        }),
                    );
                    n += 1;
                }
                out.insert(k.to_string(), Value::Object(table));
            }
        }
    }
    Value::Object(out)
}

fn count_trusted(t: &Value) -> usize {
    KINDS
        .iter()
        .map(|k| t.get(*k).and_then(|v| v.as_object()).map(|m| m.len()).unwrap_or(0))
        .sum()
}

/// ★★ 全模块唯一的 settings.cloudTrust 写入点（写入内容不来自云端条目）
fn commit_trust(app: &AppHandle, next: Value) -> bool {
    let mut s = load_settings(app);
    s["cloudTrust"] = next;
    save_settings(app, &s);
    true
}

fn trust_snapshot(app: &AppHandle) -> Value {
    let s = load_settings(app);
    trust_normalize(s.get("cloudTrust").unwrap_or(&Value::Null))
}

/// setTrust：入参只有标量 (kind, id, on, meta.version) —— 不读任何云端条目字段
fn trust_set(trust: &Value, kind: &str, id: &Value, on: bool, meta: &Value) -> Result<Value, String> {
    if !KINDS.contains(&kind) {
        return Err(format!("未知条目类型：{}", kind));
    }
    let id2 = trust_safe_id(id);
    if id2.is_empty() {
        return Err("非法条目 id".into());
    }
    let base = trust_normalize(trust);
    let mut next = base.clone();
    if let Value::Object(m) = &mut next {
        let table = m.get_mut(kind).and_then(|v| v.as_object_mut()).unwrap();
        if on {
            if table.len() >= MAX_TRUST_ENTRIES && !table.contains_key(&id2) {
                return Err(format!("信任条目已达上限（{}）", MAX_TRUST_ENTRIES));
            }
            let ver = trust_safe_version(meta.get("version").unwrap_or(&Value::Null));
            table.insert(id2, json!({ "on": true, "at": now_ms(), "version": ver }));
        } else {
            table.remove(&id2); // 停用 = 删条目（不留 on:false）
        }
    }
    Ok(next)
}

// --------------------------- 三层解析（index.js 同范式） ---------------------------

fn cache_root(app: &AppHandle) -> PathBuf {
    app_data_dir(app).join(CACHE_DIR)
}

fn read_json_file(p: &Path) -> Option<Value> {
    let s = fs::read_to_string(p).ok()?;
    serde_json::from_str(&s).ok()
}

/// ② 云端缓存层（读）：index.json + 每条一文件；返回 (entries, syncedAt, sigStatus, sigAlg)
fn read_cached_kind(app: &AppHandle, kind: &str) -> (Vec<Value>, u64, String, String) {
    let empty = (Vec::new(), 0u64, String::new(), String::new());
    let dir = cache_root(app).join(kind);
    let idx = match read_json_file(&dir.join(META_FILE)) {
        Some(v) => v,
        None => return empty,
    };
    let list = match idx.get("entries").and_then(|v| v.as_array()) {
        Some(a) => a.clone(),
        None => return empty,
    };
    let mut out = Vec::new();
    for it in list.iter() {
        let file = match safe_segment(it.get("file").unwrap_or(&Value::Null)) {
            f if !f.is_empty() => f,
            _ => continue,
        };
        if let Some(e) = read_json_file(&dir.join(&file)) {
            let has_id = e.get("id").and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false);
            if e.is_object() && has_id {
                out.push(e);
            }
        }
    }
    (
        out,
        idx.get("syncedAt").and_then(|v| v.as_f64()).unwrap_or(0.0) as u64,
        idx.get("sigStatus").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        idx.get("sigAlg").and_then(|v| v.as_str()).unwrap_or("").to_string(),
    )
}

/// ③ 库内覆盖层（读）：<lib>/glean-ai/cloud/<kind>/*.json —— 与云端层**过同一套校验**；
///    不要求签名（用户即信任源）但填了 checksum 必须相符，不符**该条**丢弃（L6 / D2）。
fn read_lib_kind(app: &AppHandle, kind: &str, known: &HashSet<String>, app_version: &str) -> Vec<Value> {
    let lib = match active_lib_path(app) {
        Some(p) => p,
        None => return Vec::new(),
    };
    let dir = lib.join("glean-ai").join("cloud").join(kind);
    let mut names: Vec<String> = match fs::read_dir(&dir) {
        Ok(rd) => rd
            .flatten()
            .filter(|e| {
                let n = e.file_name().to_string_lossy().to_string();
                e.path().is_file()
                    && n.to_lowercase().ends_with(".json")
                    && !n.starts_with('.')
                    && !n.starts_with('_')
            })
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect(),
        Err(_) => return Vec::new(), // 目录不存在（绝大多数用户）→ 空层
    };
    names.sort();
    let mut out = Vec::new();
    for n in names.iter() {
        let raw = match read_json_file(&dir.join(n)) {
            Some(v) => v,
            None => continue,
        };
        // 单文件可是一条或一个数组（或 {entries:[…]}）→ 统一成数组后过同一套校验
        let list: Vec<Value> = if raw.is_array() {
            raw.as_array().unwrap().clone()
        } else if let Some(a) = raw.get("entries").and_then(|v| v.as_array()) {
            a.clone()
        } else if raw.is_object() {
            vec![raw.clone()]
        } else {
            continue;
        };
        let kept: Vec<Value> = list
            .into_iter()
            .filter(|it| verify_entry_checksum(it) != "fail") // 不符该条丢弃，其余照常（L6）
            .collect();
        let v = validate_catalog(kind, &Value::Array(kept), app_version, known);
        if !v.ok {
            continue;
        }
        for e in v.entries {
            out.push(e);
        }
    }
    out
}

fn active_lib_path(app: &AppHandle) -> Option<PathBuf> {
    let s = load_settings(app);
    let libs = s.get("libraries").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let active_id = s.get("activeLibraryId").and_then(|v| v.as_str()).unwrap_or("");
    libs.into_iter()
        .find(|l| l.get("id").and_then(|v| v.as_str()) == Some(active_id))
        .and_then(|l| l.get("path").and_then(|v| v.as_str()).map(String::from))
        .map(PathBuf::from)
}

/// ① 内置基线（唯一不走校验的一层）→ ② 云端缓存 → ③ 库内覆盖（最高）
/// 同 id 后者覆盖前者；输出保持「首次出现位置」（对齐 JS Map 插入序语义）
fn resolve_kind(app: &AppHandle, kind: &str, known: &HashSet<String>, app_version: &str) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    // (来源列表, source 标) —— 内置 → 云端缓存 → 库内覆盖，后者覆盖前者
    let layers: Vec<(Value, &str)> = vec![
        (builtin_catalog().get(kind).cloned().unwrap_or(json!([])), "builtin"),
        (Value::Array(read_cached_kind(app, kind).0), "cloud"),
        (Value::Array(read_lib_kind(app, kind, known, app_version)), "lib"),
    ];
    for (list, source) in layers {
        if let Value::Array(a) = list {
            for mut e in a.into_iter() {
                e["source"] = json!(source);
                let id = e.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                match out.iter().position(|x| x.get("id").and_then(|v| v.as_str()) == Some(&id)) {
                    Some(pos) => out[pos] = e,
                    None => out.push(e),
                }
            }
        }
    }
    out
}

fn synced_at_of(app: &AppHandle) -> u64 {
    let mut max = 0u64;
    for k in KINDS.iter() {
        let s = read_cached_kind(app, k).1;
        if s > max {
            max = s;
        }
    }
    max
}

fn sig_state_of(app: &AppHandle) -> (u64, String, String) {
    let mut best = (0u64, String::new(), String::new());
    for k in KINDS.iter() {
        let (s, st, alg, _) = {
            let r = read_cached_kind(app, k);
            (r.1, r.2, r.3, ())
        };
        if s > best.0 {
            best = (s, st, alg);
        }
    }
    best
}

// --------------------------- 条目校验（manifest.js validateEntry/validateCatalog） ---------------------------

pub(crate) struct ValidatedCatalog {
    pub ok: bool,
    pub entries: Vec<Value>,
    pub rejected: usize,
    pub dropped_fields: usize,
    pub accepted: usize,
    pub error: String,
}

pub(crate) fn validate_catalog(kind: &str, json: &Value, app_version: &str, known: &HashSet<String>) -> ValidatedCatalog {
    let mut out = ValidatedCatalog {
        ok: false, entries: Vec::new(), rejected: 0, dropped_fields: 0, accepted: 0,
        error: String::new(),
    };
    if !KINDS.contains(&kind) {
        out.error = "未知的清单类型".into();
        return out;
    }
    let list: Vec<Value> = if json.is_array() {
        json.as_array().unwrap().clone()
    } else if let Some(a) = json.get("entries").and_then(|v| v.as_array()) {
        a.clone()
    } else {
        out.error = "目录内容不是数组，也没有 entries 数组".into();
        return out;
    };
    let mut seen: HashSet<String> = HashSet::new();
    for raw in list.iter() {
        let r = validate_entry(kind, raw, app_version, known);
        out.dropped_fields += r.dropped.len();
        if r.rejected {
            out.rejected += 1;
            continue;
        }
        let e = match r.entry {
            Some(e) => e,
            None => {
                out.rejected += 1;
                continue;
            }
        };
        let id = e.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if seen.contains(&id) {
            out.rejected += 1;
            continue; // 同批次 id 重复 → 后者丢弃
        }
        seen.insert(id);
        out.entries.push(e);
    }
    out.accepted = out.entries.len();
    out.ok = true;
    out
}

struct ValidatedEntry {
    rejected: bool,
    entry: Option<Value>,
    dropped: Vec<String>,
}

fn validate_entry(kind: &str, raw: &Value, app_version: &str, known: &HashSet<String>) -> ValidatedEntry {
    let mut out = ValidatedEntry { rejected: false, entry: None, dropped: Vec::new() };
    if !KINDS.contains(&kind) {
        out.rejected = true;
        return out;
    }
    if !raw.is_object() {
        out.rejected = true;
        return out;
    }

    // ① 危险键名 → 整条拒（先扫再裁，避免「裁剪掉了所以看不见」）
    let mut danger = Vec::new();
    find_danger_keys(raw, "", &mut danger, 0);
    if !danger.is_empty() {
        out.rejected = true;
        return out;
    }

    // ② 字段白名单裁剪
    let allow = fields_of(kind);
    let mut kept = Map::new();
    if let Value::Object(m) = raw {
        for (k, v) in m.iter() {
            if allow.iter().any(|a| a == k) {
                kept.insert(k.clone(), v.clone());
            } else {
                out.dropped.push(k.clone());
            }
        }
    }

    // ③ 必填：id / version
    let id = js_str(kept.get("id").unwrap_or(&Value::Null), MAX_ID);
    let version = js_str(kept.get("version").unwrap_or(&Value::Null), MAX_ID);
    if !id_re().is_match(&id) {
        out.rejected = true;
        return out;
    }
    if !ver_re().is_match(&version) {
        out.rejected = true;
        return out;
    }

    // ④ 归一（形状与 Electron entry 同构，渲染层零分叉）
    let mut entry = json!({
        "kind": kind,
        "id": id,
        "version": version,
        "displayName": "",
        "summary": "",
        "minAppVersion": "",
        "checksum": "",
        "origin": "",
        "sideEffect": "",
        "handlerRef": "",
        "transport": "",
        "tags": [],
        "examples": [],
        "extra": {},
        "dropped": [],
        "invalid": "",
    });
    entry["displayName"] = json!(if js_str(kept.get("displayName").unwrap_or(&Value::Null), MAX_NAME).is_empty() {
        id.clone()
    } else {
        js_str(kept.get("displayName").unwrap_or(&Value::Null), MAX_NAME)
    });
    entry["summary"] = json!(js_str(kept.get("summary").unwrap_or(&Value::Null), MAX_SUMMARY));
    entry["minAppVersion"] = json!(js_str(kept.get("minAppVersion").unwrap_or(&Value::Null), MAX_ID));
    entry["checksum"] = json!(js_str(kept.get("checksum").unwrap_or(&Value::Null), MAX_REF));
    entry["origin"] = json!(js_str(kept.get("origin").unwrap_or(&Value::Null), MAX_ID));

    let mut bad: Vec<String> = Vec::new();
    let mav = entry["minAppVersion"].as_str().unwrap_or("").to_string();
    if !mav.is_empty() && ver_re().is_match(&mav) && !app_version.is_empty()
        && cmp_version(app_version, &mav) < 0
    {
        bad.push(format!("需要 Glean {} 或更高版本（当前 {}）", mav, app_version));
    }
    let cs = entry["checksum"].as_str().unwrap_or("").to_string();
    if !cs.is_empty() && !checksum_re().is_match(&cs) {
        bad.push("checksum 格式非法（须 sha256:<64 位十六进制>）".into());
    }

    if kind == "skill" {
        let se = js_str(kept.get("sideEffect").unwrap_or(&Value::Null), 16).to_lowercase();
        if SIDE_EFFECTS.contains(&se.as_str()) {
            entry["sideEffect"] = json!(se);
        } else {
            bad.push("sideEffect 缺失或非法（须为 read / write / network / danger 之一）".into());
        }
        let r = js_str(kept.get("handlerRef").unwrap_or(&Value::Null), MAX_REF);
        if r.is_empty() {
            bad.push("缺少 handlerRef".into());
        } else if resolve_handler_ref(&r, known).is_none() {
            bad.push(format!("handlerRef 无法解析到包内实现：{}", r));
        } else {
            entry["handlerRef"] = json!(r);
        }
        entry["examples"] = json!(pick_array(kept.get("examples").unwrap_or(&Value::Null)));
        entry["extra"]["permissions"] = json!(pick_array(kept.get("permissions").unwrap_or(&Value::Null)));
        entry["extra"]["hasSchema"] = json!(kept.get("inputs").map(is_plain_object).unwrap_or(false)
            || kept.get("outputs").map(is_plain_object).unwrap_or(false));
    } else if kind == "expert" {
        entry["tags"] = json!(pick_array(kept.get("tags").unwrap_or(&Value::Null)));
        entry["extra"]["category"] = json!(js_str(kept.get("category").unwrap_or(&Value::Null), MAX_NAME));
        entry["extra"]["systemPromptRef"] = json!(js_str(kept.get("systemPromptRef").unwrap_or(&Value::Null), MAX_REF));
        entry["extra"]["skillRefs"] = json!(pick_array(kept.get("skillRefs").unwrap_or(&Value::Null)));
        entry["extra"]["quickPrompts"] = json!(pick_array(kept.get("quickPrompts").unwrap_or(&Value::Null)));
    } else {
        let tp = js_str(kept.get("transport").unwrap_or(&Value::Null), 16).to_lowercase();
        if !tp.is_empty() && !TRANSPORTS.contains(&tp.as_str()) {
            bad.push("transport 非法（须为 stdio / http-sse）".into());
        } else {
            entry["transport"] = json!(tp);
        }
        entry["extra"]["command"] = json!(js_str(kept.get("command").unwrap_or(&Value::Null), MAX_REF));
        entry["extra"]["args"] = json!(pick_array(kept.get("args").unwrap_or(&Value::Null)));
        entry["extra"]["envKeys"] = json!(pick_array(kept.get("envKeys").unwrap_or(&Value::Null)));
        entry["extra"]["credentialRef"] = json!(js_str(kept.get("credentialRef").unwrap_or(&Value::Null), MAX_REF));
        entry["extra"]["scope"] = json!(js_str(kept.get("scope").unwrap_or(&Value::Null), MAX_NAME));
    }

    // 缓存文件名用的两个段必须安全；不安全 → 整条拒（否则会写到缓存目录之外）
    if safe_segment(&entry["id"]).is_empty() || safe_segment(&entry["version"]).is_empty() {
        out.rejected = true;
        return out;
    }

    entry["invalid"] = json!(if bad.is_empty() { String::new() } else { bad.join("；") });
    out.entry = Some(entry);
    out
}

// --------------------------- 通道实现（本地 6 通道） ---------------------------

/// cloud:catalog —— 只读目录：纯读盘，零网络（冷启动不阻塞）
#[tauri::command]
pub fn cloud_catalog(app: AppHandle, args: Vec<Value>) -> Value {
    let kind = normalize_kind(args.first().unwrap_or(&Value::Null));
    let kinds: Vec<&str> = if kind.is_empty() {
        KINDS.to_vec()
    } else {
        // 借用安全：kind 只来自 KINDS 闭集（normalize_kind 已收敛），匹配返回引用
        KINDS.iter().copied().find(|k| *k == kind).into_iter().collect()
    };
    let mut by_kind = Map::new();
    let known = known_ids();
    let av = app_version_of(&app);
    for k in kinds.iter() {
        by_kind.insert(k.to_string(), Value::Array(resolve_kind(&app, k, &known, &av)));
    }
    let s = synced_at_of(&app);
    let (sig_at, sig_status, sig_alg) = sig_state_of(&app);
    let _ = sig_at;
    json!({
        "ok": true,
        "byKind": Value::Object(by_kind),
        "syncedAt": s,
        "source": if s > 0 { "cache" } else { "builtin" },
        "stale": if s > 0 { now_ms() - s > STALE_MS } else { true },
        "error": "",
        "signed": sig_status == "ok",
        "sigStatus": sig_status,
        "sigAlg": sig_alg,
    })
}

/// cloud:entry —— 单条详情
#[tauri::command]
pub fn cloud_entry(app: AppHandle, args: Vec<Value>) -> Value {
    let kind = normalize_kind(args.first().unwrap_or(&Value::Null));
    let id = args.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string();
    if kind.is_empty() || id.is_empty() {
        return json!({ "ok": false, "error": "入参需要 kind 与 id", "entry": Value::Null });
    }
    let known = known_ids();
    let av = app_version_of(&app);
    let list = resolve_kind(&app, &kind, &known, &av);
    match list.into_iter().find(|e| e.get("id").and_then(|v| v.as_str()) == Some(&id)) {
        Some(e) => json!({ "ok": true, "entry": e }),
        None => json!({ "ok": false, "error": "目录里没有该条目", "entry": Value::Null }),
    }
}

/// cloud:reset —— 清缓存回落内置基线（**只删这一个目录**，且必须落在 app_data 内）
#[tauri::command]
pub fn cloud_reset(app: AppHandle) -> Value {
    let base = app_data_dir(&app);
    let root = cache_root(&app);
    // 安全性先核再删：根目录名必须是 cloud-cache 且父目录就是 app_data
    let base_abs = base.canonicalize().unwrap_or_else(|_| base.clone());
    let root_abs = root.canonicalize().unwrap_or_else(|_| root.clone());
    let safe = root_abs.file_name().map(|n| n == CACHE_DIR).unwrap_or(false)
        && root_abs.parent().map(|p| p == base_abs).unwrap_or(false);
    if !safe {
        return json!({ "ok": false, "removed": 0, "error": "缓存目录不安全，拒绝清理" });
    }
    let mut removed = 0usize;
    if root.exists() {
        for k in KINDS.iter() {
            if let Ok(rd) = fs::read_dir(root.join(k)) {
                removed += rd.count();
            }
        }
        if fs::remove_dir_all(&root).is_err() {
            return json!({ "ok": false, "removed": removed, "error": "缓存清理失败" });
        }
    }
    json!({ "ok": true, "removed": removed, "error": "" })
}

/// cloud:trust —— 信任快照（纯读；按白名单归一，脏数据出不去）
#[tauri::command]
pub fn cloud_trust(app: AppHandle) -> Value {
    trust_snapshot(&app)
}

/// cloud:disable —— 停用（降权**免审**，拍板 D1：安全边界在「引入」而非「移除」）；
/// 只写 false（setTrust on=false = 删条目）
#[tauri::command]
pub fn cloud_disable(app: AppHandle, args: Vec<Value>) -> Value {
    // 对齐 Electron：kind 传**原值**（trust.js 用闭集 indexOf 判定，不做 normalize）
    let kind = args.first().and_then(|v| v.as_str()).unwrap_or("").to_string();
    let id = args.get(1).cloned().unwrap_or(Value::Null);
    let snap = trust_snapshot(&app);
    match trust_set(&snap, &kind, &id, false, &Value::Null) {
        Ok(next) => {
            commit_trust(&app, next);
            json!({ "ok": true, "error": "", "trust": trust_snapshot(&app) })
        }
        Err(e) => json!({ "ok": false, "error": e, "trust": trust_snapshot(&app) }),
    }
}

/// cloud:forget —— 清空全部信任（设置页「撤销全部」入口；只降权，免审）
#[tauri::command]
pub fn cloud_forget(app: AppHandle) -> Value {
    let snap = trust_snapshot(&app);
    let before = count_trusted(&snap);
    // 仍经**唯一**赋值点落盘
    commit_trust(&app, trust_normalize(&Value::Null));
    json!({ "ok": true, "removed": before, "error": "", "trust": trust_snapshot(&app) })
}

// =====================================================================
// v3.26.0 第四批·下：cloud.sync_catalog（联网拉取 + ed25519 验签 + 审批闸）
//                     + cloud.enable_entry（提权写信任 + 审批闸）
//
// 与 Electron（cloud/index.js + cloud/verify.js + ai/index.js runToolViaGate）逐条对齐：
//   · cloud:sync / cloud:enable 通道自己不干活，只把动作转交注册表工具
//     cloud.sync_catalog（sideEffect 'network'）/ cloud.enable_entry（'write'）——
//     必经审批闸门，未就绪/被拒 → fail-closed，绝不直连（R2）。
//   · 页面发起（runToolViaGate 同构）：rid = manual-<ts>-<seq>、turn 固定 0；
//     ★ 必须补发 call 事件（渲染层 ai:tool 总入口按「先见 call 才造卡」设计）；
//     ★ 终态事件两生产者都补齐：denied 只发 denied，成功只发 result（防卡死在「等待审批」）。
//   · sync 路径两道闸门（L5 fail-closed 整批拒）：目录级 ed25519 签名（缺失 missing /
//     alg≠ed25519 或验签不过 bad）→ 过了才逐条 checksum，任一不符整批拒；
//     fetch 之后、落盘之前，任一步失败旧缓存原样保留（落盘集中在最后一次性完成）。
//   · 拉取三前置：host 白名单（双保险）→ 未截断（512KB 上限）→ 能解析成 JSON。
//   · enable 是提权唯一写入口：只在闸门放行后 trust_set(kind,id,true)，
//     写入内容不来自云端条目；降权（disable/forget）免审，已在本批·中落地。
//   · 授权分两层不混：mcpGrants = 运行时工具授权（once/session/always 落盘）；
//     cloudTrust = 云端条目信任（本批 enable 才写）。
//   · 授权键与 Electron 同口径：grantSid = serverId || 'glean'；grantShort = id 非前缀
//     时取末段（'cloud.sync_catalog' → 'sync_catalog'）。
//
// 诚实化差异（有意，不逐字照抄 Electron 缺口）：
//   · Electron 的 sync 失败只进工具卡时间线（handler 正常返回 → 外层 ok:true →
//     UI 反而 toast「已同步」）；Tauri 侧失败如实回 {ok:false, error:人话}，
//     渲染层展示「同步失败：…」。
//
// 跨语言一致性（ed25519）：
//   · 只「验」不「签」——包内无签名能力、无私钥（签名在仓库外离线脚本）。
//   · 生产公钥 = 代码常量（L2：用户不可配），与 cloud/verify.js 逐字一致。
//   · 被签载荷 = canonicalJson({v:1, entries})，canonical_json 复用 v3.25 手写实现。
//   · ed25519-dalek 纯 Rust 可交叉编译；PEM 解析手写（SPKI DER 末 32 字节即公钥），
//     cargo test 用 Node crypto 真签向量钉死双侧一致。
// =====================================================================

use base64::Engine;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::Emitter;

// --------------------------- 常量（与 cloud/index.js / verify.js 同值） ---------------------------

/// cloud/index.js CATALOG_BASE：代码常量，用户不可配（可配 = 给 SSRF 开后门）
const CATALOG_BASE: &str = "https://gitee.com/xuanxiaoyunyou/glean-catalog/raw/main/catalog/";
/// 二次域名校验（双保险）：即便上面常量被改错，host 不命中这里也一律拒
const CATALOG_HOSTS: [&str; 2] = ["gitee.com", "raw.githubusercontent.com"];
const SYNC_TIMEOUT_MS: u64 = 20_000; // cloud/index.js 单次拉取超时
const MAX_NET_BYTES: usize = 512 * 1024; // tools/net-tools.js MAX_BYTES
// ai/index.js 审批常量
const APPROVAL_TIMEOUT_MS: u64 = 120_000;
const DENY_CONTENT: &str = "用户拒绝了该工具调用";

// cloud/verify.js 逐字（门禁跨源比对）：
// CLOUD_VERIFY_CONST_BEGIN
const SIG_ALG: &str = "ed25519";
const SIG_PAYLOAD_V: i64 = 1;
/// 生产公钥 —— 代码常量，用户不可配（L2）
const PUBLIC_KEY_PEM: &str = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEApLOaTxlU9+BLCojX40uo/1KOw6d0wSPEuBXlYpcaFwY=\n-----END PUBLIC KEY-----\n";
// CLOUD_VERIFY_CONST_END

fn catalog_file_of(kind: &str) -> &'static str {
    match kind {
        "expert" => "experts.json",
        "skill" => "skills.json",
        "connector" => "connectors.json",
        _ => "",
    }
}

fn kind_label(kind: &str) -> &'static str {
    match kind {
        "expert" => "专家",
        "skill" => "技能",
        "connector" => "连接器",
        _ => "",
    }
}

// --------------------------- 签名与内容真验（verify.js L5 口径） ---------------------------

/// 被签名载荷：canonicalJson({ v: SIG_PAYLOAD_V, entries }) —— 定义唯一，见 L3
fn signature_payload(entries: &Value) -> String {
    canonical_json(&json!({ "v": SIG_PAYLOAD_V, "entries": entries }))
}

/// PEM（SPKI）→ 末 32 字节即 ed25519 公钥原始串
fn pub_key_raw() -> Option<Vec<u8>> {
    let body = PUBLIC_KEY_PEM
        .strip_prefix("-----BEGIN PUBLIC KEY-----\n")?
        .strip_suffix("-----END PUBLIC KEY-----\n")?;
    let der = base64::engine::general_purpose::STANDARD.decode(body.trim()).ok()?;
    if der.len() < 32 {
        return None;
    }
    Some(der[der.len() - 32..].to_vec())
}

/// verifyCatalogSignature → (status: missing|bad|ok, error)
/// 缺 signature → missing；alg 缺失/≠ed25519（防算法降级）或 entries 非数组或验签失败 → bad
fn verify_catalog_signature(doc: &Value) -> (String, String) {
    if !doc.is_object() {
        return ("missing".into(), "目录不是对象".into());
    }
    let sig = doc.get("signature").and_then(|v| v.as_str()).unwrap_or("");
    if sig.is_empty() {
        return ("missing".into(), String::new());
    }
    let alg = doc.get("alg").and_then(|v| v.as_str()).unwrap_or("");
    if alg != SIG_ALG {
        return (
            "bad".into(),
            format!(
                "算法不受支持（必须为 {}）：{}",
                SIG_ALG,
                if alg.is_empty() { "(缺失)" } else { alg }
            ),
        );
    }
    let entries = doc.get("entries");
    if !entries.map(|v| v.is_array()).unwrap_or(false) {
        return ("bad".into(), "entries 不是数组".into());
    }
    let raw = match pub_key_raw() {
        Some(r) => r,
        None => return ("bad".into(), "验签异常：公钥解析失败".into()),
    };
    let vk = match VerifyingKey::from_bytes(&{
        let mut k = [0u8; 32];
        k.copy_from_slice(&raw);
        k
    }) {
        Ok(v) => v,
        Err(_) => return ("bad".into(), "验签异常：公钥解析失败".into()),
    };
    let sig_bytes = match base64::engine::general_purpose::STANDARD.decode(sig) {
        Ok(b) => b,
        Err(_) => return ("bad".into(), "验签异常：签名字段不是合法 base64".into()),
    };
    let sb: [u8; 64] = match sig_bytes.try_into() {
        Ok(a) => a,
        Err(_) => return ("bad".into(), "签名与目录内容不匹配".into()),
    };
    let signature = Signature::from_bytes(&sb);
    let data = signature_payload(entries.unwrap_or(&Value::Null));
    match vk.verify(data.as_bytes(), &signature) {
        Ok(_) => ("ok".into(), String::new()),
        Err(_) => ("bad".into(), "签名与目录内容不匹配".into()),
    }
}

/// verifyCatalogDoc：两道闸门合并入口。签名不过 → 直接整批拒；
/// 过了才逐条真验，任一不符整批拒（L5 fail-closed，不半信）。
fn verify_catalog_doc(doc: &Value) -> Result<(), String> {
    let (status, err) = verify_catalog_signature(doc);
    match status.as_str() {
        "ok" => {}
        "missing" => return Err("目录缺少签名（云来源目录必须签名）".into()),
        _ => return Err(format!("签名校验失败：{}", err)),
    }
    let entries = doc.get("entries").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let mut bad: Vec<String> = Vec::new();
    for (i, e) in entries.iter().enumerate() {
        if verify_entry_checksum(e) == "fail" {
            let id = match e.get("id") {
                Some(Value::String(s)) => s.clone(),
                Some(other) => other.to_string(),
                None => format!("#{}", i),
            };
            bad.push(id);
        }
    }
    if !bad.is_empty() {
        let head: Vec<String> = bad.iter().take(3).cloned().collect();
        return Err(format!(
            "内容与声明不符（checksum 不匹配）：{}{}",
            head.join("、"),
            if bad.len() > 3 { format!(" 等 {} 条", bad.len()) } else { String::new() }
        ));
    }
    Ok(())
}

// --------------------------- 拉取（R2 唯一联网出口，必经闸门才可达） ---------------------------

/// 拉一份 kind 的目录 JSON。三条前置：host 白名单 → 未截断 → 能解析成 JSON
async fn fetch_kind(client: &reqwest::Client, kind: &str) -> Result<(Value, String), String> {
    let url = format!("{}{}", CATALOG_BASE, catalog_file_of(kind));
    let host = reqwest::Url::parse(&url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_lowercase()))
        .unwrap_or_default();
    if host.is_empty() || !CATALOG_HOSTS.contains(&host.as_str()) {
        return Err(format!("目录域名不在白名单：{}", if host.is_empty() { "(无法解析)" } else { &host }));
    }
    let mut resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("拉取失败：{}", e))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("拉取失败：HTTP {}", status.as_u16()));
    }
    let mut buf: Vec<u8> = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("拉取失败：{}", e))? {
        if buf.len() + chunk.len() > MAX_NET_BYTES {
            return Err("响应体被截断，拒绝解析半份 JSON".into());
        }
        buf.extend_from_slice(&chunk);
    }
    let json: Value = serde_json::from_slice(&buf).map_err(|_| "返回内容不是合法 JSON".to_string())?;
    Ok((json, url))
}

// --------------------------- 落盘（sync 整批通过后一次性完成） ---------------------------

/// 原子写：先写 <file>.tmp 再 rename —— 崩在中间只会留 .tmp
fn write_json_atomic(abs: &Path, obj: &Value) -> Result<(), String> {
    let tmp = abs.with_extension("json.tmp");
    if let Some(dir) = abs.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(obj).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, abs).map_err(|e| e.to_string())
}

/// 落一个 kind：每条一文件 + 一份 index.json；随后淘汰（同 id 只留当前 + 上一版）
fn write_kind(app: &AppHandle, kind: &str, entries: &[Value], rejected: usize, dropped_fields: usize, source_url: &str, stamp: u64) -> Result<(), String> {
    let dir = cache_root(app).join(kind);
    fs::create_dir_all(&dir).map_err(|e| format!("缓存目录不可用：{}", e))?;
    let mut idx_entries = Vec::new();
    let mut keep: Vec<String> = vec![META_FILE.to_string()];
    for e in entries.iter() {
        let name = format!(
            "{}@{}.json",
            safe_segment(e.get("id").unwrap_or(&Value::Null)),
            safe_segment(e.get("version").unwrap_or(&Value::Null))
        );
        if name.contains("@.json") || name.starts_with("@") {
            return Err("缓存文件名不安全，拒绝落盘".into());
        }
        write_json_atomic(&dir.join(&name), e)?;
        keep.push(name.clone());
        idx_entries.push(json!({
            "id": e.get("id").cloned().unwrap_or(Value::Null),
            "version": e.get("version").cloned().unwrap_or(Value::Null),
            "file": name,
            "invalid": e.get("invalid").cloned().unwrap_or(json!("")),
        }));
    }
    let idx = json!({
        "kind": kind,
        "syncedAt": stamp,
        "sourceUrl": source_url,
        "rejected": rejected,
        "droppedFields": dropped_fields,
        // 只记录「签名验过」的结论，不落签名原文（验签必须对原始 doc 做，已在闸门完成）
        "sigStatus": "ok",
        "sigAlg": SIG_ALG,
        "entries": idx_entries,
    });
    write_json_atomic(&dir.join(META_FILE), &idx)?;
    prune_cache_dir(&dir, &keep);
    Ok(())
}

/// 淘汰：keepSet（当前 + META）之外的 <id>@<ver>.json 按 id 分组留最新 1 份，余删；残留 .tmp 一并清
fn prune_cache_dir(dir: &Path, keep: &[String]) {
    let names: Vec<String> = match fs::read_dir(dir) {
        Ok(rd) => rd
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .collect(),
        Err(_) => return,
    };
    let mut by_id: std::collections::HashMap<String, Vec<(String, u64)>> = std::collections::HashMap::new();
    for n in names.iter() {
        if keep.contains(n) || n.ends_with(".tmp") {
            continue;
        }
        let at = match n.find('@') {
            Some(i) if i > 0 && n.to_lowercase().ends_with(".json") => i,
            _ => continue,
        };
        let id = n[..at].to_string();
        let mtime = fs::metadata(dir.join(n)).ok().and_then(|m| m.modified().ok()).and_then(|t| {
            t.duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_millis() as u64)
        }).unwrap_or(0);
        by_id.entry(id).or_default().push((n.clone(), mtime));
    }
    for (_id, mut st) in by_id {
        st.sort_by(|a, b| b.1.cmp(&a.1));
        for (n, _) in st.iter().skip(1) {
            let _ = fs::remove_file(dir.join(n));
        }
    }
    for n in names.iter() {
        if n.ends_with(".tmp") {
            let _ = fs::remove_file(dir.join(n));
        }
    }
}

// --------------------------- 同步主流程 ---------------------------

/// sync()：拉取 → 验签 + 逐条内容真验 → 形态校验 → 整批通过才落盘
/// （任一步失败旧缓存原样保留 —— 不半写）
async fn do_sync(app: &AppHandle) -> Value {
    let known = known_ids();
    let av = app_version_of(app);
    let mut res = json!({ "ok": false, "kinds": {}, "accepted": 0, "rejected": 0,
        "droppedFields": 0, "syncedAt": 0, "error": "" });
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_millis(SYNC_TIMEOUT_MS))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            res["error"] = json!(format!("同步失败：{}", e));
            return res;
        }
    };
    let mut staged: Vec<(String, Vec<Value>, usize, usize, String)> = Vec::new();
    for k in KINDS.iter() {
        let f = match fetch_kind(&client, k).await {
            Ok(f) => f,
            Err(e) => {
                res["error"] = json!(format!("{}：{}", kind_label(k), e));
                return res; // 旧缓存原样保留
            }
        };
        if let Err(reason) = verify_catalog_doc(&f.0) {
            res["error"] = json!(format!("{}：{}", kind_label(k), reason));
            return res;
        }
        let v = validate_catalog(k, &f.0, &av, &known);
        if !v.ok {
            res["error"] = json!(format!("{}：{}", kind_label(k), v.error));
            return res;
        }
        *res.get_mut("accepted").unwrap() = json!(res["accepted"].as_i64().unwrap_or(0) + v.accepted as i64);
        *res.get_mut("rejected").unwrap() = json!(res["rejected"].as_i64().unwrap_or(0) + v.rejected as i64);
        *res.get_mut("droppedFields").unwrap() = json!(res["droppedFields"].as_i64().unwrap_or(0) + v.dropped_fields as i64);
        res["kinds"][k] = json!({ "accepted": v.accepted, "rejected": v.rejected, "droppedFields": v.dropped_fields });
        staged.push((k.to_string(), v.entries, v.rejected, v.dropped_fields, f.1));
    }
    // 全部 kind 都过了 → 一次性落盘
    let stamp = now_ms();
    for (k, entries, rejected, dropped, url) in staged.iter() {
        if let Err(e) = write_kind(app, k, entries, *rejected, *dropped, url, stamp) {
            res["error"] = json!(format!("缓存写入失败：{}", e));
            return res;
        }
    }
    res["syncedAt"] = json!(stamp);
    res["ok"] = json!(true);
    res
}

// --------------------------- 页面发起的审批闸（runToolViaGate 同构） ---------------------------

static MANUAL_SEQ: AtomicU64 = AtomicU64::new(0);

fn manual_rid() -> String {
    let n = MANUAL_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    format!("manual-{}-{}", now_ms(), n)
}

/// grantShort：id 不带 'glean.' 前缀 → 取末段（'cloud.sync_catalog' → 'sync_catalog'）；
/// sid 恒为 'glean'（serverId 为空）
/// v3.30.0：pub(crate) —— scene_migrate.rs 的 scene 2 通道复用同一授权键口径
pub(crate) fn grant_short_of(tool_id: &str) -> &str {
    match tool_id.strip_prefix("glean.") {
        Some(s) => s,
        None => tool_id.rsplit('.').next().unwrap_or(tool_id),
    }
}

fn get_always_grant(app: &AppHandle, tool_id: &str) -> bool {
    load_settings(app)
        .get("mcpGrants")
        .and_then(|g| g.get("glean"))
        .and_then(|g| g.get(grant_short_of(tool_id)))
        .and_then(|v| v.as_str())
        .map(|v| v == "always")
        .unwrap_or(false)
}

fn set_always_grant(app: &AppHandle, tool_id: &str) {
    let short = grant_short_of(tool_id).to_string();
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

/// UI 发起（turn 0）的审批闸：read 免审不适用（两只工具恒 network/write）；
/// session（内存）/ always（mcpGrants 落盘）→ 直接放行；否则发 await 等决议，
/// 超时 fail-closed deny。UI 路径没有 abort 源（flag 恒 false，select 的中止臂永不触发）。
/// v3.30.0：pub(crate) —— scene_migrate.rs 的 scene_export/scene_import 复用同一闸门链路
pub(crate) async fn ui_gate(
    app: &AppHandle,
    tool_id: &str,
    wire: &str,
    args: &Value,
    rid: &str,
    side_effect: &str,
) -> Result<(), String> {
    if crate::tools_approval::session_grants().lock().unwrap().contains(tool_id) {
        return Ok(()); // decision: session
    }
    if get_always_grant(app, tool_id) {
        return Ok(()); // decision: always
    }
    let (red, did_redact) = crate::tools_loop::redact_args(args);
    let mut ev = json!({
        "reqId": rid, "phase": "await", "id": rid, "name": wire,
        "args": red, "turn": 0,
        "policy": { "sideEffect": side_effect, "source": "builtin", "requiresApproval": true },
    });
    if did_redact {
        ev["argsRedacted"] = json!(true);
    }
    let _ = app.emit("ai:tool", ev);

    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    crate::tools_approval::register_approval(rid, tx);
    let flag = Arc::new(AtomicBool::new(false)); // UI 路径无中止源
    let decision = tokio::select! {
        r = rx => r.unwrap_or_else(|_| "deny".to_string()),
        _ = tokio::time::sleep(Duration::from_millis(APPROVAL_TIMEOUT_MS)) => "__timeout__".to_string(),
        _ = async {
            let mut tick = tokio::time::interval(Duration::from_millis(200));
            loop {
                tick.tick().await;
                if flag.load(Ordering::SeqCst) { break; }
            }
        } => "__abort__".to_string(),
    };
    crate::tools_approval::remove_approval(rid); // 决策后条目必须删干净（防泄漏）

    match decision.as_str() {
        "__timeout__" => Err("审批超时，已拒绝".into()),
        "__abort__" => Err(DENY_CONTENT.into()),
        "once" => Ok(()),
        "session" => {
            crate::tools_approval::session_grants().lock().unwrap().insert(tool_id.to_string());
            Ok(())
        }
        "always" => {
            set_always_grant(app, tool_id);
            Ok(())
        }
        _ => Err(DENY_CONTENT.into()), // deny / 未知值 → fail-closed
    }
}

// --------------------------- 两通道（桥 REAL：cloud_sync / cloud_enable） ---------------------------

/// cloud:sync —— 页面「同步云端目录」入口。自己不联网，转交 cloud.sync_catalog 语义（必过闸）。
#[tauri::command]
pub async fn cloud_sync(app: AppHandle) -> Value {
    let t0 = Instant::now();
    let rid = manual_rid();
    let args = json!({});
    // ★ 补发 call 事件：渲染层按「先见 call 才造卡」，未见 call 的 await 会被丢弃
    let _ = app.emit("ai:tool", json!({
        "reqId": rid, "phase": "call", "id": rid,
        "name": "cloud__sync_catalog", "args": args, "turn": 0,
    }));
    crate::tools_approval::remember_detail(&rid, &args);
    let mut denied = false;
    let mut error = String::new();
    let ok;
    match ui_gate(&app, "cloud.sync_catalog", "cloud__sync_catalog", &args, &rid, "network").await {
        Err(reason) => {
            denied = true;
            error = reason.clone();
            let _ = app.emit("ai:tool", json!({
                "reqId": rid, "phase": "denied", "id": rid, "reason": reason, "turn": 0,
            }));
            ok = false;
        }
        Ok(()) => {
            let r = do_sync(&app).await;
            if r.get("ok").and_then(|v| v.as_bool()).unwrap_or(false) {
                ok = true;
            } else {
                ok = false;
                // 诚实化差异：失败如实回人话（Electron 该路径错误只进工具卡）
                error = format!("同步失败：{}（已保留本地缓存）", r["error"].as_str().unwrap_or("未知原因"));
            }
        }
    }
    crate::tools_approval::forget_detail(&rid);
    if !denied {
        let _ = app.emit("ai:tool", json!({
            "reqId": rid, "phase": "result", "id": rid, "ok": ok,
            "summary": Value::Null,
            "error": if ok { Value::Null } else { json!(error.clone()) },
            "turn": 0,
        }));
    }
    json!({
        "ok": ok,
        "denied": denied,
        "ms": t0.elapsed().as_millis() as u64,
        "error": error,
        "catalog": if ok { cloud_catalog(app.clone(), Vec::new()) } else { Value::Null },
    })
}

/// cloud:enable —— 提权唯一写入口：必过审批闸，放行后 trust_set(kind,id,true)。
/// 写入内容不来自云端条目（只有 kind/id/version 三标量）。
#[tauri::command]
pub async fn cloud_enable(app: AppHandle, args: Vec<Value>) -> Value {
    // 双形态兼容：Electron 通道收 {kind,id} 对象；Tauri 桥通用包装按位置透传 ['kind','id']
    let p = match args.first() {
        Some(v) if v.is_object() => v.clone(),
        _ => json!({
            "kind": args.first().cloned().unwrap_or(Value::Null),
            "id": args.get(1).cloned().unwrap_or(Value::Null),
        }),
    };
    let kind = p.get("kind").cloned().unwrap_or(Value::Null);
    let id = p.get("id").cloned().unwrap_or(Value::Null);
    let rid = manual_rid();
    let call_args = json!({ "kind": kind, "id": id });
    let _ = app.emit("ai:tool", json!({
        "reqId": rid, "phase": "call", "id": rid,
        "name": "cloud__enable_entry", "args": call_args, "turn": 0,
    }));
    crate::tools_approval::remember_detail(&rid, &call_args);
    let mut ok = false;
    let mut denied = false;
    let mut error = String::new();
    match ui_gate(&app, "cloud.enable_entry", "cloud__enable_entry", &call_args, &rid, "write").await {
        Err(reason) => {
            denied = true;
            error = reason.clone();
            let _ = app.emit("ai:tool", json!({
                "reqId": rid, "phase": "denied", "id": rid, "reason": reason, "turn": 0,
            }));
        }
        Ok(()) => {
            // 与 Electron handler 同口径：version 取 args.version（缺省 ''）→ meta 只认 version
            let version = p.get("version").cloned().unwrap_or(json!(""));
            let snap = trust_snapshot(&app);
            match trust_set(&snap, kind.as_str().unwrap_or(""), &id, true, &json!({ "version": version })) {
                Err(e) => {
                    error = e;
                }
                Ok(next) => {
                    commit_trust(&app, next);
                    ok = true;
                }
            }
            if !denied {
                let _ = app.emit("ai:tool", json!({
                    "reqId": rid, "phase": "result", "id": rid, "ok": ok,
                    "summary": Value::Null,
                    "error": if ok { Value::Null } else { json!(error.clone()) },
                    "turn": 0,
                }));
            }
        }
    }
    crate::tools_approval::forget_detail(&rid);
    json!({
        "ok": ok,
        "denied": denied,
        "error": error,
        "trust": trust_snapshot(&app),
    })
}

// =====================================================================
// v3.25.0 单测（cargo test 真跑；校验向量来自 Node 真源真算，双侧硬编码一致）
// =====================================================================
#[cfg(test)]
mod v3250_tests {
    use super::*;

    #[test]
    fn canonical_json_matches_node_vector() {
        // Node 真源：canonicalJson({b:1,a:'x',c:[true,null,'y'],d:{z:2.5,k:3.0}})
        //   = {"a":"x","b":1,"c":[true,null,"y"],"d":{"k":3,"z":2.5}}
        // ★ d.k 是 3.0（f64）→ 必须输出 "3"（serde 默认会给 "3.0"，那是漂移）
        let v: Value = serde_json::from_str(r#"{"b":1,"a":"x","c":[true,null,"y"],"d":{"z":2.5,"k":3.0}}"#).unwrap();
        assert_eq!(
            canonical_json(&v),
            r#"{"a":"x","b":1,"c":[true,null,"y"],"d":{"k":3,"z":2.5}}"#
        );
        // 键序无关：打乱输入顺序输出不变
        let v2: Value = serde_json::from_str(r#"{"a":"x","b":1}"#).unwrap();
        assert_eq!(canonical_json(&v2), r#"{"a":"x","b":1}"#);
    }

    #[test]
    fn entry_digest_matches_node_vector() {
        // Node 真源（cloud/verify.js entryDigest 真算）：
        let raw: Value = serde_json::json!({
            "id": "probe-entry", "version": "1.2.0", "displayName": "探针条目",
            "summary": "校验向量",
            "checksum": "sha256:0000000000000000000000000000000000000000000000000000000000000000"
        });
        assert_eq!(
            entry_digest(&raw),
            "sha256:08d99a27553088ab93bffbffe8726e1019653d6b6bcecc99b02fd9fd5073eb3f"
        );
        let raw2: Value = serde_json::json!({ "id": "x1", "version": "0.0.1", "tags": ["a","b"] });
        assert_eq!(
            entry_digest(&raw2),
            "sha256:c310e944338e57cfb5f243a141a136aeb5f78475e76d5b033ae549d6caf59635"
        );
        // 去掉 checksum 自身再算：填上真 checksum 后 verify 应 ok
        let mut raw3 = raw.clone();
        raw3["checksum"] = json!(entry_digest(&{
            let mut x = raw.clone();
            if let Value::Object(m) = &mut x { m.remove("checksum"); }
            x
        }));
        // 等价写法防口误：直接核 verify
        assert_eq!(verify_entry_checksum(&raw3), "ok");
        // 篡改一个字段 → fail
        raw3["summary"] = json!("被篡改");
        assert_eq!(verify_entry_checksum(&raw3), "fail");
        // 未填 checksum → skip（不校验也不判错）
        assert_eq!(verify_entry_checksum(&json!({ "id": "x" })), "skip");
    }

    #[test]
    fn danger_key_rejects_whole_entry() {
        let known = known_ids();
        // handlerRef 是合法字段；handler / __proto__ 是危险键 → 整条拒（不是裁掉该字段）
        let bad = json!({ "id": "x", "version": "1.0.0", "handler": "evil" });
        assert!(validate_entry("skill", &bad, "3.25.0", &known).rejected);
        let nested = json!({ "id": "x", "version": "1.0.0", "inputs": { "a": { "__proto__": 1 } } });
        assert!(validate_entry("skill", &nested, "3.25.0", &known).rejected);
        // 深度护栏：>6 层不再扫（防打爆栈）
        let mut deep = json!({ "id": "x", "version": "1.0.0" });
        let mut cur = json!({ "handler": 1 });
        for _ in 0..9 {
            cur = json!({ "wrap": cur });
        }
        deep["inputs"] = cur;
        assert!(!validate_entry("skill", &deep, "3.25.0", &known).rejected);
    }

    #[test]
    fn whitelist_trims_and_handler_ref_looks_up_table() {
        let known = known_ids();
        assert!(!known.is_empty(), "tools-catalog.json 必须解析出声明集");
        // sideEffect 缺失 + handlerRef 查不到 → 只标 invalid 不硬拒（除 skill 必填外整条仍产出）
        let raw = json!({
            "id": "probe-skill", "version": "1.0.0", "displayName": "探针技能",
            "handlerRef": "glean.nonexistent_tool", "evilField": 1
        });
        let r = validate_entry("skill", &raw, "3.25.0", &known);
        assert!(!r.rejected);
        assert_eq!(r.dropped, vec!["evilField"]);
        let e = r.entry.unwrap();
        assert_eq!(e["invalid"].as_str().unwrap().contains("sideEffect 缺失或非法"), true);
        assert_eq!(e["invalid"].as_str().unwrap().contains("handlerRef 无法解析到包内实现"), true);
        // 查得到 → handlerRef 生效（read 类必须免审免查表失败）
        let ok_raw = json!({
            "id": "probe-skill2", "version": "1.0.0",
            "sideEffect": "read", "handlerRef": "glean.search_notes"
        });
        let r2 = validate_entry("skill", &ok_raw, "3.25.0", &known);
        let e2 = r2.entry.unwrap();
        assert_eq!(e2["invalid"], "");
        assert_eq!(e2["handlerRef"], "glean.search_notes");
        // sideEffect 非法不猜 read
        let r3 = validate_entry("skill", &json!({ "id": "y", "version": "1.0.0", "sideEffect": "stealth" }), "3.25.0", &known);
        assert!(r3.entry.unwrap()["invalid"].as_str().unwrap().contains("sideEffect"));
    }

    #[test]
    fn version_gate_and_checksum_format() {
        let known = known_ids();
        let raw = json!({
            "id": "future", "version": "1.0.0", "minAppVersion": "9.9.9",
            "checksum": "sha256:not-hex"
        });
        let e = validate_entry("expert", &raw, "3.25.0", &known).entry.unwrap();
        let inv = e["invalid"].as_str().unwrap();
        assert!(inv.contains("需要 Glean 9.9.9"));
        assert!(inv.contains("checksum 格式非法"));
        // 当前版本更高 → 无版本门槛
        let raw2 = json!({ "id": "old", "version": "1.0.0", "minAppVersion": "1.0.0" });
        let e2 = validate_entry("expert", &raw2, "3.25.0", &known).entry.unwrap();
        assert_eq!(e2["invalid"], "");
    }

    #[test]
    fn catalog_dedup_and_counts() {
        let known = known_ids();
        let cat = json!([
            { "id": "dup", "version": "1.0.0" },
            { "id": "dup", "version": "2.0.0" },
            { "not-object": true },
            { "id": "BAD ID", "version": "1.0.0" }
        ]);
        let v = validate_catalog("expert", &cat, "3.25.0", &known);
        assert!(v.ok);
        assert_eq!(v.accepted, 1, "dup 只留首个，坏 id 硬拒");
        assert_eq!(v.rejected, 3);
    }

    #[test]
    fn trust_set_on_off_and_normalize() {
        // 只认显式 true：'true' / 1 / 缺省一律不认
        let raw = json!({ "expert": { "a": { "on": true, "at": 100, "version": "1.0.0" },
            "b": { "on": "true", "at": 1 }, "c": { "on": 1 }, "d": { "junk": 1 } } });
        let t = trust_normalize(&raw);
        let ex = t["expert"].as_object().unwrap();
        assert_eq!(ex.len(), 1, "只有显式 on:true 留下");
        assert!(ex.contains_key("a"));
        // setTrust on=false = 删条目（不留 on:false）
        let t2 = trust_set(&t, "expert", &json!("a"), false, &Value::Null).unwrap();
        assert_eq!(t2["expert"].as_object().unwrap().len(), 0);
        // on=true 写入 {on,at,version}，meta 只认 version 一个键
        let t3 = trust_set(&t, "skill", &json!("s1"), true, &json!({ "version": "2.0.0", "hax": 1 })).unwrap();
        let e = t3["skill"]["s1"].as_object().unwrap();
        assert_eq!(e.get("on"), Some(&json!(true)));
        assert!(e.get("at").unwrap().as_f64().unwrap() > 0.0);
        assert_eq!(e.get("version"), Some(&json!("2.0.0")));
        assert!(e.get("hax").is_none(), "meta 只认 version，其余一律不进表");
        // 跨 kind 不串
        assert!(t3["expert"].as_object().unwrap().contains_key("a"));
        // 非法 kind / 非法 id → Err
        assert!(trust_set(&t, "book", &json!("a"), true, &Value::Null).is_err());
        assert!(trust_set(&t, "expert", &json!("../evil"), true, &Value::Null).is_err());
    }

    #[test]
    fn safe_segment_rejects_traversal() {
        assert_eq!(safe_segment(&json!("ok-id_1")), "ok-id_1");
        assert_eq!(safe_segment(&json!("..")), "");
        assert_eq!(safe_segment(&json!("a..b")), "");
        assert_eq!(safe_segment(&json!("a/b")), "");
        assert_eq!(safe_segment(&json!("a\\b")), "");
        assert_eq!(safe_segment(&json!("a:b")), "");
        assert_eq!(safe_segment(&json!("")), "");
        assert_eq!(safe_segment(&json!(".")), "");
    }

    #[test]
    fn builtin_json_shape_matches_electron() {
        let b = builtin_catalog();
        assert_eq!(b["expert"].as_array().unwrap().len(), 1, "内置 1 专家");
        assert_eq!(b["skill"].as_array().unwrap().len(), 4, "内置 4 技能");
        assert_eq!(b["connector"].as_array().unwrap().len(), 1, "内置 1 连接器");
        let ids: Vec<&str> = b["skill"].as_array().unwrap()
            .iter().map(|e| e["id"].as_str().unwrap()).collect();
        assert!(ids.contains(&"append-diary") && ids.contains(&"hot-news"));
        // 内置层全部 origin=builtin 且没有危险键
        for k in KINDS.iter() {
            for e in b[k].as_array().unwrap() {
                assert_eq!(e["origin"], "builtin");
                let mut d = Vec::new();
                find_danger_keys(e, "", &mut d, 0);
                assert!(d.is_empty(), "内置层不得含危险键：{:?}", d);
            }
        }
    }
}

// =====================================================================
// v3.26.0 单测（cargo test 真跑；ed25519 向量来自 Node crypto 真签真算，双侧硬编码一致）
// =====================================================================
#[cfg(test)]
mod v3260_tests {
    use super::*;

    #[test]
    fn prod_pubkey_parses_to_node_raw() {
        // Node 真源：crypto.createPublicKey(PUBLIC_KEY).export('der').subarray(-32)
        assert_eq!(
            pub_key_raw().unwrap(),
            hex_to_bytes("a4b39a4f1954f7e04b0a88d7e34ba8ff528ec3a774c123c4b815e562971a1706")
        );
    }

    #[test]
    fn signature_payload_bytes_match_node_vector() {
        // Node 真源：canonicalJson({v:1, entries:[…]})，3.0 → "3"（数字语义对齐）
        let entries: Value = serde_json::from_str(
            r#"[{"id":"probe-a","version":"1.0.0","displayName":"探针A","n":3.0},{"id":"b","version":"0.1","tags":["x","y"]}]"#,
        ).unwrap();
        assert_eq!(
            signature_payload(&entries),
            r#"{"entries":[{"displayName":"探针A","id":"probe-a","n":3,"version":"1.0.0"},{"id":"b","tags":["x","y"],"version":"0.1"}],"v":1}"#
        );
    }

    #[test]
    fn ed25519_verify_node_signature() {
        // Node crypto.sign(null, payload, testPrivateKey) → base64；测试公钥仅本单测持有
        let pub_hex = "7b5264797672db3bf9a1eb74f25be2307705cd2631cd52a5fe56e615d790ff3b";
        let mut k = [0u8; 32];
        k.copy_from_slice(&hex_to_bytes(pub_hex));
        let vk = VerifyingKey::from_bytes(&k).unwrap();
        let payload = r#"{"entries":[{"displayName":"探针A","id":"probe-a","n":3,"version":"1.0.0"},{"id":"b","tags":["x","y"],"version":"0.1"}],"v":1}"#;
        let sig_b64 = "UaNS91nf3YvTsBxuc5QP4kkoXBTmSujPI6PpzsRogogoQTh+bPIgXgZmgOUONQWgAfTwv+ILQe+wHQJqYVgyCQ==";
        let sig_bytes = base64::engine::general_purpose::STANDARD.decode(sig_b64).unwrap();
        let sb: [u8; 64] = sig_bytes.try_into().unwrap();
        assert!(vk.verify(payload.as_bytes(), &Signature::from_bytes(&sb)).is_ok());
        // 篡改一个字节 → 验签必败
        let mut tampered = payload.to_string();
        tampered.replace_range(0..1, "[");
        assert!(vk.verify(tampered.as_bytes(), &Signature::from_bytes(&sb)).is_err());
    }

    #[test]
    fn verify_catalog_doc_fail_closed_ladder() {
        // 缺签名 → missing（整批拒）
        let doc: Value = serde_json::from_str(r#"{"alg":"ed25519","entries":[]}"#).unwrap();
        assert_eq!(verify_catalog_doc(&doc).unwrap_err(), "目录缺少签名（云来源目录必须签名）");
        // alg 降级 → bad（防算法降级）
        let doc2: Value = serde_json::from_str(
            r#"{"alg":"rs256","signature":"AA==","entries":[]}"#,
        ).unwrap();
        let e2 = verify_catalog_doc(&doc2).unwrap_err();
        assert!(e2.contains("签名校验失败") && e2.contains("算法不受支持"), "{}", e2);
        // entries 非数组 → bad
        let doc3: Value = serde_json::from_str(
            r#"{"alg":"ed25519","signature":"AA==","entries":42}"#,
        ).unwrap();
        assert!(verify_catalog_doc(&doc3).unwrap_err().contains("entries 不是数组"));
        // 签名合法位形但内容对不上（prod 公钥 + 假签名）→ bad
        let doc4: Value = serde_json::from_str(
            r#"{"alg":"ed25519","signature":"AAAA","entries":[]}"#,
        ).unwrap();
        assert!(verify_catalog_doc(&doc4).unwrap_err().contains("签名与目录内容不匹配"));
    }

    #[test]
    fn checksum_l5_whole_batch_reject_message() {
        // 逐条真验在签名之后的失败路径文案（L5 整批拒）：
        // 构造 entries（无签名也能到这一步 —— 单测直接拼 verify_catalog_doc 的后段逻辑口径）
        let entry = json!({"id":"bad-one","version":"1.0.0",
            "checksum":"sha256:0000000000000000000000000000000000000000000000000000000000000000"});
        assert_eq!(verify_entry_checksum(&entry), "fail");
        // 未填 → skip（不校验也不判错）
        assert_eq!(verify_entry_checksum(&json!({"id":"x"})), "skip");
    }

    #[test]
    fn grant_keys_and_labels_match_electron() {
        // Electron grantShort：id 非 'glean.' 前缀 → 取末段；sid 恒 'glean'
        assert_eq!(grant_short_of("cloud.sync_catalog"), "sync_catalog");
        assert_eq!(grant_short_of("cloud.enable_entry"), "enable_entry");
        assert_eq!(grant_short_of("glean.append_diary"), "append_diary");
        // KIND_LABEL / CATALOG_FILE（门禁跨源比对此处兜底）
        assert_eq!(kind_label("expert"), "专家");
        assert_eq!(kind_label("skill"), "技能");
        assert_eq!(kind_label("connector"), "连接器");
        assert_eq!(catalog_file_of("expert"), "experts.json");
        assert_eq!(catalog_file_of("skill"), "skills.json");
        assert_eq!(catalog_file_of("connector"), "connectors.json");
        assert_eq!(catalog_file_of("book"), "");
    }

    #[test]
    fn sig_constants_match_verify_js() {
        assert_eq!(SIG_ALG, "ed25519");
        assert_eq!(SIG_PAYLOAD_V, 1);
        // 公钥 PEM 逐字对齐 cloud/verify.js PUBLIC_KEY（门禁另做跨源 require 比对）
        assert!(PUBLIC_KEY_PEM.starts_with("-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA"));
    }

    fn hex_to_bytes(s: &str) -> Vec<u8> {
        (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
    }
}
