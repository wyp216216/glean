// =====================================================================
// ai_migrate.rs —— v3.16.0「AI 核心 + 专家/技能」Tauri 迁移（10 通道）
//
// 背景（若云老师 2026-11-12 真机反馈）：Tauri 版 AI 设置「测试连接」报
//   「该功能模块尚未迁移到 Tauri 版」——v3.15.0 桥诚实化后未迁移通道如实上报，
//   本模块把最痛的两块真迁过来，与 Electron 侧 ai/index.js / ai/agents.js 逐字段对齐：
//
//   AI 核心 5：ai_config_get / ai_config_set / ai_test / ai_chat（SSE 流式，ai:stream 事件）
//              / ai_abort（code 1007）
//   专家技能 5：ai_agents_list / ai_agents_get / ai_agents_reveal / ai_agents_scaffold
//              / ai_agents_skill_write（glean-ai/ 库，frontmatter 轻量解析，同名不覆盖）
//
// 安全口径（与 Electron 同源）：
//   · ApiKey 用 Windows DPAPI 加密落盘（等价 Electron safeStorage），**绝不降级明文**——
//     加密不可用就拒存（code 1006）；keyTail 只回尾 4 位，明文 key 不进渲染层。
//   · 请求全部在 Rust 侧发起（reqwest），渲染层零直连，CSP 无需新放行任何域名。
//   · key 不落日志：日志只出现 hasKey / keyTail。
//
// 已知未迁移（保持诚实 PENDING，不伪造）：
//   · 工具调用循环（opts.enableTools=true → 显式报「尚未迁移」，绝不静默吞掉开关）
//   · MCP 服务端 / 云空间 / git / scene / aiOcr / aiImage / aiSession / aiTrace
//   · 请求级重试：本版实现「网络错误 / HTTP 5xx 按 retryMax 重试 + 退避可被中止打断」，
//     与 Electron v2.19 口径一致；HTTP 4xx 一律不重试。
// =====================================================================

use crate::commands::{active_lib, config_dir, lib_path_of};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

// 双端共源：内置预置包（4 专家 + 3 技能）与 scaffold README，与 ai/agents.js require 的是同一份文件。
const BUILTIN_PACK_JSON: &str = include_str!("../../../ai/builtin-pack.json");

const PROVIDER_IDS: [&str; 5] = ["openai", "deepseek", "moonshot", "ollama", "custom"];
const DEFAULT_PROVIDER: &str = "custom";
pub(crate) const DEFAULT_RETRY_MAX: i64 = 2;
pub(crate) const HARD_RETRY_MAX: i64 = 5;
pub(crate) const DEFAULT_RETRY_BACKOFF_MS: i64 = 500;
pub(crate) const HARD_RETRY_BACKOFF_MS: i64 = 5000;

// 宿主工具关键词（与 ai/agents.js HOST_TOOL_KEYWORDS 逐词一致；正文命中只标注不改写）
const HOST_TOOL_KEYWORDS: [&str; 8] = [
    "agent-browser",
    "ImageGen",
    "VideoGen",
    "AudioGen",
    "WebSearch",
    "WebFetch",
    "connect_cloud_service",
    "workbuddy_marketplace_skill",
];

const TOOLS_PENDING_ERR: &str =
    "AI 工具调用尚未迁移到 Tauri 版，请关闭「联网查资料」后重试（桌面完整版可用）";

// ---------------------------------------------------------------------
// 中止注册表：reqId → 取消标志。ai_chat 在每个 SSE 块之间检查；ai_abort 置位。
// 与 Electron 的 AbortController 同语义：中止要立刻返回 code 1007。
// ---------------------------------------------------------------------
fn abort_map() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static MAP: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn set_aborted(req_id: &str) {
    if let Some(flag) = abort_map().lock().unwrap().get(req_id) {
        flag.store(true, Ordering::SeqCst);
    }
}

fn aborted_result() -> Value {
    json!({ "ok": false, "code": 1007, "error": "已中止生成" })
}

// ---------------------------------------------------------------------
// 配置：ai-config.json（app 配置目录），字段名与 Electron 逐字一致（camelCase）
// ---------------------------------------------------------------------
fn ai_config_path(app: &AppHandle) -> PathBuf {
    config_dir(app).join("ai-config.json")
}

fn default_cfg() -> Value {
    json!({
        "provider": DEFAULT_PROVIDER,
        "baseUrl": "",
        "model": "",
        "keyEncrypted": "",
        "keyAlgo": "",
        "keyTail": "",
        "savedAt": "",
        "retryMax": DEFAULT_RETRY_MAX,
        "retryBackoffMs": DEFAULT_RETRY_BACKOFF_MS,
        "autoTitle": true,
    })
}

pub(crate) fn load_cfg(app: &AppHandle) -> Value {
    let p = ai_config_path(app);
    match std::fs::read_to_string(&p) {
        Ok(s) if !s.is_empty() => {
            let mut d = default_cfg();
            if let (Some(base), Ok(v)) = (d.as_object_mut(), serde_json::from_str::<Value>(&s)) {
                if let Some(m) = v.as_object() {
                    for (k, val) in m {
                        base.insert(k.clone(), val.clone());
                    }
                }
            }
            d
        }
        _ => default_cfg(),
    }
}

fn save_cfg(app: &AppHandle, cfg: &Value) {
    let _ = std::fs::create_dir_all(config_dir(app));
    let _ = std::fs::write(ai_config_path(app), serde_json::to_string_pretty(cfg).unwrap_or_default());
}

fn normalize_provider(id: &str) -> &'static str {
    if PROVIDER_IDS.contains(&id) { id_static(id) } else { DEFAULT_PROVIDER }
}

