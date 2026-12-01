// =====================================================================
// sync_migrate.rs —— v3.27.0 第五批·上：同步配置面 + 凭据保险箱 6 通道迁 Tauri
//
// 背景（迁移账本第五批起手）：
//   桥 PENDING 剩 aiMcp / sync 家族 11 / uploadImage 2 / scene 2 / MCP server 5。
//   sync 家族 2686 行（11 文件）一轮吞不下，按依赖切三片：
//     ① 本批：config.json 读写校验 + 凭据保险箱（6 通道，纯本地零网络）
//     ② 下批：test / now / status / history（git 引擎 1646 行 + rest 层）
//     ③ 再下：uploadImage 2（imageRepo 槽 + 凭据解密，依赖本批 vault）
//
// 对位 Electron（sync/config.js + sync/vault.js + sync/errors.js，逐字平移）：
//   getSyncConfig      → sync:config:get   读配置（v1→v2 迁移 / version>2 只读保护）
//   setSyncConfig      → sync:config:set   白名单补丁（imageRepo/syncBindings/proxy，auth 拒）
//   setSyncToken       → sync:token:set    Token 加密落盘（DPAPI，明文绝不落盘）
//   clearSyncToken     → sync:token:clear  清 Token 节
//   setSyncPassword    → sync:password:set Gitee 账密（要求 gitee 令牌已存在 1002）
//   clearSyncPassword  → sync:password:clear 清账密节
//
// 凭据红线（与 Electron safeStorage 同级）：
//   · 加密组件不可用 → 1004 拒存，绝不降级明文
//   · 明文凭据只在函数作用域存活，绝不落盘、绝不回传渲染层（publicConfig 只出 hasXxx/tail）
//   · DPAPI blob 即 Electron 密文同格式（base64）——同机 Electron/Tauri 配置互读，
//     解密失败走 1005 自动清节（后续引擎批落地的 getToken 路径）
//   · tokenAlgo：Windows=DPAPI 等价 safeStorage（与 Electron 配置文件 schema 完全兼容）；
//     移动端=AES-256-GCM 标 'aesgcm'（ai_migrate::key_algo 同口径）
//
// 明文防呆（config.js §3.2）：
//   以 ghp_/gho_/github_pat_ 开头的值一律视为明文拒绝写入——DPAPI 密文 base64
//   首字符恒为 'A'（DPAPI blob 首字节固定 0x01），不可能误命中。
//
// 命名：sync_config_get/set 已被 v3.13.0 局域网随身同步占用，本批用 gitsync_ 前缀。
// =====================================================================

use regex::Regex;
use serde_json::{json, Map, Value};
use std::path::Path;
use tauri::AppHandle;

use crate::ai_migrate::{dpapi_protect, key_algo};
use crate::commands::{config_dir, load_settings};

// ---- 统一响应信封（与 Electron sync/index.js ok/fail 同形）----
fn ok(data: Value) -> Value {
    json!({ "ok": true, "code": 0, "message": "成功", "data": data })
}
fn fail(code: i64, msg: &str) -> Value {
    json!({ "ok": false, "code": code, "message": msg, "data": Value::Null })
}
// 错误码（对齐 sync/errors.js E 表，本批用到的）
const E_PARAM: i64 = 1001;
const E_NOT_CONFIGURED: i64 = 1002;
const E_NO_SAFE_STORAGE: i64 = 1004;
const E_NO_GIT_CLI: i64 = 1007;
const E_UNKNOWN: i64 = 9001;

const CONFIG_NAME: &str = "sync-config.json";
// sync/state STATE_NAME 留给 status/history 批

// §10.2 平台与认证模式闭集
const PLATFORMS: [&str; 2] = ["github", "gitee"];
const AUTH_MODES: [&str; 3] = ["token", "password", "ssh"];

// 明文 Token 形态（config.js PLAIN_TOKEN_RE，跨源逐字）
pub(crate) const PLAIN_TOKEN_PREFIXES: [&str; 3] = ["ghp_", "gho_", "github_pat_"];

// ---------------------------------------------------------------------
// sync-config.json 纯逻辑（config.js 逐字平移；路径由调用方注入便于单测）
// ---------------------------------------------------------------------

pub(crate) fn default_config() -> Value {
    json!({
        "version": 2,
        "updatedAt": Value::Null,
        "auth": { "github": Value::Null, "gitee": Value::Null },
        "imageRepo": {
            "platform": "github",
            "enabled": false,
            "owner": "",
            "repo": "",
            "branch": "main",
            "pathPrefix": "",
            "customDomain": "",
            "cdnPrefix": ""
        },
        "syncBindings": {},
        "proxy": ""
    })
}

fn blank_platform_auth() -> Value {
    json!({
        "username": "", "tokenEncrypted": "", "tokenAlgo": "safeStorage",
        "tokenTail": "", "savedAt": ""
    })
}

// §10.1 v1 → v2 迁移（读到旧版本自动升级）
pub(crate) fn migrate_to_v2(parsed: &Value) -> Value {
    if !parsed.is_object() || parsed.get("version").and_then(|v| v.as_i64()) != Some(1) {
        return parsed.clone();
    }
    let mut v2 = default_config();
    if let Some(u) = parsed.get("updatedAt").and_then(|v| v.as_str()) {
        if !u.is_empty() {
            v2["updatedAt"] = json!(u);
        }
    }
    if let Some(p) = parsed.get("proxy").and_then(|v| v.as_str()) {
        if !p.is_empty() {
            v2["proxy"] = json!(p);
        }
    }
    if let Some(auth) = parsed.get("auth").filter(|a| a.is_object()) {
        let mut gh = blank_platform_auth();
        if let Some(m) = auth.as_object() {
            for (k, v) in m {
                gh[k] = v.clone();
            }
        }
        v2["auth"]["github"] = gh;
    }
    if let Some(img) = parsed.get("imageRepo").filter(|i| i.is_object()) {
        if let Some(m) = img.as_object() {
            for (k, v) in m {
                v2["imageRepo"][k] = v.clone();
            }
        }
        v2["imageRepo"]["platform"] = json!("github");
    }
    if let Some(sb) = parsed.get("syncBindings").filter(|s| s.is_object()) {
        if let Some(m) = sb.as_object() {
            for (k, v) in m {
                let mut b = v.clone();
                b["platform"] = json!("github");
                b["authMode"] = json!("token");
                v2["syncBindings"][k] = b;
            }
        }
    }
    v2
}

