// =====================================================================
// scene_migrate.rs —— v3.30.0（迁移第六批·下·上）：scene 2 通道迁 Tauri
//   sceneExport → scene_export（scene:export，写，走审批闸 glean.scene_export）
//   sceneImport → scene_import（scene:import，写，走审批闸 glean.scene_import）
//
// Electron 真源 = scene/index.js（本文件逐字平移其纯逻辑区）+ ai/index.js 的
//   注册段（审批载体 glean.scene_export / glean.scene_import，sideEffect='write'）。
//
// 与 Electron 同构的关键语义（**一处都不许歪**）：
//   · 场景表唯一真源在 renderer.js（SCENE_DEFS 内置 6 + settings.userScenes 自建）；
//     主进程不持第二份场景表：导出时渲染层下发 scenes（缺省回 settings.userScenes），
//     导入的「撞内置 key」判据用 BUILTIN_SCENE_KEYS（= main.js LIB_SCENE_KEYS，
//     由 _check_v3_libscene.js 钉「与 renderer SCENE_DEFS 六键一致」+ 本文件门禁跨源钉）。
//   · 导入原子性：**先全量校验，再一次性写**。任一环节不过 → settings.userScenes
//     一个字节都不变；撞内置 key → **拒绝整份**（不静默改名不静默跳过）。
//   · 审批闸：两条通道都是写动作 → 必过 ui_gate（复用 cloud_migrate 的 session/always/
//     审批卡 120s fail-closed 全链）；拒绝 → SCENE_DENIED 信封，**零副作用**
//     （连系统对话框都不弹，否则用户点了拒绝却看见保存框）。
//   · 云端来源 fail-closed：CLOUD_SCENE_CATALOG_URL = null（服务端未上线）→
//     受信任也一律回 CLOUD_SCENE_UNAVAILABLE；未受信任 → CLOUD_UNTRUSTED（连
//     「有没有上线」都不告诉）。trust 只读（写入点仍是 cloud_migrate::commit_trust）。
//
// 输出字节序（★ 与 JS JSON.stringify(doc, null, 2) 对齐）：serde_json 默认 Map 是
//   BTreeMap（键按字典序），直接序列化会打乱 19 字段顺序 → 导出文件字段序漂移。
//   因此导出文档**手写序列化器**（scene_doc_pretty / scene_json_fields），字段序 =
//   SCENE_FIELDS（与 Electron scene/index.js 逐字一致，门禁跨源钉死）。
//   settings.userScenes 落盘仍走 save_settings（serde 默认序）——渲染层与导出链路
//   消费的都是解析后的值 + canonicalScene 会重归一，字节序无功能影响。
// =====================================================================

use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::AppHandle;
use tauri::Emitter;

use crate::cloud_migrate;
use crate::commands::{load_settings, save_settings};
use crate::tools_approval;

// --------------------------- 常量（与 scene/index.js 逐字同值） ---------------------------

const SCHEMA_VERSION: i64 = 1;
const MAX_IMPORT_SCENES: usize = 50; // 单份文件的场景条目上限
const MAX_DOC_BYTES: usize = 512 * 1024; // 单份文件读取上限
const EXPORT_FILE_DEFAULT: &str = "glean-scenes.json";
const CLOUD_SCENE_SOURCE_ID: &str = "glean_scene_catalog";
/// 云端场景目录服务端**尚未上线**：null 时 import 的 cloud 分支一律回 CLOUD_SCENE_UNAVAILABLE
const CLOUD_SCENE_CATALOG_URL: Option<&str> = None;
/// 场景 key 禁用四值（scene/index.js SCENE_KEY_FORBIDDEN：rail 标签 id）
const SCENE_KEY_FORBIDDEN: [&str; 4] = ["diary", "note", "meeting", "todo"];
/// 工具组 key 白名单（scene/index.js SCENE_TOOL_KEYS：只过滤不持第二份取值表）
const SCENE_TOOL_KEYS: [&str; 4] = ["office", "writing", "meeting", "collect"];
/// 内置场景 key（main.js LIB_SCENE_KEYS 逐字平移；门禁跨源钉死）
const BUILTIN_SCENE_KEYS: [&str; 4] = ["daily", "collect", "conference", "write"];

// ai/index.js 审批常量（120s 超时 / 拒绝文案）已由 cloud_migrate::ui_gate 内置，本文件不重复持有一份

/// 19 字段 = renderer.js SCENE_DEFS 的 18 个内容字段 + custom（顺序即导出文件序列化顺序；
/// 运行时字段序由 scene_json_fields 手写保证，本表给门禁/单测做跨源钉）
#[cfg(test)]
const SCENE_FIELDS: [&str; 19] = [
    "key", "label", "family", "railOrder", "railHidden", "defaultTab", "typeKeys",
    "cardTypes", "newDefault", "workbenchView", "templateSet", "agent", "theme", "tools",
    "officeOn", "exportFormat", "searchSort", "collapse", "custom",
];

// --------------------------- 纯逻辑区（scene/index.js V3_SCENE_IO_PURE 平移） ---------------------------