fn id_static(id: &str) -> &'static str {
    PROVIDER_IDS.iter().copied().find(|p| *p == id).unwrap_or(DEFAULT_PROVIDER)
}

pub(crate) fn key_required_of(id: &str) -> bool {
    id != "ollama" // ollama 本地端点免 key，其余（含未知兜底）→ true
}

// 与 Electron endpointOf 逐条对齐：去尾斜杠；已带 /chat/completions 原样；
// 以 /v<数字> 结尾补 /chat/completions；否则补 /v1/chat/completions
pub(crate) fn endpoint_of(base: &str) -> String {
    let b = base.trim().trim_end_matches('/');
    if b.is_empty() {
        return String::new();
    }
    if b.ends_with("/chat/completions") {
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
        format!("{}/chat/completions", b)
    } else {
        format!("{}/v1/chat/completions", b)
    }
}

// 回渲染层的安全视图：只有尾 4 位与「是否已配置」，没有任何可逆信息（与 Electron publicCfg 同形）
fn public_cfg(app: &AppHandle) -> Value {
    let c = load_cfg(app);
    let pid = normalize_provider(c.get("provider").and_then(|v| v.as_str()).unwrap_or(""));
    json!({
        "provider": pid,
        "keyRequired": key_required_of(pid),
        "baseUrl": c.get("baseUrl").and_then(|v| v.as_str()).unwrap_or(""),
        "model": c.get("model").and_then(|v| v.as_str()).unwrap_or(""),
        "hasKey": !c.get("keyEncrypted").and_then(|v| v.as_str()).unwrap_or("").is_empty(),
        "keyTail": c.get("keyTail").and_then(|v| v.as_str()).unwrap_or(""),
        "retryMax": c.get("retryMax").cloned().unwrap_or(json!(DEFAULT_RETRY_MAX)),
        "retryBackoffMs": c.get("retryBackoffMs").cloned().unwrap_or(json!(DEFAULT_RETRY_BACKOFF_MS)),
        "autoTitle": c.get("autoTitle").and_then(|v| v.as_bool()).unwrap_or(true),
    })
}

// ---------------------------------------------------------------------
// DPAPI（Windows）：等价 Electron safeStorage。明文绝不落盘，不可加密就拒存。
// ---------------------------------------------------------------------
#[cfg(windows)]
pub(crate) fn dpapi_protect(_app: &AppHandle, plain: &str) -> Result<String, String> {
    use base64::Engine;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    let plain16: Vec<u16> = plain.encode_utf16().collect();
    let input = CRYPT_INTEGER_BLOB {
        cbData: (plain16.len() * 2) as u32,
        pbData: plain16.as_ptr() as *mut u8,
    };
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    let ok = unsafe {
        CryptProtectData(
            &input,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out,
        )
    };
    if ok == 0 {
        return Err("DPAPI 加密失败".to_string());
    }
    let slice = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize) };
    let b64 = base64::engine::general_purpose::STANDARD.encode(slice);
    unsafe {
        LocalFree(out.pbData as *mut _);
    }
    Ok(b64)
}

#[cfg(windows)]
pub(crate) fn dpapi_unprotect(_app: &AppHandle, b64: &str) -> Result<String, String> {
    use base64::Engine;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    let raw = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| format!("密文解码失败: {}", e))?;
    let input = CRYPT_INTEGER_BLOB {
        cbData: raw.len() as u32,
        pbData: raw.as_ptr() as *mut u8,
    };
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    let ok = unsafe {
        CryptUnprotectData(
            &input,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out,
        )
    };
    if ok == 0 {
        return Err("DPAPI 解密失败（可能换了系统账户）".to_string());
    }
    let slice = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize) };
    let u16slice: Vec<u16> = slice
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .collect();
    let plain = String::from_utf16_lossy(&u16slice);
    unsafe {
        LocalFree(out.pbData as *mut _);
    }
    Ok(plain)
}

// 平台算法标识：Windows=DPAPI(safeStorage) / 移动端=AES-256-GCM
#[cfg(windows)]
pub(crate) fn key_algo() -> &'static str {
    "safeStorage"
}
#[cfg(not(windows))]
pub(crate) fn key_algo() -> &'static str {
    "aesgcm"
}

// ---------------------------------------------------------------------
// 移动端（Android/Linux）：没有 DPAPI → AES-256-GCM + 应用私有目录密钥文件。
//   密钥文件 <config_dir>/ai-key.bin 与密文同目录，位于 app 私有沙箱
//   （Android: /data/data/<pkg>/files，非 root 其他应用不可读）——
//   属「沙箱隔离 + 加密落盘」，不等同硬件 Keystore，但**绝不降级明文**。
// ---------------------------------------------------------------------
#[cfg(not(windows))]
fn local_key(app: &AppHandle) -> Result<Vec<u8>, String> {
    use aes_gcm::aead::rand_core::RngCore;
    use aes_gcm::aead::OsRng;
    let dir = config_dir(app);
    std::fs::create_dir_all(&dir).map_err(|e| format!("配置目录不可写: {}", e))?;
    let f = dir.join("ai-key.bin");
    if let Ok(b) = std::fs::read(&f) {
        if b.len() == 32 {
            return Ok(b);
        }
    }
    let mut k = vec![0u8; 32];
    OsRng.fill_bytes(&mut k);
    std::fs::write(&f, &k).map_err(|e| format!("密钥文件写入失败: {}", e))?;
    Ok(k)
}