// GitHub 用户名/仓库名：^[A-Za-z\d](?:[A-Za-z\d-]{0,37}[A-Za-z\d])?$
pub(crate) fn is_github_name(v: &str) -> bool {
    let r = Regex::new(r"^[A-Za-z\d](?:[A-Za-z\d-]{0,37}[A-Za-z\d])?$").unwrap();
    r.is_match(v)
}

// v3.28.1：Gitee 登录名 = 个性地址（字母数字_-）或邮箱形态（a@b.c 逐段）——
//   「保存密码」允许填邮箱登录名（UI 占位符即如此），不能用 GitHub 用户名规则拒之门外。
pub(crate) fn is_gitee_user(v: &str) -> bool {
    let r = Regex::new(r"^[A-Za-z\d_-]+([.@][A-Za-z\d_-]+)*$").unwrap();
    v.len() <= 100 && r.is_match(v)
}

pub(crate) fn is_plain_token(v: &str) -> bool {
    PLAIN_TOKEN_PREFIXES.iter().any(|p| v.starts_with(p))
}

fn err1001(msg: impl Into<String>) -> (i64, String) {
    (E_PARAM, msg.into())
}

fn check_github_name(v: &str, label: &str) -> Result<(), (i64, String)> {
    if !is_github_name(v) {
        return Err(err1001(format!("{} 不是合法的 GitHub 用户名/仓库名", label)));
    }
    Ok(())
}

fn check_gitee_user(v: &str, label: &str) -> Result<(), (i64, String)> {
    if !is_gitee_user(v) {
        return Err(err1001(format!("{} 不是合法的 Gitee 用户名/邮箱", label)));
    }
    Ok(())
}

// git ref 规则简化版（§3.2：禁空格、..、~、^、:、\ 等）
fn check_branch(v: &str, label: &str) -> Result<(), (i64, String)> {
    if v.is_empty() {
        return Err(err1001(format!("{} 分支名不能为空", label)));
    }
    let bad = Regex::new(r"[\s~^:?*\[\]\\]").unwrap();
    if bad.is_match(v) || v.contains("..") || v.starts_with('-') || v == "@" || v.ends_with(".lock") {
        return Err(err1001(format!("{} 分支名不合法", label)));
    }
    Ok(())
}

// 相对路径清洗：剥空段，禁 .. 与非法字符，防越界写仓库任意路径
pub(crate) fn clean_path_prefix(v: &str) -> Result<String, (i64, String)> {
    if v.is_empty() {
        return Ok(String::new());
    }
    let bad = Regex::new(r#"[\\:*?\"<>|]"#).unwrap();
    let mut segs: Vec<&str> = Vec::new();
    for s in v.split('/') {
        let s = s.trim();
        if s.is_empty() {
            continue;
        }
        if s == "." || s == ".." || bad.is_match(s) {
            return Err(err1001(format!("pathPrefix 含不合法路径段：{}", s)));
        }
        segs.push(s);
    }
    Ok(segs.join("/"))
}

fn check_https_url(v: &str, label: &str) -> Result<(), (i64, String)> {
    if !v.is_empty() {
        let r = Regex::new(r"^https://[\w.-]+(:\d+)?(/[\w\-./]*)?$").unwrap();
        if !r.is_match(v) {
            return Err(err1001(format!("{} 必须是 https:// 开头的地址", label)));
        }
    }
    Ok(())
}

fn check_proxy(v: &str) -> Result<(), (i64, String)> {
    if !v.is_empty() {
        let r = Regex::new(r"^https?://[\w.\-\[\]]+(:\d+)?$").unwrap();
        if !r.is_match(v) {
            return Err(err1001("proxy 必须为空（跟随系统）或 http(s)://host:port 格式"));
        }
    }
    Ok(())
}

// 校验单平台凭据节（github/gitee 通用；§10.1）
fn validate_platform_auth(a: &Value, label: &str, is_gitee: bool) -> Result<(), (i64, String)> {
    if a.is_null() {
        return Ok(());
    }
    let m = match a.as_object() {
        Some(m) => m,
        None => return Err(err1001(format!("{} 必须是对象或 null", label))),
    };
    if let Some(algo) = m.get("tokenAlgo").and_then(|v| v.as_str()) {
        if algo != "safeStorage" && algo != "aesgcm" {
            return Err(err1001(format!("{}.tokenAlgo 仅支持 safeStorage", label)));
        }
    }
    if let Some(u) = m.get("username").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        // v3.28.1：按平台分流——GitHub 用户名走 GitHub 规则，Gitee 用户名/邮箱走 Gitee 规则
        if is_gitee {
            check_gitee_user(u, &format!("{}.username", label))?;
        } else {
            check_github_name(u, &format!("{}.username", label))?;
        }
    }
    if let Some(t) = m.get("tokenEncrypted").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        if is_plain_token(t) {
            return Err(err1001("检测到明文 Token，禁止直接写入配置（请在「同步设置」中粘贴）"));
        }
        let b64 = Regex::new(r"^[A-Za-z\d+/=\r\n]+$").unwrap();
        if !b64.is_match(t) {
            return Err(err1001(format!("{}.tokenEncrypted 不是合法 base64", label)));
        }
    }
    if let Some(t) = m.get("tokenTail").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        let r = Regex::new(r"^[A-Za-z\d_]{4}$").unwrap();
        if !r.is_match(t) {
            return Err(err1001(format!("{}.tokenTail 必须是 4 位字母/数字/下划线", label)));
        }
    }
    if is_gitee {
        if let Some(algo) = m.get("passwordAlgo").and_then(|v| v.as_str()) {
            if algo != "safeStorage" && algo != "aesgcm" {
                return Err(err1001(format!("{}.passwordAlgo 仅支持 safeStorage", label)));
            }
        }
        if let Some(p) = m.get("passwordEncrypted").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
            if is_plain_token(p) {
                return Err(err1001("检测到明文密码形态异常，禁止直接写入配置"));
            }
            let b64 = Regex::new(r"^[A-Za-z\d+/=\r\n]+$").unwrap();
            if !b64.is_match(p) {
                return Err(err1001(format!("{}.passwordEncrypted 不是合法 base64", label)));
            }
        }
        if let Some(p) = m.get("passwordTail").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
            let r = Regex::new(r"^[A-Za-z\d_!@#$%^&*]{2}$").unwrap();
            if !r.is_match(p) {
                return Err(err1001(format!("{}.passwordTail 必须是 2 位展示字符", label)));
            }
        }
    }
    Ok(())
}

