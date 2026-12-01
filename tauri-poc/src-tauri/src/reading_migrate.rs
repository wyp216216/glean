// =====================================================================
// reading_migrate.rs —— v3.37.0：跨设备续读两通道（reading:load / reading:save）
//
// Electron 侧实现：reading/index.js（阅读位置落库内 <libPath>/.glean-reading/positions.json，
//   `.glean-` 前缀目录 = 双端树枚举按点前缀排除；随既有 git 同步自然跨设备，零新同步逻辑）。
// 本文件语义逐字对齐该模块（v3.31.0 迁移主线收官后新功能不允许再留 PENDING，
//   故两通道随功能同落地）。
//
// 硬性守卫（与 Electron 同款，_check_v3370_reading.js 桥面断言 + cargo test 单测）：
//   · rel 非空且必须落在库内（safe_join 越界 1006 拒绝）；libraryId 找不到 1002。
//   · kind 只认 "edit"（键加 edit: 前缀），其余一律按阅读键处理（宽容不报错）。
//   · pct 夹取 [0,1] 保留 4 位小数；非有限 → 0。
//   · 单文件库（single == true）读写均 ok:true 空态返回（绝不往用户文件夹写 .glean-reading）。
//   · 坏 JSON / 无文件 → 空态 ok:true；LRU 上限 500 条（按 ts 新者留，ts 相同按键名稳定排序）。
//   · 零联网：纯本地 JSON 读写。
// =====================================================================

use serde_json::{json, Map, Value};
use std::fs;
use tauri::AppHandle;

use crate::commands::{active_lib, load_settings, safe_join};

// v3.38.0（M5.59）：RD_MAX_ENTRIES / rd_file_of / rd_read_positions 开放 pub(crate) ——
//   tools_loop.rs 的 MCP reading_progress_get/set 复用同一份库内位置真源（绝不重写第二份）
pub(crate) const RD_MAX_ENTRIES: usize = 500;

fn ok(data: Value) -> Value {
    json!({ "ok": true, "code": 0, "message": "成功", "data": data })
}
fn fail(code: i32, msg: &str) -> Value {
    json!({ "ok": false, "code": code, "message": msg, "data": Value::Null })
}

const E_PARAM: i32 = 1001;
const E_NO_LIB: i32 = 1002;
const E_IO: i32 = 1003;
const E_PATH_ESCAPE: i32 = 1006;

/* V3370_READING_PURE_BEGIN */

/// pct 夹取：非有限 → 0；夹取 [0,1] 后保留 4 位小数（与渲染层 ratio 同量纲）
pub fn rd_clamp_pct(p: f64) -> f64 {
    if !p.is_finite() {
        return 0.0;
    }
    let c = p.max(0.0).min(1.0);
    (c * 10000.0).round() / 10000.0
}

/// kind → 键前缀：只认 "edit"（宽容：其余一律按阅读键处理）
pub fn rd_key_prefix(kind: &str) -> &'static str {
    if kind == "edit" { "edit:" } else { "" }
}

/// 合并一条位置：返回新 map（不改入参），条目 { pct, ts }
pub fn rd_merge(positions: &Map<String, Value>, key: &str, pct: f64, ts: i64) -> Map<String, Value> {
    let mut next = positions.clone();
    next.insert(
        key.to_string(),
        json!({ "pct": rd_clamp_pct(pct), "ts": ts }),
    );
    next
}

/// LRU 收口：按 ts 降序留前 cap 条（ts 相同按键名稳定排序，保证双端一致）
pub fn rd_prune(positions: &Map<String, Value>, cap: usize) -> Map<String, Value> {
    if positions.len() <= cap {
        return positions.clone();
    }
    let mut ranked: Vec<&String> = positions.keys().collect();
    ranked.sort_by(|a, b| {
        let ta = positions[*a].get("ts").and_then(|v| v.as_i64()).unwrap_or(0);
        let tb = positions[*b].get("ts").and_then(|v| v.as_i64()).unwrap_or(0);
        tb.cmp(&ta).then_with(|| a.cmp(b))
    });
    let mut kept = Map::new();
    for k in ranked.into_iter().take(cap) {
        kept.insert(k.clone(), positions[k].clone());
    }
    kept
}
/* V3370_READING_PURE_END */

/// 位置文件：<libPath>/.glean-reading/positions.json（`.glean-` 前缀 = 树枚举排除 + 随库走）
pub(crate) fn rd_file_of(lib_path: &str) -> std::path::PathBuf {
    std::path::Path::new(lib_path).join(".glean-reading").join("positions.json")
}

/// 读回位置表：坏 JSON / 无文件 → 空对象（绝不因坏文件让续读断裂）
pub(crate) fn rd_read_positions(lib_path: &str) -> Map<String, Value> {
    match fs::read_to_string(rd_file_of(lib_path)) {
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(v) => v
                .get("positions")
                .and_then(|p| p.as_object())
                .cloned()
                .unwrap_or_default(),
            Err(_) => Map::new(),
        },
        Err(_) => Map::new(),
    }
}

/// 单文件库判定（与 Electron 列库下发字段同源：single === true）
fn rd_is_single_lib(lib: &Value) -> bool {
    lib.get("single").and_then(|v| v.as_bool()).unwrap_or(false)
}

/// 库解析：显式 libraryId 优先，缺省回落「当前激活库」（与 sessions_migrate 同序）
/// v3.39.0（M5.60）：开放 pub(crate) —— marks_migrate.rs 复用同一库解析口径。
pub(crate) fn resolve_lib(app: &AppHandle, library_id: &str) -> Option<Value> {
    if library_id.is_empty() {
        return active_lib(app);
    }
    load_settings(app)
        .get("libraries")
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter()
                .find(|l| l.get("id").and_then(|v| v.as_str()) == Some(library_id))
                .cloned()
        })
}