#[cfg(not(windows))]
pub(crate) fn dpapi_protect(app: &AppHandle, plain: &str) -> Result<String, String> {
    use aes_gcm::aead::rand_core::RngCore;
    use aes_gcm::aead::{Aead, KeyInit, OsRng};
    use aes_gcm::{Aes256Gcm, Nonce};
    use base64::Engine;
    let key = local_key(app)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| "密钥初始化失败".to_string())?;
    let mut nonce = [0u8; 12];
    OsRng.fill_bytes(&mut nonce);
    let ct = cipher
        .encrypt(Nonce::from_slice(&nonce), plain.as_bytes())
        .map_err(|_| "加密失败".to_string())?;
    let mut blob = nonce.to_vec();
    blob.extend_from_slice(&ct);
    Ok(base64::engine::general_purpose::STANDARD.encode(blob))
}

#[cfg(not(windows))]
pub(crate) fn dpapi_unprotect(app: &AppHandle, b64: &str) -> Result<String, String> {
    use aes_gcm::aead::{Aead, KeyInit};
    use aes_gcm::{Aes256Gcm, Nonce};
    use base64::Engine;
    let raw = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| format!("密文解码失败: {}", e))?;
    if raw.len() < 13 {
        return Err("密文过短".to_string());
    }
    let key = local_key(app)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| "密钥初始化失败".to_string())?;
    let pt = cipher
        .decrypt(Nonce::from_slice(&raw[..12]), &raw[12..])
        .map_err(|_| "解密失败".to_string())?;
    String::from_utf8(pt).map_err(|_| "明文非 UTF-8".to_string())
}

// 解密出明文 key；算法不符 → 清掉密文并按 Electron 口径报 1006
pub(crate) fn get_key(app: &AppHandle) -> Result<String, (i64, String)> {
    let c = load_cfg(app);
    let enc = c.get("keyEncrypted").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if enc.is_empty() {
        return Ok(String::new());
    }
    let algo = c.get("keyAlgo").and_then(|v| v.as_str()).unwrap_or("");
    if algo != key_algo() {
        let mut m = c.as_object().cloned().unwrap_or_default();
        m.insert("keyEncrypted".into(), json!(""));
        m.insert("keyTail".into(), json!(""));
        save_cfg(app, &Value::Object(m));
        return Err((1006, "ApiKey 存储算法不受支持，请重新填写".to_string()));
    }
    match dpapi_unprotect(app, &enc) {
        Ok(k) => Ok(k),
        Err(_) => Err((1006, "ApiKey 解密失败，请重新填写".to_string())),
    }
}

// ---------------------------------------------------------------------
// AI 核心 5 通道
// ---------------------------------------------------------------------

#[tauri::command]
pub fn ai_config_get(app: AppHandle, _args: Vec<Value>) -> Value {
    public_cfg(&app)
}

#[tauri::command]
pub fn ai_config_set(app: AppHandle, args: Vec<Value>) -> Value {
    let mut c = load_cfg(&app);
    let patch = args.get(0).cloned().unwrap_or(Value::Null);
    let p = match patch.as_object() {
        Some(m) => m.clone(),
        None => Map::new(),
    };
    // 白名单校验 provider（非法值忽略而非抛错，与 Electron 同口径）
    if let Some(Value::String(s)) = p.get("provider") {
        if PROVIDER_IDS.contains(&s.as_str()) {
            c["provider"] = json!(s);
        }
    }
    if let Some(Value::String(s)) = p.get("baseUrl") {
        c["baseUrl"] = json!(s.trim());
    }
    if let Some(Value::String(s)) = p.get("model") {
        c["model"] = json!(s.trim());
    }
    if let Some(v) = p.get("retryMax") {
        c["retryMax"] = json!(norm_int(v.as_i64().unwrap_or(DEFAULT_RETRY_MAX), 0, HARD_RETRY_MAX));
    }
    if let Some(v) = p.get("retryBackoffMs") {
        c["retryBackoffMs"] = json!(norm_int(v.as_i64().unwrap_or(DEFAULT_RETRY_BACKOFF_MS), 0, HARD_RETRY_BACKOFF_MS));
    }
    if let Some(Value::Bool(b)) = p.get("autoTitle") {
        c["autoTitle"] = json!(b);
    }
    if p.get("clearKey").and_then(|v| v.as_bool()).unwrap_or(false) {
        c["keyEncrypted"] = json!("");
        c["keyTail"] = json!("");
        c["savedAt"] = json!("");
    }
    if let Some(Value::String(k)) = p.get("apiKey") {
        let k = k.trim();
        if !k.is_empty() {
            match dpapi_protect(&app, k) {
                Ok(enc) => {
                    c["keyEncrypted"] = json!(enc);
                    c["keyAlgo"] = json!(key_algo());
                    let tail: String = k.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
                    c["keyTail"] = json!(tail);
                    let ts = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_millis() as i64)
                        .unwrap_or(0);
                    c["savedAt"] = json!(ts);
                }
                Err(_) => {
                    // 绝不降级明文：宁可拒存（与 Electron 同一字面）
                    return json!({ "ok": false, "code": 1006, "error": "本机加密组件不可用，已拒绝保存（绝不会明文落盘），请更新系统或应用" });
                }
            }
        }
    }
    save_cfg(&app, &c);
    json!({ "ok": true, "config": public_cfg(&app) })
}

pub(crate) fn norm_int(v: i64, lo: i64, hi: i64) -> i64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