// 校验完整配置（写入前必过；读取时宽容，写入时严格）
// has_git_cli：§10.2 ssh 模式需要系统 git——保存路径必须传探测结果；None 跳过该检查（读取容错）
pub(crate) fn validate_config(cfg: &Value, has_git_cli: Option<bool>) -> Result<(), (i64, String)> {
    let m = match cfg.as_object() {
        Some(m) if !cfg.is_array() => m,
        _ => return Err(err1001("配置必须是对象")),
    };
    if m.get("version").and_then(|v| v.as_i64()) != Some(2) {
        return Err(err1001("仅支持 version=2 的配置（v1 会在读取时自动迁移）"));
    }
    match m.get("auth") {
        None | Some(Value::Null) => {}
        Some(a) if a.is_object() => {
            validate_platform_auth(a.get("github").unwrap_or(&Value::Null), "auth.github", false)?;
            validate_platform_auth(a.get("gitee").unwrap_or(&Value::Null), "auth.gitee", true)?;
        }
        Some(_) => return Err(err1001("auth 必须是对象")),
    }
    match m.get("imageRepo") {
        None | Some(Value::Null) => {}
        Some(img) if img.is_object() => {
            if let Some(p) = img.get("platform").and_then(|v| v.as_str()) {
                if !PLATFORMS.contains(&p) {
                    return Err(err1001("imageRepo.platform 仅支持 github | gitee"));
                }
            }
            let enabled = img.get("enabled").and_then(|v| v.as_bool()).unwrap_or(false);
            let owner = img.get("owner").and_then(|v| v.as_str()).unwrap_or("");
            let repo = img.get("repo").and_then(|v| v.as_str()).unwrap_or("");
            let branch = img.get("branch").and_then(|v| v.as_str()).unwrap_or("main");
            if enabled {
                check_github_name(owner, "imageRepo.owner")?;
                check_github_name(repo, "imageRepo.repo")?;
                check_branch(branch, "imageRepo.branch")?;
            } else {
                if !owner.is_empty() {
                    check_github_name(owner, "imageRepo.owner")?;
                }
                if !repo.is_empty() {
                    check_github_name(repo, "imageRepo.repo")?;
                }
                if branch != "main" && !branch.is_empty() {
                    check_branch(branch, "imageRepo.branch")?;
                }
            }
            // pathPrefix 清洗回写由 save_config_at / load_config_at 负责（此处只校验合法性）
            let prefix = img.get("pathPrefix").and_then(|v| v.as_str()).unwrap_or("");
            clean_path_prefix(prefix)?;
            check_https_url(img.get("customDomain").and_then(|v| v.as_str()).unwrap_or(""), "imageRepo.customDomain")?;
            check_https_url(img.get("cdnPrefix").and_then(|v| v.as_str()).unwrap_or(""), "imageRepo.cdnPrefix")?;
        }
        Some(_) => return Err(err1001("imageRepo 必须是对象")),
    }
    match m.get("syncBindings") {
        None | Some(Value::Null) => {}
        Some(sb) if sb.is_object() => {
            for (k, b) in sb.as_object().unwrap() {
                if !b.is_object() {
                    return Err(err1001(format!("syncBindings.{} 必须是对象", k)));
                }
                let platform = b.get("platform").and_then(|v| v.as_str()).unwrap_or("github");
                if !PLATFORMS.contains(&platform) {
                    return Err(err1001(format!("syncBindings.{}.platform 仅支持 github | gitee", k)));
                }
                let auth_mode = b.get("authMode").and_then(|v| v.as_str()).unwrap_or("token");
                if !AUTH_MODES.contains(&auth_mode) {
                    return Err(err1001(format!("syncBindings.{}.authMode 仅支持 token | password | ssh", k)));
                }
                if auth_mode == "password" && platform != "gitee" {
                    return Err(err1001("账号密码认证仅 Gitee 支持（GitHub 2021.08 起禁止账密 git 操作）"));
                }
                if auth_mode == "ssh" && has_git_cli == Some(false) {
                    return Err((E_NO_GIT_CLI, "系统未安装 git，无法启用 SSH 同步模式".to_string()));
                }
                let owner = b.get("owner").and_then(|v| v.as_str()).unwrap_or("");
                let repo = b.get("repo").and_then(|v| v.as_str()).unwrap_or("");
                let branch = b.get("branch").and_then(|v| v.as_str()).unwrap_or("main");
                check_github_name(owner, &format!("syncBindings.{}.owner", k))?;
                check_github_name(repo, &format!("syncBindings.{}.repo", k))?;
                if branch != "main" && !branch.is_empty() {
                    check_branch(branch, &format!("syncBindings.{}", k))?;
                }
            }
        }
        Some(_) => return Err(err1001("syncBindings 必须是对象")),
    }
    check_proxy(m.get("proxy").and_then(|v| v.as_str()).unwrap_or(""))?;
    Ok(())
}