/// reading:load —— 读回该库全部阅读位置（坏文件/无文件/单文件库 = 空态 ok:true）
#[tauri::command]
pub fn reading_load(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let library_id = a.get("libraryId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let lib = match resolve_lib(&app, &library_id) {
        Some(l) => l,
        None => return ok(json!({ "positions": {} })), // 无库 = 空态（启动早期不报错）
    };
    if rd_is_single_lib(&lib) {
        return ok(json!({ "positions": {} }));
    }
    let lib_path = lib.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let positions = rd_read_positions(&lib_path);
    ok(json!({ "positions": positions }))
}

/// reading:save —— 合并写一条位置（越界 1006 / 单文件库 no-op ok）
#[tauri::command]
pub fn reading_save(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let library_id = a.get("libraryId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let rel = a.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let lib = match resolve_lib(&app, &library_id) {
        Some(l) => l,
        None => return fail(E_NO_LIB, "库不存在"),
    };
    if rel.is_empty() {
        return fail(E_PARAM, "rel 不能为空");
    }
    if rd_is_single_lib(&lib) {
        let pct = a.get("pct").and_then(|v| v.as_f64()).unwrap_or(0.0);
        return ok(json!({ "pct": rd_clamp_pct(pct) }));
    }
    let lib_path = lib.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if safe_join(&lib_path, &rel).is_err() {
        return fail(E_PATH_ESCAPE, "路径越界，已拒绝");
    }
    let pct = a.get("pct").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let kind = a.get("kind").and_then(|v| v.as_str()).unwrap_or("");
    let key = format!("{}{}", rd_key_prefix(kind), rel);
    let now_ms = chrono::Utc::now().timestamp_millis();
    let file = rd_file_of(&lib_path);
    if let Some(dir) = file.parent() {
        if let Err(e) = fs::create_dir_all(dir) {
            eprintln!("[glean-renderer error] reading:save 建目录失败 {}", e);
            return fail(E_IO, "本地写入失败");
        }
    }
    let current = rd_read_positions(&lib_path);
    let next = rd_prune(&rd_merge(&current, &key, pct, now_ms), RD_MAX_ENTRIES);
    if let Err(e) = fs::write(&file, serde_json::to_string(&json!({ "positions": next })).unwrap_or_default()) {
        eprintln!("[glean-renderer error] reading:save 落盘失败 {}", e);
        return fail(E_IO, "本地写入失败");
    }
    ok(json!({ "pct": rd_clamp_pct(pct) }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_clamp_pct() {
        assert_eq!(rd_clamp_pct(0.61803), 0.618);
        assert_eq!(rd_clamp_pct(1.5), 1.0);
        assert_eq!(rd_clamp_pct(-0.2), 0.0);
        assert_eq!(rd_clamp_pct(f64::NAN), 0.0);
        assert_eq!(rd_clamp_pct(f64::INFINITY), 0.0); // 与 JS isFinite 口径逐字一致（非有限一律 0）
    }

    #[test]
    fn test_key_prefix() {
        assert_eq!(rd_key_prefix("edit"), "edit:");
        assert_eq!(rd_key_prefix("read"), "");
        assert_eq!(rd_key_prefix(""), "");
        assert_eq!(rd_key_prefix("EDIT"), ""); // 只认小写 edit（宽容：其余按阅读键）
    }

    #[test]
    fn test_merge_and_prune() {
        let mut m = Map::new();
        m = rd_merge(&m, "a.md", 0.5, 100);
        m = rd_merge(&m, "edit:a.md", 0.7, 101);
        assert_eq!(m["a.md"]["pct"], json!(0.5));
        assert_eq!(m["edit:a.md"]["pct"], json!(0.7));
        // 超上限：新者留（ts 大的保留）
        let mut big = Map::new();
        for i in 0..600 {
            big = rd_merge(&big, &format!("f{}.md", i), 0.1, i as i64);
        }
        let pruned = rd_prune(&big, RD_MAX_ENTRIES);
        assert_eq!(pruned.len(), RD_MAX_ENTRIES);
        assert!(pruned.contains_key("f599.md"));
        assert!(!pruned.contains_key("f0.md"));
        // ts 相同：按键名稳定排序（双端一致）
        let mut tie = Map::new();
        for i in 0..505 {
            tie = rd_merge(&tie, &format!("g{:03}.md", i), 0.1, 42);
        }
        let pruned2 = rd_prune(&tie, RD_MAX_ENTRIES);
        assert_eq!(pruned2.len(), RD_MAX_ENTRIES);
        assert!(pruned2.contains_key("g000.md"));
        assert!(!pruned2.contains_key("g504.md"));
        // 未超上限：原样返回
        let small = rd_merge(&Map::new(), "x.md", 0.3, 1);
        let same = rd_prune(&small, RD_MAX_ENTRIES);
        assert_eq!(same.len(), 1);
    }

    #[test]
    fn test_roundtrip_json() {
        let m = rd_merge(&Map::new(), "书/第一章.md", 0.618, 1699999999999);
        let text = serde_json::to_string(&json!({ "positions": m })).unwrap();
        let back: Value = serde_json::from_str(&text).unwrap();
        let pos = back.get("positions").and_then(|p| p.as_object()).unwrap();
        assert_eq!(pos["书/第一章.md"]["pct"], json!(0.618));
        // 坏 JSON → 空态（rd_read_positions 语义）
        let bad: Map<String, Value> = serde_json::from_str::<Value>("not-json")
            .ok()
            .and_then(|v| v.get("positions").and_then(|p| p.as_object()).cloned())
            .unwrap_or_default();
        assert!(bad.is_empty());
    }
}