// 一次极短请求验证「地址 / 模型 / Key」三件套是否可用（与 Electron ai:test 同语义同错误码）
#[tauri::command]
pub async fn ai_test(app: AppHandle, _args: Vec<Value>) -> Value {
    let c = load_cfg(&app);
    let base = c.get("baseUrl").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let url = endpoint_of(&base);
    if url.is_empty() {
        return json!({ "ok": false, "code": 1001, "error": "请先填写接口地址（baseURL）" });
    }
    let model = c.get("model").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if model.is_empty() {
        return json!({ "ok": false, "code": 1001, "error": "请先填写模型名" });
    }
    let provider = normalize_provider(c.get("provider").and_then(|v| v.as_str()).unwrap_or(""));
    let need_key = key_required_of(provider);
    let key = match get_key(&app) {
        Ok(k) => k,
        Err((code, msg)) => {
            if need_key {
                return json!({ "ok": false, "code": code, "error": msg });
            }
            String::new() // 免 key provider：解密失败不阻断（本地端点本就不需要 key）
        }
    };
    if need_key && key.is_empty() {
        return json!({ "ok": false, "code": 1001, "error": "请先填写 ApiKey" });
    }
    let mut req = reqwest::Client::new()
        .post(&url)
        .timeout(std::time::Duration::from_secs(20))
        .header("Content-Type", "application/json")
        .json(&json!({
            "model": model,
            "messages": [{ "role": "user", "content": "ping" }],
            "max_tokens": 1,
            "stream": false,
        }));
    if !key.is_empty() {
        req = req.bearer_auth(&key);
    }
    match req.send().await {
        Ok(res) => {
            if !res.status().is_success() {
                let status = res.status().as_u16();
                let detail = res.text().await.unwrap_or_default();
                let detail: String = detail.chars().take(200).collect();
                return json!({ "ok": false, "code": 2002, "error": format!("HTTP {}{}", status, if detail.is_empty() { String::new() } else { format!("：{}", detail) }) });
            }
            json!({ "ok": true, "model": model })
        }
        Err(e) => json!({ "ok": false, "code": 2001, "error": format!("连接失败：{}", e) }),
    }
}

// SSE 流式对话：逐块 emit "ai:stream" {reqId, delta}，invoke 的 Promise 在整段结束后 resolve。
// 与 Electron 差异（有意为之，诚实降级）：opts.enableTools=true 时直接报未迁移，绝不静默吞掉开关。
#[tauri::command]
pub async fn ai_chat(app: AppHandle, args: Vec<Value>) -> Value {
    let req_id = args
        .get(0)
        .map(|v| match v {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        })
        .unwrap_or_default();
    let messages = match args.get(1) {
        Some(Value::Array(a)) => a.clone(),
        _ => return json!({ "ok": false, "code": 1001, "error": "缺少对话消息" }),
    };
    let opts = args.get(2).cloned().unwrap_or(Value::Null);
    let tools_on = opts.get("enableTools").and_then(|v| v.as_bool()).unwrap_or(false)
        && opts
            .get("tools")
            .and_then(|v| v.as_array())
            .map(|a| !a.is_empty())
            .unwrap_or(false);

    let c = load_cfg(&app);
    let base = c.get("baseUrl").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let url = endpoint_of(&base);
    if url.is_empty() {
        return json!({ "ok": false, "code": 1001, "error": "请先填写接口地址（baseURL）" });
    }
    let model = c.get("model").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if model.is_empty() {
        return json!({ "ok": false, "code": 1001, "error": "请先填写模型名" });
    }
    let provider = normalize_provider(c.get("provider").and_then(|v| v.as_str()).unwrap_or(""));
    let need_key = key_required_of(provider);
    let key = match get_key(&app) {
        Ok(k) => k,
        Err((code, msg)) => {
            if need_key {
                return json!({ "ok": false, "code": code, "error": msg });
            }
            String::new()
        }
    };
    if need_key && key.is_empty() {
        return json!({ "ok": false, "code": 1001, "error": "请先填写 ApiKey" });
    }
    let retry_max = norm_int(
        c.get("retryMax").and_then(|v| v.as_i64()).unwrap_or(DEFAULT_RETRY_MAX),
        0,
        HARD_RETRY_MAX,
    );
    let backoff_base = norm_int(
        c.get("retryBackoffMs").and_then(|v| v.as_i64()).unwrap_or(DEFAULT_RETRY_BACKOFF_MS),
        0,
        HARD_RETRY_BACKOFF_MS,
    );

    // 登记中止标志（提前中止 = 一次请求都不发）
    let flag = Arc::new(AtomicBool::new(false));
    abort_map().lock().unwrap().insert(req_id.clone(), flag.clone());

    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .build()
        .unwrap_or_default();

    // v3.21.0（迁移第三批·上）：工具循环落地 —— 只读 5 只走 Rust 循环（见 tools_loop.rs）。
    //   Electron 侧靠审批闸门兜住 write/network/danger，Tauri 审批链未迁 → 这批工具**不下发**
    //   （模型看不到就调不到）；请求里若全是未迁移工具，维持诚实 TAURI_PENDING。
    if tools_on {
        let wire = crate::tools_loop::select_wire_tools(&app, &opts);
        if !wire.is_empty() {
            let result = crate::tools_loop::run_tool_loop(
                &app, &client, &url, &key, &model, &req_id, &flag, messages, &opts, wire,
                retry_max, backoff_base,
            )
            .await;
            abort_map().lock().unwrap().remove(&req_id);
            return result;
        }
        return json!({ "ok": false, "code": "TAURI_PENDING", "error": TOOLS_PENDING_ERR, "pending": true });
    }

    let body = json!({ "model": model, "messages": messages, "stream": true });

    let result = run_chat_attempts(&app, &client, &url, &key, &body, &req_id, &flag, retry_max, backoff_base).await;
    abort_map().lock().unwrap().remove(&req_id);
    result
}