// 读取配置：v1 → 自动迁移 v2（§10.1）；version>2 → 只读保护；损坏 → 默认
pub(crate) fn load_config_at(dir: &Path) -> (Value, bool) {
    let file = dir.join(CONFIG_NAME);
    if !file.exists() {
        return (default_config(), false);
    }
    let raw = match std::fs::read_to_string(&file) {
        Ok(s) => s,
        Err(_) => return (default_config(), false),
    };
    let parsed: Value = match serde_json::from_str(&raw) {
        Ok(v) => v,
        Err(_) => return (default_config(), false),
    };
    let ver = parsed.get("version").and_then(|v| v.as_f64()).unwrap_or(0.0);
    if parsed.is_object() && ver > 2.0 {
        let mut d = default_config();
        if let Some(m) = parsed.as_object() {
            for (k, v) in m {
                d[k] = v.clone();
            }
        }
        return (d, true);
    }
    let migrated = if ver == 1.0 { migrate_to_v2(&parsed) } else { parsed };
    let mut d = default_config();
    if let Some(m) = migrated.as_object() {
        for (k, v) in m {
            d[k] = v.clone();
        }
    }
    let mut auth = json!({ "github": Value::Null, "gitee": Value::Null });
    if let Some(a) = migrated.get("auth").filter(|a| a.is_object()) {
        for (k, v) in a.as_object().unwrap() {
            auth[k] = v.clone();
        }
    }
    d["auth"] = auth;
    let mut img = default_config()["imageRepo"].clone();
    if let Some(a) = migrated.get("imageRepo").filter(|i| i.is_object()) {
        for (k, v) in a.as_object().unwrap() {
            img[k] = v.clone();
        }
    }
    d["imageRepo"] = img;
    d["syncBindings"] = match migrated.get("syncBindings") {
        Some(s) if s.is_object() => s.clone(),
        _ => json!({}),
    };
    // 磁盘已有配置非法：宽容读入，写入时再拒
    // （pathPrefix 清洗随读取就地回写——Electron validateConfig 在 loadConfig 里同样就地改）
    let prefix = d.get("imageRepo").and_then(|i| i.get("pathPrefix")).and_then(|v| v.as_str()).unwrap_or("").to_string();
    if let Ok(cleaned) = clean_path_prefix(&prefix) {
        if cleaned != prefix {
            d["imageRepo"]["pathPrefix"] = json!(cleaned);
        }
    }
    let _ = validate_config(&d, None);
    (d, false)
}

fn atomic_write(file: &Path, obj: &Value) -> Result<(), String> {
    let tmp = file.with_extension("json.tmp");
    let body = serde_json::to_string_pretty(obj).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, body).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, file).map_err(|e| e.to_string())?;
    Ok(())
}

fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

// 保存配置：非法即拒（1001）；清洗 pathPrefix 后回写；ssh 模式保存路径须传探测结果
pub(crate) fn save_config_at(dir: &Path, config: &mut Value, has_git_cli: Option<bool>) -> Result<(), (i64, String)> {
    // pathPrefix 清洗回写（Electron validateConfig 内就地改 img.pathPrefix）
    if let Some(prefix) = config.get("imageRepo").and_then(|i| i.get("pathPrefix")).and_then(|v| v.as_str()) {
        let cleaned = clean_path_prefix(prefix)?;
        if cleaned != prefix {
            config["imageRepo"]["pathPrefix"] = json!(cleaned);
        }
    }
    validate_config(config, has_git_cli)?;
    config["updatedAt"] = json!(now_iso());
    atomic_write(&dir.join(CONFIG_NAME), config).map_err(|e| (E_UNKNOWN, e))?;
    Ok(())
}

// sync:config:set 白名单补丁：只接受 imageRepo / syncBindings / proxy，auth 一律拒（1001）
pub(crate) fn patch_config(config: &mut Value, patch: &Value, allowed: Option<&Vec<String>>) -> Result<(), (i64, String)> {
    let p = match patch.as_object() {
        Some(p) => p,
        None => return Err(err1001("patch 必须是对象")),
    };
    for k in p.keys() {
        if k != "imageRepo" && k != "syncBindings" && k != "proxy" {
            return Err(err1001(format!("不允许修改字段：{}（auth 请走 Token 设置入口）", k)));
        }
    }
    if let Some(ir) = p.get("imageRepo") {
        if !ir.is_object() {
            return Err(err1001("imageRepo 必须是对象"));
        }
        if let Some(m) = ir.as_object() {
            for (k, v) in m {
                config["imageRepo"][k] = v.clone();
            }
        }
        if let Some(en) = ir.get("enabled") {
            config["imageRepo"]["enabled"] = json!(en.as_bool().unwrap_or(false));
        }
    }
    if let Some(sb) = p.get("syncBindings") {
        let m = match sb.as_object() {
            Some(m) => m,
            None => return Err(err1001("syncBindings 必须是对象")),
        };
        for (k, v) in m {
            if let Some(allowed) = allowed {
                if !allowed.contains(k) {
                    return Err(err1001(format!("未知 libraryId：{}", k)));
                }
            }
            if v.is_null() {
                if let Some(m) = config.get_mut("syncBindings").and_then(|s| s.as_object_mut()) {
                    m.remove(k);
                }
            } else if let Some(vm) = v.as_object() {
                for (vk, vv) in vm {
                    config["syncBindings"][k][vk] = vv.clone();
                }
            }
        }
    }
    if let Some(px) = p.get("proxy") {
        let s = px.as_str().unwrap_or("").trim().to_string();
        config["proxy"] = json!(s);
    }
    Ok(())
}

// ---------------------------------------------------------------------
// 凭据保险箱（vault.js 逐字平移；加密经 dpapi_protect 注入）
// ---------------------------------------------------------------------

fn auth_node<'a>(cfg: &'a Value, platform: &str) -> Option<&'a Value> {
    cfg.get("auth").and_then(|a| a.get(platform)).filter(|n| !n.is_null())
}

fn write_auth_node(cfg: &mut Value, platform: &str, node: Value) {
    if !cfg.get("auth").map(|a| a.is_object()).unwrap_or(false) {
        cfg["auth"] = json!({ "github": Value::Null, "gitee": Value::Null });
    }
    cfg["auth"][platform] = node;
}

fn has_token_in(cfg: &Value, platform: &str) -> bool {
    auth_node(cfg, platform)
        .and_then(|n| n.get("tokenEncrypted"))
        .and_then(|v| v.as_str())
        .map(|s| !s.is_empty())
        .unwrap_or(false)
}

