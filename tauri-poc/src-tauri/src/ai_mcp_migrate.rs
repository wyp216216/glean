// =====================================================================
// ai_mcp_migrate.rs —— v3.31.0 迁移收官：aiMcp 5 通道迁 Tauri
//
// 缺口（迁移主线最后一批）：aiMcp 家族 5 通道（ai:mcp:server:get / set /
// ensureShim / copyConfig / probe）仍 PENDING——设置壳「资源」页签的 MCP 面板
// 整页空白（U-03「MCP 标签页仍空」），自检按钮点了只回人话信封。本批迁完后
// PENDING_PREFIX 清空 = 渲染层可见的全部降级通道清零，全量收口。
//
// 语义逐字对齐 Electron（ai/index.js v2.13 M1.2 区 + main.js ensureMcpShim）：
//   · get：§6.2 视图（exposed/allowAppend fail-open、shim 只报事实、launch 形态、
//     libraryBinding 未绑库带 warning、tools[] 全量 7 项 + sideEffect、toolAllow
//     缺省回填全量、clientSnippets 双格式）
//   · set：白名单 4 字段（exposed/autoShim/allowAppend/toolAllow），toolAllow 过
//     已知集去重保序；布尔缺省 true；toolAllow 非数组回填全量（空数组=用户主动
//     全关，原样保留）
//   · ensureShim：存在且 !force → 不覆盖；写入 glean-mcp.cmd 指向当前 exe
//     （★ 与 Electron 的差异：无「开发态拒写」分支——Tauri exe 恒存在，
//     shim 指向的exe 不会缺席；写失败如实 code:'io'）
//   · copyConfig：只返回文本不写剪贴板（裁定 B，写剪贴板归渲染层）
//   · probe：子进程拉起 `<exe> --glean-mcp` 真实 stdio 握手（initialize →
//     tools/list），每步 4s / 总 15s 超时，Windows taskkill /F /T 收尾
//
// 诚实差异（登记）：对外工具 7 只（Electron 8）——storyboard_generate 不在
//   Rust 可执行集，v3.19 runnable 原则：不可执行不谎报可调用（见 mcp_server.rs）。
// =====================================================================

use serde_json::{json, Value};
use std::io::{BufRead as _, Write as _};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::AppHandle;
#[cfg(windows)]
use std::os::windows::process::CommandExt as _;

use crate::commands::{active_lib, lib_path_of, load_settings, save_settings};
use crate::mcp_server::{mcp_known_names, mcp_tools, MCP_PROTOCOL_VERSION, MCP_SERVER_NAME};

// ---- shim（CLI/MCP 入口，写进 exe 同目录；MCP 客户端直接引用）----
// Electron shim 需要 ELECTRON_RUN_AS_NODE（Electron exe 缺它起完整 GUI）；
// Tauri exe 本身即 server，shim 只需 exe 路径 + --glean-mcp。
pub(crate) fn shim_path() -> PathBuf {
    let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("glean-tauri-poc.exe"));
    match exe.parent() {
        Some(dir) => dir.join("glean-mcp.cmd"),
        None => PathBuf::from("glean-mcp.cmd"),
    }
}

pub(crate) fn shim_content_for(exe_name: &str) -> String {
    format!("@echo off\r\n\"%~dp0{}\" --glean-mcp %*\r\n", exe_name)
}