// v2.19 口径的请求级重试：网络错误 / HTTP 5xx 可重试；4xx 不重试；退避可被中止打断。
// v3.21.0：stream_sse 同帧收集 tool_calls 分片（归并规则与 Electron mergeToolCallDelta 对齐），
//   返回体补 "toolCalls"（无工具调用时为空数组，渲染层/老路径不受影响）。
pub(crate) async fn run_chat_attempts(
    app: &AppHandle,
    client: &reqwest::Client,
    url: &str,
    key: &str,
    body: &Value,
    req_id: &str,
    flag: &Arc<AtomicBool>,
    retry_max: i64,
    backoff_base: i64,
) -> Value {
    let mut attempt: i64 = 0;
    loop {
        if flag.load(Ordering::SeqCst) {
            return aborted_result();
        }
        let req = {
            let mut r = client
                .post(url)
                .header("Content-Type", "application/json")
                .json(body);
            if !key.is_empty() {
                r = r.bearer_auth(key);
            }
            r
        };
        match req.send().await {
            Err(e) => {
                if flag.load(Ordering::SeqCst) {
                    return aborted_result();
                }
                if attempt >= retry_max {
                    return json!({ "ok": false, "code": 2001, "error": format!("连接失败：{}", e) });
                }
                if !backoff_sleep(flag, backoff_base, attempt).await {
                    return aborted_result();
                }
                attempt += 1;
            }
            Ok(res) => {
                let status = res.status().as_u16();
                if status >= 500 {
                    if flag.load(Ordering::SeqCst) {
                        return aborted_result();
                    }
                    if attempt >= retry_max {
                        return json!({ "ok": false, "code": 2002, "error": format!("HTTP {}", status) });
                    }
                    if !backoff_sleep(flag, backoff_base, attempt).await {
                        return aborted_result();
                    }
                    attempt += 1;
                    continue;
                }
                if !res.status().is_success() {
                    let detail = res.text().await.unwrap_or_default();
                    let detail: String = detail.chars().take(300).collect();
                    return json!({ "ok": false, "code": 2002, "error": format!("HTTP {}{}", status, if detail.is_empty() { String::new() } else { format!("：{}", detail) }) });
                }
                return match stream_sse(app, res, req_id, flag).await {
                    Ok((text, calls)) => {
                        if flag.load(Ordering::SeqCst) {
                            aborted_result()
                        } else {
                            json!({ "ok": true, "text": text, "toolCalls": calls })
                        }
                    }
                    Err(e) => e,
                };
            }
        }
    }
}

// 退避等待：base * 2^(n-1)，钳到 5000；每 50ms 查一次中止。false = 已中止。
async fn backoff_sleep(flag: &Arc<AtomicBool>, base: i64, attempt: i64) -> bool {
    let mut ms = base.saturating_mul(1i64 << attempt.min(10));
    if ms > HARD_RETRY_BACKOFF_MS {
        ms = HARD_RETRY_BACKOFF_MS;
    }
    let mut waited = 0i64;
    while waited < ms {
        if flag.load(Ordering::SeqCst) {
            return false;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        waited += 50;
    }
    !flag.load(Ordering::SeqCst)
}

// SSE 帧循环：与 Electron streamOnce 逐字段对齐（delta.content 优先，回退 choices[0].text；
// [DONE] 跳过；finish_reason 记录但首版不参与返回体）。
// v3.21.0：同时归并 delta.tool_calls 分片 —— Electron mergeToolCallDelta 逐条对齐：
//   id/name 只在首片出现（后片覆盖）；arguments 是**字符串分片，必须拼接**（覆盖 = 必错）；
//   按 index 分槽；收尾丢弃无 id / 无 name 的槽；argsRaw 解析失败标记 parseError（当工具错误回填）。
async fn stream_sse(
    app: &AppHandle,
    res: reqwest::Response,
    req_id: &str,
    flag: &Arc<AtomicBool>,
) -> Result<(String, Vec<Value>), Value> {
    use futures_util::StreamExt;
    let mut stream = res.bytes_stream();
    let mut buf: Vec<u8> = Vec::with_capacity(8 * 1024);
    let mut full = String::new();
    // 工具调用分槽归并：Vec<Option<(id, name, argsRaw)>>，index 直接定槽
    let mut slots: Vec<(String, String, String)> = Vec::new();
    loop {
        if flag.load(Ordering::SeqCst) {
            return Err(aborted_result());
        }
        let chunk = match stream.next().await {
            Some(Ok(b)) => b,
            Some(Err(e)) => {
                if flag.load(Ordering::SeqCst) {
                    return Err(aborted_result());
                }
                return Err(json!({ "ok": false, "code": 2001, "error": format!("连接中断：{}", e) }));
            }
            None => break,
        };
        buf.extend_from_slice(&chunk);
        while let Some(idx) = buf.iter().position(|&b| b == b'\n') {
            let line_bytes: Vec<u8> = buf.drain(..=idx).collect();
            let line = String::from_utf8_lossy(&line_bytes[..idx]).trim().to_string();
            if !line.starts_with("data:") {
                continue;
            }
            let data = line[5..].trim();
            if data.is_empty() || data == "[DONE]" {
                continue;
            }
            let j: Value = match serde_json::from_str(data) {
                Ok(v) => v,
                Err(_) => continue,
            };
            let ch = match j.get("choices").and_then(|v| v.get(0)) {
                Some(c) => c,
                None => continue,
            };
            let delta = ch
                .get("delta")
                .and_then(|d| d.get("content"))
                .and_then(|v| v.as_str())
                .or_else(|| ch.get("text").and_then(|v| v.as_str()))
                .unwrap_or("");
            if !delta.is_empty() {
                full.push_str(delta);
                let _ = app.emit("ai:stream", json!({ "reqId": req_id, "delta": delta }));
            }
            // tool_calls 分片归并（index 定槽；arguments 拼接不覆盖）
            if let Some(frags) = ch.get("delta").and_then(|d| d.get("tool_calls")).and_then(|v| v.as_array()) {
                for frag in frags {
                    let i = frag.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                    while slots.len() <= i {
                        slots.push((String::new(), String::new(), String::new()));
                    }
                    if let Some(id) = frag.get("id").and_then(|v| v.as_str()) {
                        if !id.is_empty() {
                            slots[i].0 = id.to_string();
                        }
                    }
                    if let Some(name) = frag.get("function").and_then(|f| f.get("name")).and_then(|v| v.as_str()) {
                        if !name.is_empty() {
                            slots[i].1 = name.to_string();
                        }
                    }
                    if let Some(args) = frag.get("function").and_then(|f| f.get("arguments")).and_then(|v| v.as_str()) {
                        slots[i].2.push_str(args); // 拼接，不覆盖
                    }
                }
            }
        }
        if flag.load(Ordering::SeqCst) {
            return Err(aborted_result());
        }
    }
    // 收尾：argsRaw → 解析；失败标记 parseError（与 Electron finalizeToolCalls 同语义）
    let mut calls: Vec<Value> = Vec::new();
    for (id, name, args_raw) in slots {
        if id.is_empty() || name.is_empty() {
            continue;
        }
        if args_raw.is_empty() {
            calls.push(json!({ "id": id, "name": name, "args": {}, "parseError": false }));
            continue;
        }
        match serde_json::from_str::<Value>(&args_raw) {
            Ok(args) => calls.push(json!({ "id": id, "name": name, "args": args, "parseError": false })),
            Err(_) => calls.push(json!({ "id": id, "name": name, "args": {}, "parseError": true })),
        }
    }
    Ok((full, calls))
}

#[tauri::command]
pub fn ai_abort(_app: AppHandle, args: Vec<Value>) -> Value {
    let req_id = args
        .get(0)
        .map(|v| match v {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        })
        .unwrap_or_default();
    set_aborted(&req_id);
    json!({ "ok": true })
}

// ---------------------------------------------------------------------
// 专家 / 技能（glean-ai/ 库，5 通道）—— 与 ai/agents.js 逐行为对齐
// ---------------------------------------------------------------------

// safeJoin 等价：收敛到 root 内，禁 .. / 绝对路径 / 盘符 / 根组件（越界一律 None）
pub(crate) fn safe_join(root: &Path, rel: &str) -> Option<PathBuf> {
    let rel = rel.trim();
    if rel.is_empty() {
        return Some(root.to_path_buf());
    }
    let mut out = root.to_path_buf();
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(c) => out.push(c),
            _ => return None, // ParentDir / RootDir / Prefix / CurDir 全拒
        }
    }
    Some(out)
}