// 【设置】粘贴 Token → 加密落盘。enc_b64 由调用方注入（dpapi_protect 结果）。
//   明文只在本命令函数作用域存活；返回 { hasToken, tokenTail, platform } 不含明文。
//   校验同 vault.js：长度 ≥ 20 且不含空白字符 → 1001。
pub(crate) fn vault_set_token(
    cfg: &mut Value,
    platform: &str,
    pat: &str,
    username: Option<&str>,
    enc_result: Result<String, String>,
) -> Result<(bool, String), (i64, String)> {
    let pat = pat.trim();
    if pat.chars().count() < 20 || pat.chars().any(|c| c.is_whitespace()) {
        return Err(err1001("Token 格式不合法：长度需 ≥ 20 且不含空白字符"));
    }
    let enc = match enc_result {
        Ok(e) => e,
        Err(_) => return Err((E_NO_SAFE_STORAGE, "本机加密组件不可用，已拒绝保存（绝不会明文落盘），请更新系统或应用".to_string())),
    };
    let tail: String = {
        let chars: Vec<char> = pat.chars().collect();
        let start = chars.len().saturating_sub(4);
        chars[start..].iter().collect()
    };
    let prev = auth_node(cfg, platform).cloned().unwrap_or(Value::Null);
    let mut node = Map::new();
    let uname = username
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| prev.get("username").and_then(|v| v.as_str()).map(|s| s.to_string()).filter(|s| !s.is_empty()))
        .unwrap_or_default();
    node.insert("username".into(), json!(uname));
    node.insert("tokenEncrypted".into(), json!(enc));
    node.insert("tokenAlgo".into(), json!(key_algo()));
    node.insert("tokenTail".into(), json!(tail));
    node.insert("savedAt".into(), json!(now_iso()));
    // gitee：保留既有账密节（setToken 不清 password 字段）
    if platform == "gitee" {
        for k in ["passwordEncrypted", "passwordAlgo", "passwordTail", "passwordSavedAt"] {
            if let Some(v) = prev.get(k) {
                node.insert(k.into(), v.clone());
            }
        }
    }
    write_auth_node(cfg, platform, Value::Object(node));
    Ok((true, tail))
}

// 【清除】清加密数据整节（vault.js clearToken：cfg.auth[p] = null）
pub(crate) fn vault_clear_token(cfg: &mut Value, platform: &str) -> (bool, String) {
    if !cfg.get("auth").map(|a| a.is_object()).unwrap_or(false) {
        cfg["auth"] = json!({ "github": Value::Null, "gitee": Value::Null });
    }
    cfg["auth"][platform] = Value::Null;
    (false, platform.to_string())
}

// 【设置】Gitee 账密 → 密码加密落盘（username 明文，非凭据）
pub(crate) fn vault_set_password(
    cfg: &mut Value,
    username: &str,
    password: &str,
    enc_result: Result<String, String>,
) -> Result<(bool, String), (i64, String)> {
    let username = username.trim();
    if username.is_empty() {
        return Err(err1001("Gitee 用户名不能为空"));
    }
    if password.chars().count() < 6 || password.chars().any(|c| c.is_whitespace()) {
        return Err(err1001("密码格式不合法：长度需 ≥ 6 且不含空白字符"));
    }
    let enc = match enc_result {
        Ok(e) => e,
        Err(_) => return Err((E_NO_SAFE_STORAGE, "本机加密组件不可用，已拒绝保存".to_string())),
    };
    let prev = auth_node(cfg, "gitee").cloned().unwrap_or(Value::Null);
    let mut node = Map::new();
    node.insert("username".into(), json!(username));
    node.insert("tokenEncrypted".into(), prev.get("tokenEncrypted").cloned().unwrap_or(json!("")));
    node.insert("tokenAlgo".into(), json!(key_algo()));
    node.insert("tokenTail".into(), prev.get("tokenTail").cloned().unwrap_or(json!("")));
    node.insert("savedAt".into(), prev.get("savedAt").cloned().unwrap_or(json!("")));
    node.insert("passwordEncrypted".into(), json!(enc));
    node.insert("passwordAlgo".into(), json!(key_algo()));
    let ptail: String = {
        let chars: Vec<char> = password.chars().collect();
        let start = chars.len().saturating_sub(2);
        chars[start..].iter().collect()
    };
    node.insert("passwordTail".into(), json!(ptail));
    node.insert("passwordSavedAt".into(), json!(now_iso()));
    write_auth_node(cfg, "gitee", Value::Object(node));
    Ok((true, ptail))
}

// 【清除】删账密字段；无 tokenEncrypted 且无 username → 整节置 null
pub(crate) fn vault_clear_password(cfg: &mut Value) -> (bool, String) {
    if let Some(node) = cfg.get_mut("auth").and_then(|a| a.get_mut("gitee")).filter(|n| n.is_object()) {
        if let Some(m) = node.as_object_mut() {
            m.remove("passwordEncrypted");
            m.remove("passwordAlgo");
            m.remove("passwordTail");
            m.remove("passwordSavedAt");
            let no_token = m.get("tokenEncrypted").and_then(|v| v.as_str()).map(|s| s.is_empty()).unwrap_or(true);
            let no_user = m.get("username").and_then(|v| v.as_str()).map(|s| s.is_empty()).unwrap_or(true);
            if no_token && no_user {
                cfg["auth"]["gitee"] = Value::Null;
            }
        }
    }
    (false, String::new())
}

// v2 auth 公开形态（§10.4：只出 hasXxx/tail/username，凭据密文永不出主进程）
fn public_auth(cfg: &Value) -> Value {
    let a = cfg.get("auth").cloned().unwrap_or(Value::Null);
    let plat = |name: &str, is_gitee: bool| -> Value {
        let n = a.get(name).cloned().unwrap_or(Value::Null);
        let mut base = Map::new();
        let has_token = n
            .get("tokenEncrypted")
            .and_then(|v| v.as_str())
            .map(|s| !s.is_empty())
            .unwrap_or(false);
        base.insert("hasToken".into(), json!(has_token));
        let tail = n.get("tokenTail").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
        base.insert("tokenTail".into(), tail.map(|s| json!(s)).unwrap_or(Value::Null));
        base.insert("username".into(), json!(n.get("username").and_then(|v| v.as_str()).unwrap_or("")));
        if is_gitee {
            let has_pw = n
                .get("passwordEncrypted")
                .and_then(|v| v.as_str())
                .map(|s| !s.is_empty())
                .unwrap_or(false);
            base.insert("hasPassword".into(), json!(has_pw));
            let ptail = n.get("passwordTail").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
            base.insert("passwordTail".into(), ptail.map(|s| json!(s)).unwrap_or(Value::Null));
        }
        Value::Object(base)
    };
    json!({ "github": plat("github", false), "gitee": plat("gitee", true) })
}

fn public_config(cfg: &Value, read_only: bool) -> Value {
    json!({
        "version": cfg.get("version").cloned().unwrap_or(Value::Null),
        "imageRepo": cfg.get("imageRepo").cloned().unwrap_or(Value::Null),
        "syncBindings": cfg.get("syncBindings").cloned().unwrap_or(Value::Null),
        "proxy": cfg.get("proxy").cloned().unwrap_or(Value::Null),
        "auth": public_auth(cfg),
        "readOnly": read_only
    })
}