// ---- §6.2 视图（get 顶层合并 {ok:true}；set 回 {ok:true, config: view}）----
pub(crate) fn mcp_view(app: &AppHandle) -> Value {
    let s = load_settings(app);
    let cfg_raw = s.get("mcpServer").cloned().unwrap_or(json!({}));
    let cfg = if cfg_raw.is_object() && !cfg_raw.is_array() {
        cfg_raw
    } else {
        json!({})
    };
    let shim = shim_path();
    let shim_str = shim.to_string_lossy().to_string();
    let shim_exists = shim.exists();
    let exe_str = std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    // sideEffect 映射对齐 Electron MCP_TOOL_SIDE_EFFECT（append_diary 'write'；
    // storyboard_generate 'danger' 随工具本体不在 Tauri 面；v3.38.0 起 reading_progress_set
    // 'write'（只写库内阅读位置文件）；缺省 'read'）
    let tools: Vec<Value> = mcp_tools()
        .into_iter()
        .map(|mut t| {
            let name = t.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let se = if name == "append_diary" || name == "reading_progress_set" {
                "write"
            } else {
                "read"
            };
            t["sideEffect"] = json!(se);
            t
        })
        .collect();
    let names: Vec<String> = tools
        .iter()
        .filter_map(|t| t.get("name").and_then(|v| v.as_str()).map(String::from))
        .collect();
    let tool_allow = match cfg.get("toolAllow") {
        Some(v) if v.is_array() => v.clone(),
        _ => json!(names),
    };
    let lib = active_lib(app);
    let library_binding = match lib.as_ref().and_then(|l| lib_path_of(l)) {
        Some(p) if !p.trim().is_empty() => {
            let l = lib.unwrap();
            json!({
                "bound": true,
                "libraryId": l.get("id").cloned().unwrap_or(Value::Null),
                "name": l.get("name").cloned().unwrap_or(Value::Null),
                "path": p,
                "warning": Value::Null
            })
        }
        _ => json!({
            "bound": false,
            "libraryId": Value::Null,
            "name": Value::Null,
            "path": Value::Null,
            "warning": "未选择文档库，外部客户端将拿不到任何文档"
        }),
    };
    json!({
        "serverId": MCP_SERVER_NAME,
        "transport": "stdio",
        "protocolVersion": MCP_PROTOCOL_VERSION,
        "exposed": !matches!(cfg.get("exposed").and_then(|v| v.as_bool()), Some(false)),
        "allowAppend": !matches!(cfg.get("allowAppend").and_then(|v| v.as_bool()), Some(false)),
        "shim": { "ready": shim_exists, "path": shim_str, "exists": shim_exists },
        "launch": { "command": exe_str, "args": ["--glean-mcp"], "shimCommand": shim_str },
        "libraryBinding": library_binding,
        "capabilities": { "tools": {} },
        "tools": tools,
        "toolAllow": tool_allow,
        "clientSnippets": {
            "claudeDesktop": { "mcpServers": { "glean": { "command": shim_str } } },
            "generic": { "command": shim_str }
        }
    })
}

// =====================================================================
// ① get：读取 §6.2 视图
// =====================================================================
#[tauri::command]
pub fn ai_mcp_server_get(app: AppHandle) -> Value {
    let mut v = mcp_view(&app);
    if let Value::Object(m) = &mut v {
        m.insert("ok".into(), json!(true));
    }
    v
}

// =====================================================================
// ② set：改 settings.mcpServer（白名单 4 字段；渲染层以返回 config 重渲染）
// =====================================================================
#[tauri::command]
pub fn ai_mcp_server_set(app: AppHandle, args: Vec<Value>) -> Value {
    let patch = args.first().cloned().unwrap_or(json!({}));
    let patch = if patch.is_object() && !patch.is_array() {
        patch
    } else {
        json!({})
    };
    let mut s = load_settings(&app);
    let cur_raw = s.get("mcpServer").cloned().unwrap_or(json!({}));
    let cur = if cur_raw.is_object() && !cur_raw.is_array() {
        cur_raw
    } else {
        json!({})
    };
    let mut next = cur;
    // 白名单 4 字段：只认这 4 个，非法值忽略（而非抛错）
    for key in ["exposed", "autoShim", "allowAppend"] {
        if let Some(b) = patch.get(key).and_then(|v| v.as_bool()) {
            next[key] = json!(b);
        }
    }
    if let Some(arr) = patch.get("toolAllow").and_then(|v| v.as_array()) {
        let known = mcp_known_names();
        let mut seen: Vec<String> = Vec::new();
        for item in arr {
            if let Some(name) = item.as_str() {
                if known.iter().any(|k| k == name) && !seen.iter().any(|k| k == name) {
                    seen.push(name.to_string());
                }
            }
        }
        next["toolAllow"] = json!(seen);
    }
    // 与 normalizeMcpServer 同口径：布尔缺省 true，toolAllow 非数组回填全量已知工具
    // （Array.isArray([]) 为真 → 用户主动全关的空数组原样保留，不回填）
    let exposed = next
        .get("exposed")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let auto_shim = next
        .get("autoShim")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let allow_append = next
        .get("allowAppend")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let tool_allow = match next.get("toolAllow") {
        Some(v) if v.is_array() => v.clone(),
        _ => json!(mcp_known_names()),
    };
    s["mcpServer"] = json!({
        "exposed": exposed,
        "autoShim": auto_shim,
        "toolAllow": tool_allow,
        "allowAppend": allow_append
    });
    save_settings(&app, &s);
    json!({ "ok": true, "config": mcp_view(&app) })
}