fn strip_bom(s: &str) -> String {
    match s.strip_prefix('\u{feff}') {
        Some(rest) => rest.to_string(),
        None => s.to_string(),
    }
}

fn clean_scalar(s: &str) -> String {
    let v = s.trim();
    if v.len() >= 2
        && ((v.starts_with('"') && v.ends_with('"')) || (v.starts_with('\'') && v.ends_with('\'')))
    {
        return v[1..v.len() - 1].trim().to_string();
    }
    v.to_string()
}

fn parse_inline_list(s: &str) -> Vec<String> {
    let inner = s.trim().trim_start_matches('[').trim_end_matches(']').trim();
    if inner.is_empty() {
        return Vec::new();
    }
    inner
        .split(',')
        .map(clean_scalar)
        .filter(|x| !x.is_empty())
        .collect()
}

// 五字段 yamlish 解析。任何结构性异常 → Err（调用方兜底「整篇当正文」，与 Electron 同口径）。
fn parse_yamlish(block: &str) -> Result<Map<String, Value>, String> {
    let lines: Vec<&str> = block.split('\n').collect();
    let mut out = Map::new();
    let mut i = 0usize;
    while i < lines.len() {
        let line = lines[i];
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            i += 1;
            continue;
        }
        let colon = match line.find(':') {
            Some(c) => c,
            None => return Err(format!("无法识别的行: {}", line)),
        };
        let key = line[..colon].trim().to_string();
        let key_ok = !key.is_empty()
            && key.chars().next().map(|c| c.is_ascii_alphabetic() || c == '_').unwrap_or(false)
            && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
        if !key_ok {
            return Err(format!("无法识别的行: {}", line));
        }
        let rest = line[colon + 1..].to_string();
        match key.as_str() {
            "name" | "description" => {
                out.insert(key, json!(clean_scalar(&rest)));
                i += 1;
            }
            "displayName" => {
                let inline = clean_scalar(&rest);
                if !inline.is_empty() && inline != "|" && inline != ">" {
                    out.insert("displayName".into(), json!(inline));
                    i += 1;
                } else {
                    // zh:/en: 子块（允许引号包裹）
                    let mut obj = Map::new();
                    let mut j = i + 1;
                    while j < lines.len() {
                        let lt = lines[j];
                        let lt_trim = lt.trim_start();
                        let indent_ok = lt.len() > lt_trim.len();
                        if !indent_ok {
                            break;
                        }
                        let cpos = match lt_trim.find(':') {
                            Some(c) => c,
                            None => break,
                        };
                        let sub = lt_trim[..cpos].trim();
                        if sub != "zh" && sub != "en" {
                            break;
                        }
                        obj.insert(sub.to_string(), json!(clean_scalar(&lt_trim[cpos + 1..])));
                        j += 1;
                    }
                    if j == i + 1 {
                        return Err("displayName 子块为空".to_string());
                    }
                    out.insert("displayName".into(), Value::Object(obj));
                    i = j;
                }
            }
            "skills" => {
                let rt = rest.trim();
                if rt.starts_with('[') && rt.ends_with(']') {
                    out.insert("skills".into(), json!(parse_inline_list(rt)));
                    i += 1;
                } else if !rt.is_empty() {
                    return Err(format!("skills 写法无法识别: {}", rest));
                } else {
                    let mut list: Vec<String> = Vec::new();
                    let mut j = i + 1;
                    while j < lines.len() {
                        let lt = lines[j].trim_start();
                        match lt.strip_prefix("- ") {
                            Some(item) => {
                                list.push(clean_scalar(item));
                                j += 1;
                            }
                            None => break,
                        }
                    }
                    if j == i + 1 {
                        return Err("skills 列表为空".to_string());
                    }
                    out.insert("skills".into(), json!(list));
                    i = j;
                }
            }
            "maxTurns" => {
                let n = clean_scalar(&rest).parse::<i64>().unwrap_or(0);
                out.insert("maxTurns".into(), json!(if n > 0 { n } else { 0 }));
                i += 1;
            }
            _ => {
                // 未知字段：只消费这一行（WorkBuddy 包可能带模型/工具等扩展字段）
                i += 1;
            }
        }
    }
    Ok(out)
}