fn allowed_library_ids(app: &AppHandle) -> Vec<String> {
    let s = load_settings(app);
    s.get("libraries")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|l| l.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

// §10.2：绑定存在 ssh 模式时保存前探测系统 git（结果缓存）；无绑定不探测
fn detect_git_cli() -> Option<String> {
    match std::process::Command::new("git").arg("--version").output() {
        Ok(o) if o.status.success() => {
            let s = String::from_utf8_lossy(&o.stdout).trim().to_string();
            if s.is_empty() { None } else { Some(s) }
        }
        _ => None,
    }
}

// ---------------------------------------------------------------------
// 6 通道
// ---------------------------------------------------------------------

#[tauri::command]
pub fn gitsync_config_get(app: AppHandle, _args: Vec<Value>) -> Value {
    let (config, read_only) = load_config_at(&config_dir(&app));
    ok(public_config(&config, read_only))
}

#[tauri::command]
pub fn gitsync_config_set(app: AppHandle, args: Vec<Value>) -> Value {
    let (mut config, read_only) = load_config_at(&config_dir(&app));
    if read_only {
        return fail(E_PARAM, "配置文件由更高版本应用创建（version>2），已只读保护");
    }
    let patch = args.get(0).cloned().unwrap_or(Value::Null);
    let allowed = allowed_library_ids(&app);
    if let Err(e) = patch_config(&mut config, &patch, Some(&allowed)) {
        return fail(e.0, &e.1);
    }
    // §10.2：绑定存在 ssh 模式时保存前探测系统 git；无绑定不探测
    let need_cli = config
        .get("syncBindings")
        .and_then(|s| s.as_object())
        .map(|m| {
            m.values().any(|b| b.get("authMode").and_then(|v| v.as_str()).unwrap_or("token") == "ssh")
        })
        .unwrap_or(false);
    let has_git_cli = if need_cli { Some(detect_git_cli().is_some()) } else { None };
    if let Err(e) = save_config_at(&config_dir(&app), &mut config, has_git_cli) {
        return fail(e.0, &e.1);
    }
    ok(public_config(&config, false))
}

// 入参形态（桥为位置透传）：
//   [platform, pat, username?]（renderer 常规）/ [pat]（v1 兼容 = github）/ [{platform,pat,username}]（对象防御）
fn parse_token_args(args: &[Value]) -> (String, Option<String>, Option<String>) {
    let first = args.get(0).cloned().unwrap_or(Value::Null);
    if let Some(m) = first.as_object() {
        let platform = m.get("platform").and_then(|v| v.as_str()).unwrap_or("github").to_string();
        let pat = m.get("pat").and_then(|v| v.as_str()).map(|s| s.to_string());
        let username = m.get("username").and_then(|v| v.as_str()).map(|s| s.to_string());
        return (platform, pat, username);
    }
    let pat0 = first.as_str().map(|s| s.to_string());
    let platform = if args.len() >= 2 {
        pat0.clone().unwrap_or_else(|| "github".into())
    } else {
        "github".to_string()
    };
    if args.len() >= 2 {
        let pat = args.get(1).and_then(|v| v.as_str()).map(|s| s.to_string()).or(pat0);
        let username = args.get(2).and_then(|v| v.as_str()).map(|s| s.to_string());
        (platform, pat, username)
    } else {
        ("github".to_string(), pat0, None) // v1 兼容：单参 = pat，github
    }
}

#[tauri::command]
pub fn gitsync_token_set(app: AppHandle, args: Vec<Value>) -> Value {
    let (platform, pat, username) = parse_token_args(&args);
    if platform != "github" && platform != "gitee" {
        return fail(E_PARAM, "platform 仅支持 github | gitee");
    }
    let pat = match pat {
        Some(p) => p,
        None => return fail(E_PARAM, "Token 格式不合法：长度需 ≥ 20 且不含空白字符"),
    };
    let (mut config, read_only) = load_config_at(&config_dir(&app));
    if read_only {
        return fail(E_PARAM, "配置文件由更高版本应用创建（version>2），已只读保护");
    }
    let plain = pat.clone();
    let enc = dpapi_protect(&app, &plain); // 明文只在本作用域存活
    drop(plain);
    match vault_set_token(&mut config, &platform, &pat, username.as_deref(), enc) {
        Ok((has, tail)) => {
            if let Err(e) = save_config_at(&config_dir(&app), &mut config, None) {
                return fail(e.0, &e.1);
            }
            ok(json!({ "hasToken": has, "tokenTail": tail, "platform": platform }))
        }
        Err(e) => fail(e.0, &e.1),
    }
}

#[tauri::command]
pub fn gitsync_token_clear(app: AppHandle, args: Vec<Value>) -> Value {
    let platform = match args.get(0) {
        Some(Value::String(s)) => s.clone(),
        Some(v) if v.is_object() => v
            .get("platform")
            .and_then(|p| p.as_str())
            .unwrap_or("github")
            .to_string(),
        _ => "github".to_string(),
    };
    if platform != "github" && platform != "gitee" {
        return fail(E_PARAM, "platform 仅支持 github | gitee");
    }
    let (mut config, read_only) = load_config_at(&config_dir(&app));
    if read_only {
        return fail(E_PARAM, "配置文件由更高版本应用创建（version>2），已只读保护");
    }
    let (has, p) = vault_clear_token(&mut config, &platform);
    if let Err(e) = save_config_at(&config_dir(&app), &mut config, None) {
        return fail(e.0, &e.1);
    }
    ok(json!({ "hasToken": has, "platform": p }))
}

#[tauri::command]
pub fn gitsync_password_set(app: AppHandle, args: Vec<Value>) -> Value {
    let (username, password) = match args.get(0) {
        Some(v) if v.is_object() => (
            v.get("username").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            v.get("password").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        ),
        _ => (
            args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string(),
            args.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string(),
        ),
    };
    let (mut config, read_only) = load_config_at(&config_dir(&app));
    if read_only {
        return fail(E_PARAM, "配置文件由更高版本应用创建（version>2），已只读保护");
    }
    // §10.4：要求 gitee 令牌已存在（连接测试与图床功能依赖令牌）
    if !has_token_in(&config, "gitee") {
        return fail(E_NOT_CONFIGURED, "请先粘贴 Gitee 私人令牌（连接测试与图床功能依赖令牌）");
    }
    let plain = password.clone();
    let enc = dpapi_protect(&app, &plain);
    drop(plain);
    match vault_set_password(&mut config, &username, &password, enc) {
        Ok((has, tail)) => {
            if let Err(e) = save_config_at(&config_dir(&app), &mut config, None) {
                return fail(e.0, &e.1);
            }
            ok(json!({ "hasPassword": has, "passwordTail": tail }))
        }
        Err(e) => fail(e.0, &e.1),
    }
}

#[tauri::command]
pub fn gitsync_password_clear(app: AppHandle, _args: Vec<Value>) -> Value {
    let (mut config, read_only) = load_config_at(&config_dir(&app));
    if read_only {
        return fail(E_PARAM, "配置文件由更高版本应用创建（version>2），已只读保护");
    }
    let (has, _p) = vault_clear_password(&mut config);
    if let Err(e) = save_config_at(&config_dir(&app), &mut config, None) {
        return fail(e.0, &e.1);
    }
    ok(json!({ "hasPassword": has }))
}

// ---------------------------------------------------------------------
// 单测（cargo test：纯逻辑真跑；加密注入桩，不依赖 AppHandle/DPAPI）
// ---------------------------------------------------------------------

#[cfg(test)]
mod v3270_tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("glean-v3270-test-{}-{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn fake_enc(plain: &str) -> Result<String, String> {
        // 桩：可逆 base64 形态（非真加密；DPAPI 真路径由真机探针钉）
        Ok(format!("AA{}", plain))
    }

    #[test]
    fn token_validation_lengths() {
        let mut cfg = default_config();
        let short = vault_set_token(&mut cfg, "github", "short-token", None, fake_enc("x"));
        assert_eq!(short.unwrap_err().0, E_PARAM);
        let spaced = vault_set_token(&mut cfg, "github", "ghp_aaaaaaaaaaaaaaaaaaaa bbb", None, fake_enc("x"));
        assert_eq!(spaced.unwrap_err().0, E_PARAM);
    }

    #[test]
    fn token_set_roundtrip_and_gitee_password_preserve() {
        let mut cfg = default_config();
        let pat = "ghp_0123456789abcdefghij";
        let (has, tail) = vault_set_token(&mut cfg, "gitee", pat, Some("octocat"), fake_enc(pat)).unwrap();
        assert!(has);
        assert_eq!(tail, "ghij");
        let node = cfg["auth"]["gitee"].clone();
        assert_eq!(node["username"], "octocat");
        assert_eq!(node["tokenTail"], "ghij");
        assert_eq!(node["tokenEncrypted"], format!("AA{}", pat));
        assert_ne!(node["tokenEncrypted"], pat, "明文绝不落盘");
        // 既有 token 节不被 setPassword 清掉
        let (has_pw, ptail) = vault_set_password(&mut cfg, "octocat", "secret-pass-1", fake_enc("secret-pass-1")).unwrap();
        assert!(has_pw);
        assert_eq!(ptail, "-1");
        assert_eq!(cfg["auth"]["gitee"]["tokenTail"], "ghij", "设账密不清 token");
        assert_eq!(cfg["auth"]["gitee"]["passwordTail"], "-1");
        // 短密码拒
        let bad = vault_set_password(&mut cfg, "octocat", "abc", fake_enc("abc"));
        assert_eq!(bad.unwrap_err().0, E_PARAM);
    }

    #[test]
    fn token_clear_nukes_node_password_clear_keeps_token() {
        let mut cfg = default_config();
        vault_set_token(&mut cfg, "gitee", "ghp_0123456789abcdefghij", None, fake_enc("x")).unwrap();
        let (has, p) = vault_clear_token(&mut cfg, "gitee");
        assert!(!has && p == "gitee");
        assert!(cfg["auth"]["gitee"].is_null());
        // 清账密：有 token 时保留节
        vault_set_token(&mut cfg, "gitee", "ghp_0123456789abcdefghij", None, fake_enc("x")).unwrap();
        vault_set_password(&mut cfg, "octo", "secret-pass-1", fake_enc("x")).unwrap();
        vault_clear_password(&mut cfg);
        assert_eq!(cfg["auth"]["gitee"]["tokenTail"], "ghij", "清账密保留 token");
        assert!(cfg["auth"]["gitee"].get("passwordEncrypted").is_none());
        // 无 token 无 username → 整节 null
        let mut cfg2 = default_config();
        cfg2["auth"]["gitee"] = json!({ "username": "", "tokenEncrypted": "", "tokenAlgo": "safeStorage", "tokenTail": "", "savedAt": "" });
        vault_clear_password(&mut cfg2);
        assert!(cfg2["auth"]["gitee"].is_null());
    }

    #[test]
    fn config_v1_migrates_to_v2() {
        let v1 = json!({
            "version": 1,
            "updatedAt": "2026-01-01T00:00:00.000Z",
            "auth": { "username": "octo", "tokenEncrypted": "AAabc", "tokenAlgo": "safeStorage", "tokenTail": "abc1", "savedAt": "" },
            "imageRepo": { "enabled": false, "owner": "octo", "repo": "imgs" },
            "syncBindings": { "lib1": { "owner": "octo", "repo": "notes", "branch": "main" } }
        });
        let v2 = migrate_to_v2(&v1);
        assert_eq!(v2["version"], 2);
        assert_eq!(v2["auth"]["github"]["username"], "octo");
        assert!(v2["auth"]["gitee"].is_null());
        assert_eq!(v2["imageRepo"]["platform"], "github");
        assert_eq!(v2["syncBindings"]["lib1"]["authMode"], "token");
        // 非 v1 原样返回
        let already = json!({ "version": 2 });
        assert_eq!(migrate_to_v2(&already), already);
    }

    #[test]
    fn config_validate_and_patch_whitelist() {
        let mut cfg = default_config();
        // patch auth 拒
        let r = patch_config(&mut cfg, &json!({ "auth": { "github": null } }), None);
        assert_eq!(r.unwrap_err().0, E_PARAM);
        // patch imageRepo + proxy 过
        patch_config(&mut cfg, &json!({ "imageRepo": { "owner": "octo", "repo": "imgs", "enabled": true }, "proxy": "http://127.0.0.1:7890" }), None).unwrap();
        assert_eq!(cfg["imageRepo"]["owner"], "octo");
        assert_eq!(cfg["imageRepo"]["enabled"], true);
        // pathPrefix 清洗剥空段
        cfg["imageRepo"]["pathPrefix"] = json!("a//b/../c");
        let err = save_config_at(&tmpdir("pv"), &mut cfg, None);
        assert_eq!(err.unwrap_err().0, E_PARAM, ".. 段必须拒");
        cfg["imageRepo"]["pathPrefix"] = json!("img / shots");
        patch_config(&mut cfg, &json!({ "imageRepo": { "pathPrefix": "img / shots" } }), None).unwrap();
        save_config_at(&tmpdir("pv2"), &mut cfg, None).unwrap();
        assert_eq!(cfg["imageRepo"]["pathPrefix"], "img/shots");
        // 未知 libraryId 拒
        let r = patch_config(&mut cfg, &json!({ "syncBindings": { "nope": { "owner": "a", "repo": "b" } } }), Some(&vec!["lib1".to_string()]));
        assert_eq!(r.unwrap_err().0, E_PARAM);
        // ssh 无 git cli 拒 1007
        let mut cfg2 = default_config();
        cfg2["syncBindings"]["lib1"] = json!({ "platform": "github", "authMode": "ssh", "owner": "octo", "repo": "n", "branch": "main" });
        let e = validate_config(&cfg2, Some(false)).unwrap_err();
        assert_eq!(e.0, E_NO_GIT_CLI);
        // password 模式仅 gitee
        let mut cfg3 = default_config();
        cfg3["syncBindings"]["lib1"] = json!({ "platform": "github", "authMode": "password", "owner": "octo", "repo": "n", "branch": "main" });
        let e3 = validate_config(&cfg3, None).unwrap_err();
        assert_eq!(e3.0, E_PARAM);
    }

    #[test]
    fn config_disk_roundtrip_readonly_and_corrupt() {
        let dir = tmpdir("rt");
        let (mut cfg, ro) = load_config_at(&dir);
        assert!(!ro);
        patch_config(&mut cfg, &json!({ "proxy": "http://127.0.0.1:7890" }), None).unwrap();
        save_config_at(&dir, &mut cfg, None).unwrap();
        let (cfg2, ro2) = load_config_at(&dir);
        assert!(!ro2);
        assert_eq!(cfg2["proxy"], "http://127.0.0.1:7890");
        // version>2 只读保护（该文件由「更高版本应用」创建——绕过 save 校验直接写盘）
        let mut hi = default_config();
        hi["version"] = json!(3);
        fs::write(dir.join(CONFIG_NAME), serde_json::to_string_pretty(&hi).unwrap()).unwrap();
        let (c3, ro3) = load_config_at(&dir);
        assert!(ro3, "version>2 必须只读保护");
        assert_eq!(c3["version"], 3);
        // 损坏 → 默认
        fs::write(dir.join(CONFIG_NAME), "{broken").unwrap();
        let (c4, ro4) = load_config_at(&dir);
        assert!(!ro4);
        assert_eq!(c4["version"], 2);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn plaintext_token_write_rejected() {
        let mut cfg = default_config();
        cfg["auth"]["github"] = json!({ "username": "octo", "tokenEncrypted": "ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "tokenAlgo": "safeStorage", "tokenTail": "aaaa", "savedAt": "" });
        let e = validate_config(&cfg, None).unwrap_err();
        assert_eq!(e.0, E_PARAM);
        assert!(e.1.contains("明文 Token"));
        // 密文形态（A 开头标准 base64）不误伤（DPAPI blob 首字节固定 0x01 → base64 恒 'A'）
        cfg["auth"]["github"]["tokenEncrypted"] = json!("AQAAANCMnd8BFdERjHoAwECl+AA/AAAA==");
        validate_config(&cfg, None).unwrap();
    }

    #[test]
    fn public_config_never_leaks_ciphertext() {
        let mut cfg = default_config();
        vault_set_token(&mut cfg, "github", "ghp_0123456789abcdefghij", Some("octo"), fake_enc("x")).unwrap();
        let p = public_config(&cfg, false);
        let s = serde_json::to_string(&p).unwrap();
        assert!(!s.contains("tokenEncrypted"), "公开形态不得含密文字段");
        assert!(!s.contains("passwordEncrypted"), "公开形态不得含密文字段");
        assert_eq!(p["auth"]["github"]["tokenTail"], "ghij");
        assert_eq!(p["auth"]["github"]["hasToken"], true);
        assert_eq!(p["auth"]["gitee"]["hasPassword"], false);
    }

    // v3.28.1：Gitee 用户名/邮箱与 GitHub 用户名按平台分流（邮箱登录名不再被拒）
    #[test]
    fn gitee_username_email_allowed_github_name_strict() {
        // 邮箱登录名：通过
        assert!(is_gitee_user("719413938@qq.com"));
        // 个性地址：通过
        assert!(is_gitee_user("wyp216216"));
        // 连点/空格/超长：拒
        assert!(!is_gitee_user("a..b"));
        assert!(!is_gitee_user("a b"));
        assert!(!is_gitee_user(&"a".repeat(101)));
        // validate_config 全量校验：gitee 邮箱 username 放行，github 同值仍拒
        let base = json!({
            "version": 2,
            "auth": { "github": Value::Null, "gitee": Value::Null }
        });
        let mut cfg = base.clone();
        cfg["auth"]["gitee"] = json!({ "username": "719413938@qq.com", "tokenEncrypted": "AAabc", "tokenAlgo": "safeStorage", "tokenTail": "abc1", "savedAt": "" });
        assert!(validate_config(&cfg, None).is_ok());
        let mut cfg2 = base;
        cfg2["auth"]["github"] = json!({ "username": "719413938@qq.com", "tokenEncrypted": "AAabc", "tokenAlgo": "safeStorage", "tokenTail": "abc1", "savedAt": "" });
        let e = validate_config(&cfg2, None).unwrap_err();
        assert_eq!(e.0, 1001);
        assert!(e.1.contains("GitHub"));
    }
}