fn is_key_char_legal(s: &str) -> bool {
    // SCENE_KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/（ASCII；中文/大写/前导 - 一律不认）
    let b = s.as_bytes();
    if b.is_empty() || b.len() > 64 {
        return false;
    }
    let ok1 = b[0].is_ascii_lowercase() || b[0].is_ascii_digit();
    if !ok1 {
        return false;
    }
    b[1..].iter().all(|&c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

fn is_source_id_legal(s: &str) -> bool {
    // SOURCE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/
    let b = s.as_bytes();
    if b.is_empty() || b.len() > 64 {
        return false;
    }
    let ok1 = b[0].is_ascii_lowercase() || b[0].is_ascii_digit();
    if !ok1 {
        return false;
    }
    b[1..].iter().all(|&c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_' || c == b'-')
}

/// scene/index.js str(v, max)：字符串 → trim → 非空 → 长度（按字符）≤ max，否则 null
fn scene_str(v: &Value, max: usize) -> Option<String> {
    let s = v.as_str()?;
    let t = s.trim();
    if t.is_empty() {
        return None;
    }
    if t.chars().count() > max {
        return None;
    }
    Some(t.to_string())
}

/// scene/index.js strList(v)：字符串数组（元素**不 trim**，原样收）
fn scene_str_list(v: &Value) -> Option<Vec<String>> {
    let a = v.as_array()?;
    let mut out = Vec::with_capacity(a.len());
    for x in a {
        out.push(x.as_str()?.to_string());
    }
    Some(out)
}

/// scene/index.js toolList(v)：undefined/null 视为 []；非数组 → null（整份拒绝）；
/// 元素非字符串 → null；白名单过滤 + 去重 + 保持原顺序（未知 key 丢掉不报错）
fn scene_tool_list(v: &Value) -> Option<Vec<String>> {
    if v.is_null() {
        return Some(Vec::new());
    }
    let a = v.as_array()?;
    let mut out: Vec<String> = Vec::new();
    for x in a {
        let s = x.as_str()?; // 元素不是字符串 = 结构坏，拒绝整份
        if SCENE_TOOL_KEYS.contains(&s) && !out.iter().any(|e| e == s) {
            out.push(s.to_string());
        }
    }
    Some(out)
}

/// scene/index.js optStr(v, max)：null/undefined/'' → ''；否则 str(v,max) || null
fn scene_opt_str(v: &Value, max: usize) -> Option<String> {
    if v.is_null() {
        return Some(String::new());
    }
    if let Value::String(s) = v {
        if s.is_empty() {
            return Some(String::new());
        }
    }
    scene_str(v, max)
}

/// 规整后的自建场景（字段序 = SCENE_FIELDS，导出/导入/再导出同一形状）
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Scene {
    pub key: String,
    pub label: String,
    pub family: String,
    pub rail_order: Vec<String>,
    pub rail_hidden: Vec<String>,
    pub default_tab: String,
    pub type_keys: Vec<String>,
    pub card_types: Vec<String>,
    pub new_default: String,
    pub workbench_view: String,
    pub template_set: String,
    pub agent: String,
    pub theme: String,
    pub tools: Vec<String>,
    pub office_on: bool,
    pub export_format: String,
    pub search_sort: String,
    pub collapse: Option<f64>,
}

/// scene/index.js canonicalScene：任一处类型不对 → None（调用方按「整份拒绝」处理）。
/// ★ custom 必须严格为 true（内置条目不参与导入）。
pub(crate) fn canonical_scene(raw: &Value) -> Option<Scene> {
    let obj = raw.as_object()?;
    let g = |k: &str| obj.get(k).unwrap_or(&Value::Null);

    let key = scene_str(g("key"), 64)?;
    if !is_key_char_legal(&key) {
        return None;
    }
    let label = scene_str(g("label"), 40)?;
    let rail_order = scene_str_list(g("railOrder"))?;
    let rail_hidden = scene_str_list(g("railHidden"))?;
    let type_keys = scene_str_list(g("typeKeys"))?;
    let card_types = scene_str_list(g("cardTypes"))?;
    let tools = scene_tool_list(g("tools"))?;
    // family = str(raw.family, 32) || 'custom'（非字符串/超长/空 → 兜底 'custom'）
    let family = scene_str(g("family"), 32).unwrap_or_else(|| "custom".to_string());
    let default_tab = scene_opt_str(g("defaultTab"), 32)?;
    let new_default = scene_opt_str(g("newDefault"), 32)?;
    let template_set = scene_opt_str(g("templateSet"), 32)?;
    let agent = scene_opt_str(g("agent"), 64)?;
    let theme = scene_opt_str(g("theme"), 32)?;
    let workbench_view = scene_opt_str(g("workbenchView"), 32)?;
    let export_format = scene_opt_str(g("exportFormat"), 16)?;
    let search_sort = scene_opt_str(g("searchSort"), 32)?;
    let office_on = g("officeOn").as_bool()?; // 严格 boolean
    // collapse：null/undefined → None；number 且 0..=2 → Some（0.5 这类小数也照 JS 收）
    let collapse = match g("collapse") {
        Value::Null => None,
        v => {
            let f = v.as_f64()?;
            if !(0.0..=2.0).contains(&f) {
                return None;
            }
            Some(f)
        }
    };
    if g("custom").as_bool() != Some(true) {
        return None;
    }
    Some(Scene {
        key,
        label,
        family,
        rail_order,
        rail_hidden,
        default_tab,
        type_keys,
        card_types,
        new_default,
        workbench_view,
        template_set,
        agent,
        theme,
        tools,
        office_on,
        export_format,
        search_sort,
        collapse,
    })
}

// --------------------------- 手写序列化（对齐 JSON.stringify(doc, null, 2)） ---------------------------

fn js_quote(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".to_string())
}

/// JS JSON.stringify 数字语义：整数不带小数点（1.0 → "1"），其余 f64 Display（1.5 → "1.5"）
fn js_num(f: f64) -> String {
    if f == f.trunc() && f.abs() < 1e15 {
        format!("{}", f as i64)
    } else {
        format!("{}", f)
    }
}

/// 嵌套字符串数组（JS 缩进形态）：空 → "[]"；非空 → 换行缩进列表
fn js_str_array(items: &[String], indent: &str) -> String {
    if items.is_empty() {
        return "[]".to_string();
    }
    let mut s = String::from("[\n");
    let inner_indent = format!("{}  ", indent);
    let parts: Vec<String> = items.iter().map(|x| format!("{}{}", inner_indent, js_quote(x))).collect();
    s.push_str(&parts.join(",\n"));
    s.push('\n');
    s.push_str(indent);
    s.push(']');
    s
}

/// 单条场景 → JS 字段序 JSON 片段（每字段一行，行前带 indent 前缀）
fn scene_json_fields(sc: &Scene, indent: &str) -> String {
    let mut f: Vec<String> = Vec::new();
    f.push(format!("{}: {}", js_quote("key"), js_quote(&sc.key)));
    f.push(format!("{}: {}", js_quote("label"), js_quote(&sc.label)));
    f.push(format!("{}: {}", js_quote("family"), js_quote(&sc.family)));
    f.push(format!("{}: {}", js_quote("railOrder"), js_str_array(&sc.rail_order, indent)));
    f.push(format!("{}: {}", js_quote("railHidden"), js_str_array(&sc.rail_hidden, indent)));
    f.push(format!("{}: {}", js_quote("defaultTab"), js_quote(&sc.default_tab)));
    f.push(format!("{}: {}", js_quote("typeKeys"), js_str_array(&sc.type_keys, indent)));
    f.push(format!("{}: {}", js_quote("cardTypes"), js_str_array(&sc.card_types, indent)));
    f.push(format!("{}: {}", js_quote("newDefault"), js_quote(&sc.new_default)));
    f.push(format!("{}: {}", js_quote("workbenchView"), js_quote(&sc.workbench_view)));
    f.push(format!("{}: {}", js_quote("templateSet"), js_quote(&sc.template_set)));
    f.push(format!("{}: {}", js_quote("agent"), js_quote(&sc.agent)));
    f.push(format!("{}: {}", js_quote("theme"), js_quote(&sc.theme)));
    f.push(format!("{}: {}", js_quote("tools"), js_str_array(&sc.tools, indent)));
    f.push(format!("{}: {}", js_quote("officeOn"), if sc.office_on { "true" } else { "false" }));
    f.push(format!("{}: {}", js_quote("exportFormat"), js_quote(&sc.export_format)));
    f.push(format!("{}: {}", js_quote("searchSort"), js_quote(&sc.search_sort)));
    f.push(format!(
        "{}: {}",
        js_quote("collapse"),
        match sc.collapse {
            None => "null".to_string(),
            Some(v) => js_num(v),
        }
    ));
    f.push(format!("{}: {}", js_quote("custom"), "true"));
    f.join(&format!(",\n{}", indent))
}

/// 导出文档（schemaVersion / exportedAt / source / scenes）→ 与 JSON.stringify(doc,null,2) 同形
pub(crate) fn scene_doc_pretty(scenes: &[Scene], exported_at: &str, source: &str) -> String {
    let mut s = String::from("{\n");
    s.push_str(&format!("  {}: {},\n", js_quote("schemaVersion"), SCHEMA_VERSION));
    s.push_str(&format!("  {}: {},\n", js_quote("exportedAt"), js_quote(exported_at)));
    s.push_str(&format!("  {}: {},\n", js_quote("source"), js_quote(source)));
    if scenes.is_empty() {
        s.push_str("  \"scenes\": []\n}");
    } else {
        s.push_str("  \"scenes\": [\n");
        let parts: Vec<String> = scenes
            .iter()
            .map(|sc| format!("    {{\n      {}\n    }}", scene_json_fields(sc, "      ")))
            .collect();
        s.push_str(&parts.join(",\n"));
        s.push_str("\n  ]\n}");
    }
    s
}

/// Scene → Value（用于 settings.userScenes / 响应载荷；经手写序再解析保语义）
pub(crate) fn scene_to_value(sc: &Scene) -> Value {
    serde_json::from_str(&format!("{{\n{}\n}}", scene_json_fields(sc, "")))
        .unwrap_or(Value::Null)
}

// --------------------------- validate / merge / cloud trust ---------------------------

type SceneErr = (String, String); // (code, message)

/// scene/index.js validateSceneDoc：**整份**语义（任一条不过 → 整份拒绝 + 具体 code/message）
pub(crate) fn validate_scene_doc(text: &str, builtin_keys: &[&str]) -> Result<Vec<Scene>, SceneErr> {
    let bad = |code: &str, message: String| Err((code.to_string(), message));
    if text.trim().is_empty() {
        return bad("SCENE_BAD_JSON", "文件是空的".to_string());
    }
    if text.len() > MAX_DOC_BYTES {
        return bad("SCENE_DOC_TOO_BIG", format!("文件超过 {}KB，拒绝解析", MAX_DOC_BYTES / 1024));
    }
    let doc: Value = match serde_json::from_str(text) {
        Ok(d) => d,
        Err(_) => return bad("SCENE_BAD_JSON", "文件不是合法 JSON".to_string()),
    };
    if !doc.is_object() {
        return bad("SCENE_BAD_DOC", "文件顶层必须是一个 JSON 对象".to_string());
    }
    if doc.get("schemaVersion").and_then(|v| v.as_i64()) != Some(SCHEMA_VERSION) {
        return bad(
            "SCENE_BAD_SCHEMA",
            format!("缺少或无法识别的 schemaVersion（本版只认 {}）", SCHEMA_VERSION),
        );
    }
    let scenes_raw = match doc.get("scenes") {
        Some(Value::Array(a)) => a.clone(),
        _ => return bad("SCENE_BAD_SCENES", "scenes 必须是数组".to_string()),
    };
    if scenes_raw.len() > MAX_IMPORT_SCENES {
        return bad("SCENE_TOO_MANY", format!("场景条目超过上限 {} 条", MAX_IMPORT_SCENES));
    }
    let mut seen: Vec<String> = Vec::new();
    let mut out: Vec<Scene> = Vec::new();
    for (i, raw) in scenes_raw.iter().enumerate() {
        // 撞内置 key：拒绝整份（不静默改名、不静默跳过）
        let raw_key = match raw.get("key") {
            Some(v) if !v.is_null() => match v {
                Value::String(s) => s.clone(),
                Value::Number(n) => n.to_string(),
                Value::Bool(b) => b.to_string(),
                _ => String::new(),
            },
            _ => String::new(),
        };
        if builtin_keys.contains(&raw_key.as_str()) {
            return bad(
                "SCENE_KEY_BUILTIN",
                format!("第 {} 条 key「{}」与内置场景撞名，整份拒绝", i + 1, raw_key),
            );
        }
        if SCENE_KEY_FORBIDDEN.contains(&raw_key.as_str()) {
            return bad(
                "SCENE_KEY_FORBIDDEN",
                format!("第 {} 条 key「{}」是保留字（rail 标签 id），整份拒绝", i + 1, raw_key),
            );
        }
        let c = match canonical_scene(raw) {
            Some(c) => c,
            None => {
                return bad(
                    "SCENE_BAD_FIELD",
                    format!("第 {} 条场景的字段类型不合法（或缺少 custom:true）", i + 1),
                )
            }
        };
        if seen.iter().any(|k| k == &c.key) {
            return bad("SCENE_DUP_KEY", format!("文件里 key「{}」重复出现", c.key));
        }
        seen.push(c.key.clone());
        out.push(c);
    }
    Ok(out)
}

/// scene/index.js mergeUserScenes：同 key 原位覆盖（导入即更新）、新 key 追加；
/// 既有脏条目在这里被丢掉（不阻断导入）；导入后超上限 → 拒绝
pub(crate) fn merge_user_scenes(existing: &Value, incoming: &[Scene]) -> Result<Vec<Scene>, SceneErr> {
    let mut out: Vec<Scene> = Vec::new();
    if let Value::Array(a) = existing {
        for s in a {
            if let Some(c) = canonical_scene(s) {
                out.push(c);
            }
        }
    }
    for inc in incoming {
        match out.iter().position(|x| x.key == inc.key) {
            Some(i) => out[i] = inc.clone(),
            None => out.push(inc.clone()),
        }
    }
    if out.len() > MAX_IMPORT_SCENES {
        return Err((
            "SCENE_TOO_MANY".to_string(),
            format!("导入后自建场景超过上限 {} 条", MAX_IMPORT_SCENES),
        ));
    }
    Ok(out)
}

/// scene/index.js sanitizeSourceId：trim → SOURCE_ID_RE，不合法 → ''
fn sanitize_source_id(v: &Value) -> String {
    let s = v.as_str().unwrap_or("").trim();
    if is_source_id_legal(s) {
        s.to_string()
    } else {
        String::new()
    }
}

/// scene/index.js cloudSceneTrusted：**只读** settings.cloudTrust，fail-closed。
/// 用 cloud_migrate::trust_normalize 白名单重建（脏数据出不去，本模块绝不写回）；
/// 三个 kind 任意一个里 `[sourceId] = {on:true}` 即视为受信任；形状不认识 → false
pub(crate) fn cloud_scene_trusted(cloud_trust: &Value, source_id: &str) -> bool {
    let id = if sanitize_source_id(&json!(source_id)).is_empty() {
        CLOUD_SCENE_SOURCE_ID
    } else if is_source_id_legal(source_id) {
        source_id
    } else {
        CLOUD_SCENE_SOURCE_ID
    };
    if !is_source_id_legal(id) {
        return false;
    }
    let t = cloud_migrate::trust_normalize(cloud_trust);
    for kind in ["expert", "skill", "connector"] {
        if let Some(e) = t.get(kind).and_then(|k| k.get(id)) {
            if e.get("on").and_then(|v| v.as_bool()) == Some(true) {
                return true;
            }
        }
    }
    false
}

// --------------------------- 时间 / 信封小工具 ---------------------------

fn iso_now() -> String {
    let d = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    chrono::DateTime::from_timestamp(d.as_secs() as i64, d.subsec_nanos())
        .map(|t| t.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
        .unwrap_or_default()
}

fn fail(code: &str, message: &str) -> Value {
    json!({ "ok": false, "code": code, "message": message, "data": Value::Null })
}

fn ok_env(data: Value) -> Value {
    json!({ "ok": true, "code": "", "message": "", "data": data })
}

// --------------------------- 系统对话框（桌面专用；移动端一律「已取消」） ---------------------------

#[cfg(desktop)]
fn scene_save_file_blocking(app: &AppHandle, title: &str, default_name: &str) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    app.dialog()
        .file()
        .set_title(title)
        .set_file_name(default_name)
        .add_filter("JSON", &["json"])
        .blocking_save_file()
        .map(|p| p.to_string())
}
#[cfg(mobile)]
fn scene_save_file_blocking(_app: &AppHandle, _title: &str, _default_name: &str) -> Option<String> {
    None
}

#[cfg(desktop)]
fn scene_pick_file_blocking(app: &AppHandle, title: &str) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    app.dialog()
        .file()
        .set_title(title)
        .add_filter("JSON", &["json"])
        .blocking_pick_file()
        .map(|p| p.to_string())
}
#[cfg(mobile)]
fn scene_pick_file_blocking(_app: &AppHandle, _title: &str) -> Option<String> {
    None
}

/// 对话框必须离开 async 运行时线程语义上的主线程约束 → spawn_blocking 包裹
async fn dialog_save(app: &AppHandle, title: &str, default_name: &str) -> Option<String> {
    let app = app.clone();
    let t = title.to_string();
    let n = default_name.to_string();
    tauri::async_runtime::spawn_blocking(move || scene_save_file_blocking(&app, &t, &n))
        .await
        .unwrap_or(None)
}

async fn dialog_pick(app: &AppHandle, title: &str) -> Option<String> {
    let app = app.clone();
    let t = title.to_string();
    tauri::async_runtime::spawn_blocking(move || scene_pick_file_blocking(&app, &t))
        .await
        .unwrap_or(None)
}

// --------------------------- 落盘动作（只在审批通过后被调用） ---------------------------

fn user_scenes_of(app: &AppHandle) -> Value {
    load_settings(app).get("userScenes").cloned().unwrap_or(json!([]))
}

/// scene/index.js exportNow：校验每一条 → 组装文档 → 保存框 → 写文件
/// ★ 纯 IO 部分拆出（file 为 None 时走对话框；单测直接传路径，不起 GUI）
pub(crate) async fn export_now(app: &AppHandle, args: &Value, forced_path: Option<&str>) -> Value {
    let a = if args.is_object() { args } else { &Value::Null };
    let raw = match a.get("scenes") {
        Some(Value::Array(_)) => a.get("scenes").cloned().unwrap(),
        _ => user_scenes_of(app),
    };
    let mut scenes: Vec<Scene> = Vec::new();
    if let Value::Array(list) = &raw {
        for (i, s) in list.iter().enumerate() {
            match canonical_scene(s) {
                Some(c) => scenes.push(c),
                None => return fail("SCENE_BAD_FIELD", &format!("导出中止：第 {} 条场景字段类型不合法", i + 1)),
            }
        }
    }
    // 云端来源的配置导出给本地文件时，source 字段如实标注来源（T-32）
    let source = if a.get("source").and_then(|v| v.as_str()) == Some("cloud") { "cloud" } else { "file" };
    let exported_at = a
        .get("exportedAt")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(iso_now);

    let default_name = scene_str(a.get("defaultPath").unwrap_or(&Value::Null), 260)
        .map(|p| PathBuf::from(&p))
        .and_then(|p| p.file_name().map(|f| f.to_string_lossy().to_string()))
        .unwrap_or_else(|| EXPORT_FILE_DEFAULT.to_string());

    let file: Option<String> = match forced_path {
        Some(p) => Some(p.to_string()),
        None => dialog_save(app, "导出场景配置", &default_name).await,
    };
    let file = match file {
        Some(f) if !f.is_empty() => f,
        _ => return fail("SCENE_CANCELED", "已取消导出"),
    };
    let doc_text = scene_doc_pretty(&scenes, &exported_at, source);
    if let Err(e) = std::fs::write(&file, doc_text.as_bytes()) {
        return fail("SCENE_WRITE_FAILED", &format!("写文件失败：{}", e));
    }
    let doc: Value = serde_json::from_str(&doc_text).unwrap_or(Value::Null);
    ok_env(json!({
        "file": file,
        "count": scenes.len(),
        "schemaVersion": SCHEMA_VERSION,
        "doc": doc,
    }))
}

/// scene/index.js importFromCloud：先信任判定（fail-closed），再谈可用性 ——
/// 未信任连「有没有上线」都不告诉
fn import_from_cloud(app: &AppHandle, args: &Value) -> Value {
    let a = if args.is_object() { args } else { &Value::Null };
    let s = load_settings(app);
    let source_id = {
        let sid = sanitize_source_id(a.get("sourceId").unwrap_or(&Value::Null));
        if sid.is_empty() {
            CLOUD_SCENE_SOURCE_ID.to_string()
        } else {
            sid
        }
    };
    // ★ 只读：绝不写 settings.cloudTrust（写入点仍是 cloud_migrate::commit_trust）
    let trusted = cloud_scene_trusted(s.get("cloudTrust").unwrap_or(&Value::Null), &source_id);
    if !trusted {
        return fail(
            "CLOUD_UNTRUSTED",
            &format!("来源未受信任（settings.cloudTrust 里没有「{}」），已拒绝下发云端场景", source_id),
        );
    }
    match CLOUD_SCENE_CATALOG_URL {
        None => fail("CLOUD_SCENE_UNAVAILABLE", "云端场景目录尚未上线（本版只支持本地文件导入/导出）"),
        Some(url) => {
            // 上线时才可达：拉取 → 校验 → 合并（路径与守卫已就位，本版不可达）
            let _ = url;
            fail("CLOUD_SCENE_UNAVAILABLE", "云端场景目录尚未上线（本版只支持本地文件导入/导出）")
        }
    }
}

/// scene/index.js importNow 的文件侧（对话框已选文件之后）：读 → 全量校验 → 一次性写
/// ★ 先全量校验（validate 之后**才**可能有写入）；坏文件一个字节都不改
pub(crate) fn import_from_text(app: &AppHandle, file: &str, text: &str) -> Value {
    let v = match validate_scene_doc(text, &BUILTIN_SCENE_KEYS) {
        Ok(list) => list,
        Err((code, message)) => return fail(&code, &message),
    };
    let mut s = load_settings(app);
    if !s.is_object() {
        return fail("SCENE_NO_SETTINGS", "settings 不可用（模块未注入），拒绝写入");
    }
    let existing = s.get("userScenes").cloned().unwrap_or(json!([]));
    let merged = match merge_user_scenes(&existing, &v) {
        Ok(m) => m,
        Err((code, message)) => return fail(&code, &message),
    };
    let before = existing.as_array().map(|a| a.len()).unwrap_or(0);
    let merged_val: Vec<Value> = merged.iter().map(scene_to_value).collect();
    // ★ 一次性赋值：全量校验通过后才写（不存在「导了一半」）
    s["userScenes"] = Value::Array(merged_val);
    save_settings(app, &s);
    let data = json!({
        "file": file,
        "added": v.len(),
        "total": merged.len(),
        "userScenes": s["userScenes"],
        "imported": v.iter().map(scene_to_value).collect::<Vec<Value>>(),
    });
    let _ = before;
    ok_env(data)
}

async fn import_now(app: &AppHandle, _args: &Value) -> Value {
    let file = match dialog_pick(app, "导入场景配置").await {
        Some(f) if !f.is_empty() => f,
        _ => return fail("SCENE_CANCELED", "已取消导入"),
    };
    let text = match std::fs::read_to_string(&file) {
        Ok(t) => t,
        Err(e) => return fail("SCENE_READ_FAILED", &format!("读文件失败：{}", e)),
    };
    import_from_text(app, &file, &text)
}

// --------------------------- 两通道（桥 REAL：sceneExport / sceneImport） ---------------------------

static MANUAL_SEQ: AtomicU64 = AtomicU64::new(0);

fn manual_rid() -> String {
    let n = MANUAL_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    format!("manual-{}-{}", ms, n)
}

/// 审批段（与 Electron runToolViaGate / cloud_sync 同构）：
///   call → await（闸门）→ 放行 Ok(()) / 拒绝 Err(reason)（已补发 denied 事件）。
/// ★ rid 由命令层生成并贯穿 call/await/result 三相（卡关联同 reqId，与 Electron 同口径）。
/// ★ 拒绝 / 超时 → **零副作用**（连对话框都不弹，否则用户点了拒绝却看见保存框）
async fn scene_gate(
    app: &AppHandle,
    rid: &str,
    tool_id: &str,
    wire: &str,
    args: &Value,
    side_effect: &str,
) -> Result<(), String> {
    let (red, did_redact) = crate::tools_loop::redact_args(args);
    let mut call_ev = json!({
        "reqId": rid, "phase": "call", "id": rid, "name": wire, "args": red, "turn": 0,
    });
    if did_redact {
        call_ev["argsRedacted"] = json!(true);
    }
    let _ = app.emit("ai:tool", call_ev);
    tools_approval::remember_detail(rid, args);

    if let Err(reason) = cloud_migrate::ui_gate(app, tool_id, wire, args, rid, side_effect).await {
        let _ = app.emit("ai:tool", json!({
            "reqId": rid, "phase": "denied", "id": rid, "reason": reason, "turn": 0,
        }));
        return Err(reason);
    }
    Ok(())
}

/// 终态 result 事件（与 Electron runToolViaGate else 分支逐字段对齐：summary 失败时 null）
fn emit_result(app: &AppHandle, rid: &str, result: &Value, summary: Option<String>) {
    let ok = result.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
    let _ = app.emit(
        "ai:tool",
        json!({
            "reqId": rid, "phase": "result", "id": rid, "ok": ok,
            "summary": if ok { summary.map(|s| json!(s)).unwrap_or(Value::Null) } else { Value::Null },
            "error": if ok { Value::Null } else { json!(result.get("message").cloned().unwrap_or_else(|| json!("未知错误"))) },
            "turn": 0,
        }),
    );
}

/// scene:export —— 写动作，必过审批闸（glean.scene_export）
#[tauri::command]
pub async fn scene_export(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(json!({}));
    let a = if a.is_object() { a } else { json!({}) };
    let rid = manual_rid();
    if let Err(reason) = scene_gate(&app, &rid, "glean.scene_export", "glean__scene_export", &a, "write").await {
        return fail("SCENE_DENIED", &format!("{}", reason));
    }
    let r = export_now(&app, &a, None).await;
    let ok = r.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
    let summary = if ok {
        let n = r.pointer("/data/count").and_then(|v| v.as_u64()).unwrap_or(0);
        Some(format!("已导出 {} 条场景配置", n))
    } else {
        None
    };
    emit_result(&app, &rid, &r, summary);
    r
}

/// scene:import —— 写动作，必过审批闸（glean.scene_import）；source=cloud 走信任判定
#[tauri::command]
pub async fn scene_import(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(json!({}));
    let a = if a.is_object() { a } else { json!({}) };
    let rid = manual_rid();
    if let Err(reason) = scene_gate(&app, &rid, "glean.scene_import", "glean__scene_import", &a, "write").await {
        return fail("SCENE_DENIED", &format!("{}", reason));
    }
    let is_cloud = a.get("source").and_then(|v| v.as_str()) == Some("cloud");
    let r = if is_cloud {
        import_from_cloud(&app, &a)
    } else {
        import_now(&app, &a).await
    };
    let ok = r.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
    let summary = if ok {
        let n = r.pointer("/data/added").and_then(|v| v.as_u64()).unwrap_or(0);
        Some(format!("已导入 {} 条场景配置", n))
    } else {
        None
    };
    emit_result(&app, &rid, &r, summary);
    r
}

// --------------------------- 单测（纯逻辑真跑；对话框链路由真机探针覆盖） ---------------------------

#[cfg(test)]
mod v3300_tests {
    use super::*;

    fn base_scene() -> Value {
        json!({
            "key": "novel-a", "label": "小说 A", "family": "custom",
            "railOrder": ["diary"], "railHidden": [], "defaultTab": "excerpts",
            "typeKeys": [], "cardTypes": [], "newDefault": "", "workbenchView": "",
            "templateSet": "", "agent": "", "theme": "", "tools": ["office", "writing"],
            "officeOn": false, "exportFormat": "", "searchSort": "", "collapse": 1,
            "custom": true
        })
    }

    #[test]
    fn canonical_full_and_defaults() {
        let c = canonical_scene(&base_scene()).unwrap();
        assert_eq!(c.key, "novel-a");
        assert_eq!(c.family, "custom");
        assert_eq!(c.collapse, Some(1.0));
        assert_eq!(c.tools, vec!["office", "writing"]);
        // family 非字符串 → 兜底 custom
        let mut m = base_scene();
        m["family"] = json!(3);
        assert_eq!(canonical_scene(&m).unwrap().family, "custom");
        // collapse 缺省 → None（null 同）
        let mut m = base_scene();
        m.as_object_mut().unwrap().remove("collapse");
        assert_eq!(canonical_scene(&m).unwrap().collapse, None);
    }

    #[test]
    fn canonical_rejects() {
        // custom 缺失 / false → 拒
        let mut m = base_scene();
        m.as_object_mut().unwrap().remove("custom");
        assert!(canonical_scene(&m).is_none());
        let mut m = base_scene();
        m["custom"] = json!(false);
        assert!(canonical_scene(&m).is_none());
        // key 形状：大写 / 前导 - / 超长
        for k in ["Novel", "-abc", "a".repeat(65).as_str()] {
            let mut m = base_scene();
            m["key"] = json!(k);
            assert!(canonical_scene(&m).is_none(), "key={}", k);
        }
        // label 超长 / officeOn 非布尔 / tools 非数组 / railOrder 元素非字符串
        let mut m = base_scene();
        m["label"] = json!("x".repeat(41));
        assert!(canonical_scene(&m).is_none());
        let mut m = base_scene();
        m["officeOn"] = json!(1);
        assert!(canonical_scene(&m).is_none());
        let mut m = base_scene();
        m["tools"] = json!("office");
        assert!(canonical_scene(&m).is_none());
        let mut m = base_scene();
        m["railOrder"] = json!([3]);
        assert!(canonical_scene(&m).is_none());
        // collapse 越界
        let mut m = base_scene();
        m["collapse"] = json!(3);
        assert!(canonical_scene(&m).is_none());
    }

    #[test]
    fn tool_list_whitelist_filter_dedupe() {
        assert_eq!(scene_tool_list(&Value::Null).unwrap(), Vec::<String>::new());
        assert_eq!(
            scene_tool_list(&json!(["office", "evil", "office", "writing"])).unwrap(),
            vec!["office", "writing"]
        );
        assert!(scene_tool_list(&json!(["office", 3])).is_none());
    }

    #[test]
    fn doc_field_order_matches_electron() {
        let sc = canonical_scene(&base_scene()).unwrap();
        let doc = scene_doc_pretty(&[sc.clone()], "2026-11-14T00:00:00.000Z", "file");
        // 19 字段按 SCENE_FIELDS 顺序出现
        let mut pos = 0usize;
        for f in SCENE_FIELDS.iter() {
            let q = format!("\"{}\"", f);
            let p = match doc[pos..].find(&q) {
                Some(rel) => pos + rel,
                None => panic!("field {} missing", f),
            };
            pos = p;
        }
        // 顶层序：schemaVersion < exportedAt < source < scenes
        let p1 = doc.find("\"schemaVersion\"").unwrap();
        let p2 = doc.find("\"exportedAt\"").unwrap();
        let p3 = doc.find("\"source\"").unwrap();
        let p4 = doc.find("\"scenes\"").unwrap();
        assert!(p1 < p2 && p2 < p3 && p3 < p4);
        // 整数 collapse 不带小数点
        assert!(doc.contains("\"collapse\": 1,"));
        // 解析回读语义一致
        let back: Value = serde_json::from_str(&doc).unwrap();
        assert_eq!(back["scenes"][0]["key"], "novel-a");
        assert_eq!(back["scenes"][0]["collapse"], 1);
    }

    #[test]
    fn validate_whole_doc_rejections() {
        let bk = BUILTIN_SCENE_KEYS.to_vec();
        assert_eq!(validate_scene_doc("", &bk).unwrap_err().0, "SCENE_BAD_JSON");
        assert_eq!(validate_scene_doc("not json", &bk).unwrap_err().0, "SCENE_BAD_JSON");
        assert_eq!(validate_scene_doc("[1]", &bk).unwrap_err().0, "SCENE_BAD_DOC");
        assert_eq!(
            validate_scene_doc("{\"schemaVersion\":2,\"scenes\":[]}", &bk).unwrap_err().0,
            "SCENE_BAD_SCHEMA"
        );
        assert_eq!(
            validate_scene_doc("{\"schemaVersion\":1}", &bk).unwrap_err().0,
            "SCENE_BAD_SCENES"
        );
        // 撞内置 key → 整份拒绝
        let mut m = base_scene();
        m["key"] = json!("daily");
        let doc = json!({ "schemaVersion": 1, "scenes": [m] }).to_string();
        let e = validate_scene_doc(&doc, &bk).unwrap_err();
        assert_eq!(e.0, "SCENE_KEY_BUILTIN");
        assert!(e.1.contains("daily"));
        // 保留字
        let mut m = base_scene();
        m["key"] = json!("todo");
        let doc = json!({ "schemaVersion": 1, "scenes": [m] }).to_string();
        assert_eq!(validate_scene_doc(&doc, &bk).unwrap_err().0, "SCENE_KEY_FORBIDDEN");
        // 重复 key
        let doc = json!({ "schemaVersion": 1, "scenes": [base_scene(), base_scene()] }).to_string();
        assert_eq!(validate_scene_doc(&doc, &bk).unwrap_err().0, "SCENE_DUP_KEY");
        // 坏字段
        let mut m = base_scene();
        m["custom"] = json!(1);
        let doc = json!({ "schemaVersion": 1, "scenes": [m] }).to_string();
        assert_eq!(validate_scene_doc(&doc, &bk).unwrap_err().0, "SCENE_BAD_FIELD");
        // 超上限
        let mut items = Vec::new();
        for i in 0..51 {
            let mut m = base_scene();
            m["key"] = json!(format!("k-{:03}", i));
            items.push(m);
        }
        let doc = json!({ "schemaVersion": 1, "scenes": items }).to_string();
        assert_eq!(validate_scene_doc(&doc, &bk).unwrap_err().0, "SCENE_TOO_MANY");
        // 合法通过
        let doc = json!({ "schemaVersion": 1, "scenes": [base_scene()] }).to_string();
        assert_eq!(validate_scene_doc(&doc, &bk).unwrap().len(), 1);
    }

    #[test]
    fn merge_overwrite_append_and_limit() {
        let existing = json!([base_scene()]);
        let mut inc = base_scene();
        inc["label"] = json!("改过的");
        let mut inc2 = base_scene();
        inc2["key"] = json!("novel-b");
        let merged = merge_user_scenes(&existing, &[canonical_scene(&inc).unwrap(), canonical_scene(&inc2).unwrap()]).unwrap();
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].label, "改过的");
        assert_eq!(merged[1].key, "novel-b");
        // 既有脏条目被丢掉
        let dirty = json!([base_scene(), { "bad": 1 }]);
        let merged = merge_user_scenes(&dirty, &[]).unwrap();
        assert_eq!(merged.len(), 1);
        // 超上限
        let mut cur: Vec<Value> = Vec::new();
        for i in 0..50 {
            let mut m = base_scene();
            m["key"] = json!(format!("k-{:03}", i));
            cur.push(m);
        }
        let mut inc = base_scene();
        inc["key"] = json!("novel-z");
        let r = merge_user_scenes(&json!(cur), &[canonical_scene(&inc).unwrap()]);
        assert_eq!(r.unwrap_err().0, "SCENE_TOO_MANY");
    }

    #[test]
    fn cloud_trust_fail_closed() {
        assert!(!cloud_scene_trusted(&json!({}), "glean_scene_catalog"));
        assert!(!cloud_scene_trusted(&Value::Null, "glean_scene_catalog"));
        // 任意 kind on:true → 受信任
        let t = json!({ "expert": { "glean_scene_catalog": { "on": true, "at": 1, "version": "1" } } });
        assert!(cloud_scene_trusted(&t, "glean_scene_catalog"));
        // 脏形状（'true' 字符串）不认
        let t = json!({ "expert": { "glean_scene_catalog": { "on": "true" } } });
        assert!(!cloud_scene_trusted(&t, "glean_scene_catalog"));
        // 显式 sourceId 合法且受信任
        let t = json!({ "skill": { "my-catalog_1": { "on": true } } });
        assert!(cloud_scene_trusted(&t, "my-catalog_1"));
    }

    #[test]
    fn export_import_round_trip_semantics() {
        // 导出 → 写临时文件 → 读回校验 → 合并 → 语义逐字段相等（时间字段除外）
        let sc = canonical_scene(&base_scene()).unwrap();
        let doc = scene_doc_pretty(&[sc.clone()], "2026-11-14T00:00:00.000Z", "file");
        let dir = std::env::temp_dir().join(format!("glean-scene-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("scenes.json");
        std::fs::write(&p, doc.as_bytes()).unwrap();
        let text = std::fs::read_to_string(&p).unwrap();
        let back = validate_scene_doc(&text, &BUILTIN_SCENE_KEYS).unwrap();
        assert_eq!(back.len(), 1);
        assert_eq!(back[0], sc);
        // merge 后 Value 化 → 再 canonical → 相等（round-trip 稳定）
        let merged = merge_user_scenes(&json!([]), &back).unwrap();
        let v = scene_to_value(&merged[0]);
        assert_eq!(canonical_scene(&v).unwrap(), sc);
        let _ = std::fs::remove_file(&p);
        let _ = std::fs::remove_dir(&dir);
    }

    #[test]
    fn key_and_source_id_regex() {
        assert!(is_key_char_legal("a"));
        assert!(is_key_char_legal("novel-a"));
        assert!(is_key_char_legal("0-9z"));
        assert!(!is_key_char_legal(""));
        assert!(!is_key_char_legal("-a"));
        assert!(!is_key_char_legal("A"));
        assert!(!is_key_char_legal("a_b"));
        assert!(!is_key_char_legal(&"a".repeat(65)));
        assert!(is_source_id_legal("glean_scene_catalog"));
        assert!(is_source_id_legal("my-catalog_1"));
        assert!(!is_source_id_legal("My-Catalog"));
        assert!(!is_source_id_legal("a/b"));
    }
}