// 入口：无 frontmatter / 围栏不完整 / 解析异常 → { ok:false, body:整篇 }
fn parse_agent_doc(raw: &str) -> (bool, Option<Map<String, Value>>, String) {
    let text = strip_bom(raw).replace("\r\n", "\n");
    if let Some(rest) = text.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---") {
            let block = &rest[..end];
            let after = rest[end + 4..].to_string();
            let body = after.strip_prefix('\n').map(|s| s.to_string()).unwrap_or(after);
            match parse_yamlish(block) {
                Ok(meta) => return (true, Some(meta), body),
                Err(_) => return (false, None, text.clone()),
            }
        }
    }
    (false, None, text)
}

fn detect_host_tools(body: &str) -> Vec<String> {
    HOST_TOOL_KEYWORDS
        .iter()
        .filter(|kw| body.contains(**kw))
        .map(|s| s.to_string())
        .collect()
}

// 展示名：displayName.zh → displayName（字符串）→ name → 文件名去后缀
fn title_of(meta: Option<&Map<String, Value>>, file_name: &str) -> String {
    if let Some(m) = meta {
        if let Some(Value::Object(d)) = m.get("displayName") {
            if let Some(Value::String(zh)) = d.get("zh") {
                if !zh.is_empty() {
                    return zh.clone();
                }
            }
        }
        if let Some(Value::String(d)) = m.get("displayName") {
            if !d.is_empty() {
                return d.clone();
            }
        }
        if let Some(Value::String(n)) = m.get("name") {
            if !n.is_empty() {
                return n.clone();
            }
        }
    }
    let lower = file_name.to_lowercase();
    for suf in [".markdown", ".md"] {
        if lower.ends_with(suf) {
            return file_name[..file_name.len() - suf.len()].to_string();
        }
    }
    file_name.to_string()
}

fn mtime_ms(p: &Path) -> i64 {
    p.metadata()
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

// 读单个 md 并解析（与 Electron readAgentFile 同形：失败给 broken 条目，绝不崩）
fn read_agent_file(abs: &Path, rel: &str, file_name: &str) -> Value {
    let size = abs.metadata().map(|m| m.len() as i64).unwrap_or(0);
    let mtime = mtime_ms(abs);
    let raw = match std::fs::read_to_string(abs) {
        Ok(s) => s,
        Err(e) => {
            return json!({
                "rel": rel, "name": file_name, "title": title_of(None, file_name),
                "broken": true, "error": e.to_string(), "size": size, "mtime": mtime,
            });
        }
    };
    let (fm_ok, meta, body) = parse_agent_doc(&raw);
    let m = meta.as_ref();
    json!({
        "rel": rel,
        "name": file_name,
        "title": title_of(m, file_name),
        "fmName": m.and_then(|x| x.get("name")).and_then(|v| v.as_str()).unwrap_or(""),
        "description": m.and_then(|x| x.get("description")).and_then(|v| v.as_str()).unwrap_or(""),
        "displayName": m.and_then(|x| x.get("displayName")).cloned().map(|v| if v.is_null() { json!("") } else { v }).unwrap_or(json!("")),
        "skills": m.and_then(|x| x.get("skills")).cloned().unwrap_or(json!([])),
        "maxTurns": m.and_then(|x| x.get("maxTurns")).cloned().unwrap_or(json!(0)),
        "hostTools": detect_host_tools(&body),
        "frontmatterOk": fm_ok,
        "size": size,
        "mtime": mtime,
    })
}

// 列目录（容错：不存在 / 读失败 → 空数组）。排序用 Unicode 码点序——与 Electron 的
// localeCompare('zh')（拼音序）在中文条目上可能不同序，纯展示差异，功能等价。
fn list_names(dir: &Path, md_only: bool) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_file() {
                let n = e.file_name().to_string_lossy().to_string();
                if md_only {
                    let lower = n.to_lowercase();
                    if !(lower.ends_with(".md") || lower.ends_with(".markdown")) {
                        continue;
                    }
                }
                names.push(n);
            }
        }
    }
    names.sort();
    names
}

// 扫整个 glean-ai/：agents/*.md 与 skills/<名>/（SKILL.md + references/ 清单）
fn scan_library(lib_path: &str) -> Value {
    let root = match safe_join(Path::new(lib_path), "glean-ai") {
        Some(r) => r,
        None => return json!({ "exists": false, "agents": [], "skills": [] }),
    };
    if !root.exists() {
        return json!({ "exists": false, "agents": [], "skills": [] });
    }
    let agents_dir = root.join("agents");
    let skills_dir = root.join("skills");
    let agents: Vec<Value> = list_names(&agents_dir, true)
        .iter()
        .map(|n| read_agent_file(&agents_dir.join(n), &format!("agents/{}", n), n))
        .collect();
    let mut skill_dirs: Vec<String> = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&skills_dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                let n = e.file_name().to_string_lossy().to_string();
                if !n.starts_with('.') {
                    skill_dirs.push(n);
                }
            }
        }
    }
    skill_dirs.sort();
    let mut skills: Vec<Value> = Vec::new();
    for d in &skill_dirs {
        let skill_abs = skills_dir.join(d);
        let skill_file = skill_abs.join("SKILL.md");
        if !skill_file.exists() {
            skills.push(json!({
                "rel": format!("skills/{}", d), "name": d, "title": d, "broken": true, "references": [],
            }));
            continue;
        }
        let mut meta = read_agent_file(&skill_file, &format!("skills/{}/SKILL.md", d), d);
        let refs_dir = skill_abs.join("references");
        let references: Vec<Value> = list_names(&refs_dir, false)
            .iter()
            .map(|rn| json!({ "name": rn, "rel": format!("skills/{}/references/{}", d, rn) }))
            .collect();
        if let Some(m) = meta.as_object_mut() {
            m.insert("name".into(), json!(d));
            m.insert("references".into(), json!(references));
        }
        skills.push(meta);
    }
    json!({ "exists": true, "agents": agents, "skills": skills })
}

