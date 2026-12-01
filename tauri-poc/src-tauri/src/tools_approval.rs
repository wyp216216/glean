// =====================================================================
// tools_approval.rs —— v3.22.0：AI 审批链路（迁移第三批·下·上）
//
// 与 Electron ai/index.js §7.2 / §7.3 / §7.7 逐条对齐：
//   · approvals：callId -> oneshot 决议通道（awaitApproval 超时/中止由 tools_loop 侧 select 处理）
//   · sessionGrants：「本次会话允许」内存 Set，进程结束失效（与 Electron 同口径）
//   · toolDetails：callId -> args 原文留档（限 64 条 FIFO，调用结束即清；仅供 ai:tool:detail
//     按需取——§7.7 审批卡例外，默认卡片仍只拿脱敏值）
//   · ai:tool:approve：渲染层审批卡回填决议。decision 四值闭集 ['once','session','always','deny']，
//     非法值拒绝；条目不存在（已超时/已决议）→ 幂等不生效，不报异常
//   · ai:tool:detail：入参兼容字符串 id 或 {id}（与 Electron 同款双形态）
// =====================================================================

use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Mutex, OnceLock};
use tauri::AppHandle;

pub(crate) const DECISIONS: [&str; 4] = ["once", "session", "always", "deny"];
const TOOL_DETAIL_MAX: usize = 64;

type ApprovalMap = HashMap<String, tokio::sync::oneshot::Sender<String>>;

struct DetailStore {
    map: HashMap<String, Value>,
    order: VecDeque<String>,
}

fn approvals() -> &'static Mutex<ApprovalMap> {
    static S: OnceLock<Mutex<ApprovalMap>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(crate) fn session_grants() -> &'static Mutex<HashSet<String>> {
    static S: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(HashSet::new()))
}

fn details() -> &'static Mutex<DetailStore> {
    static S: OnceLock<Mutex<DetailStore>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(DetailStore { map: HashMap::new(), order: VecDeque::new() }))
}

/// 在途原文留档（限 64 条 FIFO；调用结束即清）
pub(crate) fn remember_detail(id: &str, args: &Value) {
    let mut d = details().lock().unwrap();
    let clean = if args.is_object() { args.clone() } else { json!({}) };
    if d.map.contains_key(id) {
        d.map.insert(id.to_string(), clean);
        return;
    }
    while d.order.len() >= TOOL_DETAIL_MAX {
        if let Some(old) = d.order.pop_front() {
            d.map.remove(&old);
        }
    }
    d.order.push_back(id.to_string());
    d.map.insert(id.to_string(), clean);
}

pub(crate) fn forget_detail(id: &str) {
    let mut d = details().lock().unwrap();
    d.map.remove(id);
    if let Some(pos) = d.order.iter().position(|x| x == id) {
        d.order.remove(pos);
    }
}

/// 审批等待口：登记 oneshot 通道；决议/超时/中止后由调用方摘除（防泄漏，与 Electron 同口径）
pub(crate) fn register_approval(id: &str, tx: tokio::sync::oneshot::Sender<String>) {
    approvals().lock().unwrap().insert(id.to_string(), tx);
}

pub(crate) fn remove_approval(id: &str) {
    approvals().lock().unwrap().remove(id);
}

// ai:tool:approve —— 渲染层审批卡回填决议。入参 {id, decision}；decision 四值闭集，非法值拒绝。
#[tauri::command]
pub fn ai_tool_approve(_app: AppHandle, args: Vec<Value>) -> Value {
    let p = args.first().cloned().unwrap_or(Value::Null);
    let id = p
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let decision = p.get("decision").cloned().unwrap_or(Value::Null);
    if id.is_empty() {
        return json!({ "ok": false, "error": "缺少 id" });
    }
    let dec = match decision.as_str() {
        Some(s) => s.to_string(),
        None => {
            return json!({ "ok": false, "error": format!("非法 decision：{}", decision) });
        }
    };
    if !DECISIONS.contains(&dec.as_str()) {
        return json!({ "ok": false, "error": format!("非法 decision：{}", dec) });
    }
    let entry = approvals().lock().unwrap().remove(&id);
    // 幂等：条目不存在（已超时 / 已决议 / 非本次会话）→ 不报异常，只是不生效
    match entry {
        None => json!({ "ok": false, "error": format!("无在途审批（可能已超时或已决议）：{}", id) }),
        Some(tx) => {
            let _ = tx.send(dec);
            json!({ "ok": true })
        }
    }
}

// ai:tool:detail —— 审批卡「查看原文」按需取（§7.7 审批卡例外；默认卡片仍是脱敏值）。
// 入参兼容两种写法：字符串 id（§9.1 桥接口径）或 {id}（§9 契约表口径）。
#[tauri::command]
pub fn ai_tool_detail(_app: AppHandle, args: Vec<Value>) -> Value {
    let first = args.first().cloned().unwrap_or(Value::Null);
    let id = match &first {
        Value::String(s) => s.clone(),
        Value::Object(_) => first
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        _ => String::new(),
    };
    if id.is_empty() {
        return json!({ "ok": false, "error": "缺少 id" });
    }
    let d = details().lock().unwrap();
    match d.map.get(&id) {
        // 调用结束即清，取不到属正常
        None => json!({ "ok": false, "error": "无该调用的在途原文（可能已结束）" }),
        Some(args_raw) => json!({ "ok": true, "argsRaw": args_raw }),
    }
}