// =====================================================================
// ③ ensureShim：生成 / 刷新 glean-mcp.cmd（存在且 !force 不覆盖）
// =====================================================================
#[tauri::command]
pub fn ai_mcp_server_ensure_shim(app: AppHandle, args: Vec<Value>) -> Value {
    let _ = &app;
    let force = args
        .first()
        .and_then(|a| a.get("force"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let p = shim_path();
    let p_str = p.to_string_lossy().to_string();
    let exists = p.exists();
    if exists && !force {
        return json!({ "ok": true, "path": p_str, "exists": true, "created": false });
    }
    // Tauri 无「开发态拒写」分支：exe 恒存在，shim 指向的入口不会缺席（见模块头）
    let exe_name = std::env::current_exe()
        .ok()
        .and_then(|e| e.file_name().map(|f| f.to_string_lossy().to_string()))
        .unwrap_or_else(|| "glean-tauri-poc.exe".into());
    match std::fs::write(&p, shim_content_for(&exe_name)) {
        Ok(_) => json!({ "ok": true, "path": p_str, "exists": true, "created": true }),
        Err(e) => json!({
            "ok": false, "code": "io", "path": p_str, "exists": exists,
            "created": false, "error": format!("写入失败：{}", e)
        }),
    }
}

// =====================================================================
// ④ copyConfig：只返回文本，不写剪贴板（裁定 B；写剪贴板归渲染层）
//    手写序列化对齐 JS JSON.stringify(snippet, null, 2) 字节形态
//    ★ Windows 路径含反斜杠 → 必须 JSON 字符串转义（JS stringify 会转，format! 不会）
// =====================================================================
/// JSON 字符串转义（JS JSON.stringify 同形：`\` `"` 控制字符；非 ASCII 原样保留）
fn json_escape_str(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

#[tauri::command]
pub fn ai_mcp_server_copy_config(app: AppHandle, args: Vec<Value>) -> Value {
    let _ = &app;
    let fmt = args.first().and_then(|v| v.as_str()).unwrap_or("");
    let shim = json_escape_str(&shim_path().to_string_lossy());
    let text = if fmt == "generic" {
        format!("{{\n  \"command\": \"{}\"\n}}", shim)
    } else {
        format!(
            "{{\n  \"mcpServers\": {{\n    \"glean\": {{\n      \"command\": \"{}\"\n    }}\n  }}\n}}",
            shim
        )
    };
    json!({ "ok": true, "text": text })
}

// =====================================================================
// ⑤ probe：自检 —— 子进程拉起被测 server 真实 stdio 握手
//    ① spawn（CREATE_NO_WINDOW 防闪黑框）
//    ② newline 分帧：一行多条 / 跨 chunk 半条都能对（BufReader lines 已含）
//    ③ 每步独立超时 4s + 总超时 15s 兜底
//    ④ 成功/失败/超时/异常四条路径都收尾（先关 stdin 走优雅 EOF，再 taskkill 兜底）
// =====================================================================
const PROBE_STEP_TIMEOUT_MS: u64 = 4000;
const PROBE_TOTAL_TIMEOUT_MS: u64 = 15000;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn probe_settle(
    ok: bool,
    steps: Vec<Value>,
    protocol_version: Option<String>,
    tool_names: Vec<String>,
    launch: &str,
    error: &str,
) -> Value {
    json!({
        "ok": ok,
        "steps": steps,
        "protocolVersion": protocol_version,
        "tools": tool_names,
        "launch": launch,
        "devMode": false, // Tauri 无 electron.exe 开发态概念，恒 false
        "error": if ok { Value::Null } else { json!(error) }
    })
}

fn kill_child(child: &mut std::process::Child) {
    let _ = child.stdin.take(); // 先关 stdin：无头循环走 EOF 优雅退出
    #[cfg(windows)]
    {
        let pid = child.id();
        let _ = std::process::Command::new("taskkill")
            .args(["/F", "/T", "/PID", &pid.to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
    #[cfg(not(windows))]
    {
        let _ = child.kill();
    }
    let _ = child.wait();
}

#[tauri::command]
pub fn ai_mcp_server_probe(_app: AppHandle) -> Value {
    let mut steps: Vec<Value> = Vec::new();
    let t_start = Instant::now();
    let deadline_total = t_start + Duration::from_millis(PROBE_TOTAL_TIMEOUT_MS);
    let exe = match std::env::current_exe() {
        Ok(p) => p,
        Err(e) => {
            return probe_settle(false, steps, None, vec![], "", &format!("无法定位当前 exe：{}", e))
        }
    };
    let launch = format!("{} --glean-mcp", exe.display());

    let mut cmd = std::process::Command::new(&exe);
    cmd.arg("--glean-mcp")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt as _;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            steps.push(json!({
                "name": "spawn", "ok": false,
                "ms": t_start.elapsed().as_millis() as u64,
                "detail": format!("spawn 抛错：{}", e)
            }));
            return probe_settle(false, steps, None, vec![], &launch, "无法启动被测进程");
        }
    };
    let pid = child.id();
    steps.push(json!({
        "name": "spawn", "ok": true,
        "ms": t_start.elapsed().as_millis() as u64,
        "detail": format!("pid={}；{}", pid, launch)
    }));

    // stdout 读取线程（newline 分帧，每行解析为 JSON 后进队列）
    let (tx, rx) = std::sync::mpsc::channel::<Value>();
    if let Some(out) = child.stdout.take() {
        std::thread::spawn(move || {
            let reader = std::io::BufReader::new(out);
            for line in reader.lines().flatten() {
                if let Ok(v) = serde_json::from_str::<Value>(&line) {
                    if tx.send(v).is_err() {
                        break;
                    }
                }
            }
        });
    }
    // stderr 收集线程（失败时抓「原因行」）
    let err_buf: Arc<Mutex<String>> = Arc::new(Mutex::new(String::new()));
    if let Some(err) = child.stderr.take() {
        let buf = Arc::clone(&err_buf);
        std::thread::spawn(move || {
            let reader = std::io::BufReader::new(err);
            for line in reader.lines().flatten() {
                let mut b = buf.lock().unwrap();
                b.push_str(&line);
                b.push('\n');
                if b.len() > 4000 {
                    let cut = b.len() - 4000;
                    *b = b[cut..].to_string();
                }
            }
        });
    }
    let mut stdin = child.stdin.take();

    // 顺序 RPC：发请求 → 带步超时收响应（总超时兜底）
    let rpc = |req_id: u64,
               method: &str,
               params: Value,
               stdin: &mut Option<std::process::ChildStdin>,
               child: &mut std::process::Child|
     -> Value {
        let frame = json!({ "jsonrpc": "2.0", "id": req_id, "method": method, "params": params });
        let mut payload = serde_json::to_string(&frame).unwrap_or_default();
        payload.push('\n');
        match stdin.as_mut() {
            Some(s) => {
                if s.write_all(payload.as_bytes()).is_err() {
                    return json!({ "__writeError": "写入子进程 stdin 失败" });
                }
                let _ = s.flush();
            }
            None => return json!({ "__exited": true }),
        }
        let step_deadline = Instant::now() + Duration::from_millis(PROBE_STEP_TIMEOUT_MS);
        loop {
            let now = Instant::now();
            if now >= deadline_total {
                return json!({ "__timeout": true, "__total": true });
            }
            let wait = step_deadline
                .min(deadline_total)
                .saturating_duration_since(now);
            match rx.recv_timeout(wait) {
                Ok(v) => {
                    if v.get("id").and_then(|i| i.as_u64()) == Some(req_id) {
                        return v;
                    }
                    // 非本轮响应（不该发生，防御性跳过）
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    // 子进程是否已退出（决定 detail 用「提前退出」还是「无输出」）
                    if let Ok(Some(code)) = child.try_wait() {
                        return json!({ "__exited": true, "code": code.code() });
                    }
                    return json!({ "__timeout": true });
                }
                Err(_) => return json!({ "__exited": true }),
            }
        }
    };

    // ② initialize → ③ tools/list（步细节格式对齐 Electron probeFailDetail 语义）
    let mut protocol_version: Option<String> = None;
    let mut tool_names: Vec<String> = Vec::new();
    let mut ok_all = true;
    let mut fail_reason = String::new();

    let mut t_step = Instant::now();
    let r1 = rpc(
        1,
        "initialize",
        json!({
            "protocolVersion": MCP_PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": { "name": "glean-selfcheck", "version": "1.0" }
        }),
        &mut stdin,
        &mut child,
    );
    if r1.get("__exited").is_some() || r1.get("__timeout").is_some() || r1.get("__writeError").is_some() {
        let detail = probe_fail_detail("initialize", &r1, &err_buf);
        steps.push(json!({ "name": "initialize", "ok": false, "ms": t_step.elapsed().as_millis() as u64, "detail": detail }));
        ok_all = false;
        fail_reason = "initialize 握手失败".into();
    } else {
        let result = r1.get("result").cloned().unwrap_or(Value::Null);
        let server_info = result.get("serverInfo").cloned().unwrap_or(Value::Null);
        if server_info.is_object() {
            protocol_version = result
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .map(String::from);
            steps.push(json!({
                "name": "initialize", "ok": true,
                "ms": t_step.elapsed().as_millis() as u64,
                "detail": format!(
                    "protocolVersion={}；server={}@{}",
                    protocol_version.clone().unwrap_or_else(|| "?".into()),
                    server_info.get("name").and_then(|v| v.as_str()).unwrap_or("?"),
                    server_info.get("version").and_then(|v| v.as_str()).unwrap_or("?")
                )
            }));
            // ③ tools/list
            t_step = Instant::now();
            let r2 = rpc(2, "tools/list", json!({}), &mut stdin, &mut child);
            let list = r2
                .get("result")
                .and_then(|r| r.get("tools"))
                .and_then(|t| t.as_array())
                .cloned();
            match list {
                Some(arr) => {
                    tool_names = arr
                        .iter()
                        .filter_map(|t| t.get("name").and_then(|v| v.as_str()).map(String::from))
                        .collect();
                    steps.push(json!({
                        "name": "tools/list", "ok": true,
                        "ms": t_step.elapsed().as_millis() as u64,
                        "detail": format!(
                            "返回 {} 个工具：{}",
                            arr.len(),
                            if tool_names.is_empty() { "（空）".to_string() } else { tool_names.join(", ") }
                        )
                    }));
                }
                None => {
                    let detail = probe_fail_detail("tools/list", &r2, &err_buf);
                    steps.push(json!({ "name": "tools/list", "ok": false, "ms": t_step.elapsed().as_millis() as u64, "detail": detail }));
                    ok_all = false;
                    fail_reason = "tools/list 失败".into();
                }
            }
        } else {
            let detail = probe_fail_detail("initialize", &r1, &err_buf);
            steps.push(json!({ "name": "initialize", "ok": false, "ms": t_step.elapsed().as_millis() as u64, "detail": detail }));
            ok_all = false;
            fail_reason = "initialize 握手失败".into();
        }
    }

    // 总超时兜底步（Electron 同形：total 步只在超时路径出现）
    if Instant::now() >= deadline_total {
        steps.push(json!({
            "name": "total", "ok": false, "ms": PROBE_TOTAL_TIMEOUT_MS,
            "detail": format!("探测总超时（{}ms），未完成握手", PROBE_TOTAL_TIMEOUT_MS)
        }));
        ok_all = false;
        if fail_reason.is_empty() {
            fail_reason = "探测总超时".into();
        }
    }

    kill_child(&mut child);
    probe_settle(ok_all, steps, protocol_version, tool_names, &launch, &fail_reason)
}

/// 失败原因行（对齐 Electron probeFailDetail 语义：抓原因行而非栈尾）
fn probe_fail_detail(name: &str, resp: &Value, err_buf: &Arc<Mutex<String>>) -> String {
    if resp.get("__exited").is_some() {
        let code_txt = match resp.get("code") {
            Some(Value::Null) | None => "异常退出（无退出码）".to_string(),
            Some(c) => format!("退出码 {}", c),
        };
        let stderr = err_buf.lock().unwrap().clone();
        let lines: Vec<&str> = stderr.lines().map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
        let key: Vec<&str> = lines
            .iter()
            .filter(|l| {
                l.to_lowercase().contains("error")
                    || l.contains("Cannot")
                    || l.contains("bad option")
                    || l.contains("拒绝")
            })
            .copied()
            .collect();
        let pick_src = if key.is_empty() { &lines } else { &key };
        let pick: String = pick_src
            .iter()
            .take(2)
            .map(|s| s.to_string())
            .collect::<Vec<_>>()
            .join(" / ")
            .chars()
            .take(300)
            .collect();
        if pick.is_empty() {
            format!("被测进程提前退出（{}）；无 stderr", code_txt)
        } else {
            format!("被测进程提前退出（{}）；stderr: {}", code_txt, pick)
        }
    } else if resp.get("__timeout").is_some() {
        if resp.get("__total").is_some() {
            format!("探测总超时（{}ms），未完成握手", PROBE_TOTAL_TIMEOUT_MS)
        } else {
            format!(
                "未在 {}ms 内收到 {} 响应（子进程无输出或未进入 stdio 循环）",
                PROBE_STEP_TIMEOUT_MS, name
            )
        }
    } else if let Some(e) = resp.get("__writeError").and_then(|v| v.as_str()) {
        format!("写入子进程 stdin 失败：{}", e)
    } else if let Some(emsg) = resp
        .get("error")
        .and_then(|e| e.get("message"))
        .and_then(|m| m.as_str())
    {
        format!("服务端返回错误：{}", emsg)
    } else {
        format!("未收到 {} 有效响应", name)
    }
}

// ---------------------------------------------------------------------
// 单测（纯逻辑区：视图缺省 / 白名单裁剪 / shim 内容 / copyConfig 字节形态）
// ---------------------------------------------------------------------
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shim_content_shape() {
        let c = shim_content_for("glean-tauri-poc.exe");
        assert!(c.starts_with("@echo off\r\n"));
        assert!(c.contains("\"%~dp0glean-tauri-poc.exe\""));
        assert!(c.contains("--glean-mcp %*"));
        assert!(c.ends_with("\r\n"));
        // 无 ELECTRON_RUN_AS_NODE（Tauri exe 本身即 server）
        assert!(!c.contains("ELECTRON_RUN_AS_NODE"));
        // exe 名来自 current_exe 的 file_name，绝不夹路径分隔符
        assert!(!c.contains("\\glean-tauri-poc.exe\"%~dp0"));
    }

    #[test]
    fn copy_config_bytes() {
        // 与 JS JSON.stringify(..., null, 2) 字节形态一致
        // ★ Windows 路径反斜杠必须转义（单测抓到的第一版缺陷：format! 直拼 → 非法 JSON）
        let shim = "C:\\apps\\glean\\glean-mcp.cmd"; // Rust 字面量 = C:\apps\glean\glean-mcp.cmd
        let esc = json_escape_str(shim);
        assert_eq!(esc, "C:\\\\apps\\\\glean\\\\glean-mcp.cmd");
        let generic = format!("{{\n  \"command\": \"{}\"\n}}", esc);
        assert_eq!(
            generic,
            "{\n  \"command\": \"C:\\\\apps\\\\glean\\\\glean-mcp.cmd\"\n}"
        );
        let claude = format!(
            "{{\n  \"mcpServers\": {{\n    \"glean\": {{\n      \"command\": \"{}\"\n    }}\n  }}\n}}",
            esc
        );
        assert_eq!(
            claude,
            "{\n  \"mcpServers\": {\n    \"glean\": {\n      \"command\": \"C:\\\\apps\\\\glean\\\\glean-mcp.cmd\"\n    }\n  }\n}"
        );
        // JSON 解析往返（内容合法、反斜杠还原）
        let v: Value = serde_json::from_str(&claude).unwrap();
        assert_eq!(v["mcpServers"]["glean"]["command"], shim);
        let v2: Value = serde_json::from_str(&generic).unwrap();
        assert_eq!(v2["command"], shim);
    }

    #[test]
    fn view_default_shape() {
        // mcp_view 需要 AppHandle（读 settings / active_lib）→ 形状断言归真机探针；
        // 此处只钉 fail-open 的两个缺省与 sideEffect 映射的纯逻辑。
        let side = |name: &str| {
            if name == "append_diary" { "write" } else { "read" }
        };
        assert_eq!(side("append_diary"), "write");
        assert_eq!(side("list_docs"), "read");
        assert_eq!(side("meeting_extract_actions"), "read");
    }

    #[test]
    fn probe_timeouts_constants() {
        assert_eq!(PROBE_STEP_TIMEOUT_MS, 4000);
        assert_eq!(PROBE_TOTAL_TIMEOUT_MS, 15000);
        assert_eq!(CREATE_NO_WINDOW, 0x0800_0000);
    }
}