#[tauri::command]
pub fn ai_agents_list(app: AppHandle, _args: Vec<Value>) -> Value {
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": true, "exists": false, "agents": [], "skills": [] }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": true, "exists": false, "agents": [], "skills": [] }),
    };
    scan_library(&path)
}

#[tauri::command]
pub fn ai_agents_get(app: AppHandle, args: Vec<Value>) -> Value {
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let rel = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let root = match safe_join(Path::new(&path), "glean-ai") {
        Some(r) => r,
        None => return json!({ "ok": false, "error": "路径不合法" }),
    };
    let abs = match safe_join(&root, &rel) {
        Some(a) => a,
        None => return json!({ "ok": false, "error": "路径越界（禁越出 glean-ai/）" }),
    };
    match abs.metadata() {
        Ok(m) if m.is_file() => {
            match std::fs::read_to_string(&abs) {
                Ok(body) => json!({ "ok": true, "rel": rel, "body": body, "size": m.len() as i64 }),
                Err(e) => json!({ "ok": false, "error": e.to_string() }),
            }
        }
        Ok(_) => json!({ "ok": false, "error": "不是文件" }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}

#[tauri::command]
pub fn ai_agents_reveal(app: AppHandle, _args: Vec<Value>) -> Value {
    use tauri_plugin_opener::OpenerExt;
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let abs = match safe_join(Path::new(&path), "glean-ai") {
        Some(a) => a,
        None => return json!({ "ok": false, "error": "路径不合法" }),
    };
    if !abs.exists() {
        return json!({ "ok": false, "exists": false, "error": "技能库目录不存在" });
    }
    match app.opener().open_path(abs.to_string_lossy().to_string(), None::<String>) {
        Ok(_) => json!({ "ok": true }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}

#[tauri::command]
pub fn ai_agents_scaffold(app: AppHandle, _args: Vec<Value>) -> Value {
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let root = match safe_join(Path::new(&path), "glean-ai") {
        Some(r) => r,
        None => return json!({ "ok": false, "error": "路径不合法" }),
    };
    let pack: Value = match serde_json::from_str(BUILTIN_PACK_JSON) {
        Ok(v) => v,
        Err(e) => return json!({ "ok": false, "error": format!("内置预置包损坏: {}", e) }),
    };
    let readme = pack.get("readme").and_then(|v| v.as_str()).unwrap_or("");
    let files = match pack.get("files").and_then(|v| v.as_object()) {
        Some(f) => f,
        None => return json!({ "ok": false, "error": "内置预置包结构损坏" }),
    };
    let r = (|| -> Result<i64, String> {
        std::fs::create_dir_all(root.join("agents")).map_err(|e| e.to_string())?;
        std::fs::create_dir_all(root.join("skills")).map_err(|e| e.to_string())?;
        let readme_path = root.join("README.md");
        if !readme_path.exists() {
            std::fs::write(&readme_path, readme).map_err(|e| e.to_string())?;
        }
        // 逐文件「已存在即跳过」——用户改过的文件永远不被覆盖（与 Electron 同口径）
        let mut seeded: i64 = 0;
        for (rel, content) in files {
            let abs = match safe_join(&root, rel) {
                Some(a) => a,
                None => continue,
            };
            if abs.exists() {
                continue;
            }
            if let Some(dir) = abs.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            std::fs::write(&abs, content.as_str().unwrap_or(""))
                .map_err(|e| format!("{}: {}", rel, e))?;
            seeded += 1;
        }
        Ok(seeded)
    })();
    match r {
        Ok(seeded) => json!({ "ok": true, "exists": true, "seeded": seeded }),
        Err(e) => json!({ "ok": false, "error": e }),
    }
}

// 设定卡「生成技能」写侧：落 glean-ai/skills/<名>/SKILL.md，同名不覆盖（错误码逐字对齐）
#[tauri::command]
pub fn ai_agents_skill_write(app: AppHandle, args: Vec<Value>) -> Value {
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let name = args.get(0).and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let text = args.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string();
    if name.is_empty() {
        return json!({ "ok": false, "code": 400, "error": "技能名不能为空" });
    }
    if name.contains("..") || name.contains('\\') || name.contains('/') {
        return json!({ "ok": false, "code": 403, "error": format!("技能名不合法：{}", name) });
    }
    let dir = Path::new(&path).join("glean-ai").join("skills").join(&name);
    let abs = dir.join("SKILL.md");
    if abs.exists() {
        return json!({ "ok": false, "code": "SKILL_EXISTS", "exists": true, "error": format!("同名技能已存在：{}（不覆盖）", name) });
    }
    if let Err(e) = std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(&abs, text)) {
        return json!({ "ok": false, "code": 500, "error": format!("写入失败：{}", e) });
    }
    json!({ "ok": true, "code": 0, "rel": format!("skills/{}/SKILL.md", name), "name": name })
}
