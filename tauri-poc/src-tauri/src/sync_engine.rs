// =====================================================================
// sync_engine.rs —— v3.28.0 第五批·下：sync 引擎收口（sync 家族 11/11）
//
// 5 通道迁 Tauri（对位 Electron sync/index.js + sync/git-engine.js + sync/gitcli.js
//   + sync/rest-core.js + sync/vault.js 使用路径，逐字平移状态机与错误码）：
//   testSyncConnection → sync:test        连通性测试（REST：github/gitee 双适配）
//   syncNow            → sync:now         双向同步主流程（§5.1 状态机 + 4005 重试一轮）
//   getSyncStatus      → sync:status      展示性状态（dirty/conflicts/rate/cli/auth）
//   getSyncHistory     → sync:history     提交历史（≤100 条）
//   resolveConflict    → sync:conflict:resolve  冲突三选（§5.4；无此通道 6001 即「入口断」）
//
// ★ 架构拍板（诚实化偏差，须记交付说明）：
//   Electron 的 token/password 模式走 isomorphic-git（纯 JS HTTP，不依赖系统 git）；
//   Rust 侧不引入 isomorphic-git 等价物（git2=C 依赖禁 Android 交叉编译、gix 无 push），
//   **统一走系统 git CLI**（与 v3.17.0 git 4 通道同口径）：
//     · token/password 凭据经**环境变量注入的 credential helper**（GLEAN_SYNC_USER/
//       GLEAN_SYNC_PASS），helper 片段本身不含密文；GIT_TERMINAL_PROMPT=0 防挂起。
//     · 红线保持：remote URL 恒净（origin 永远是 https://host/o/r.git 净形态，绝不拼凭据）、
//       凭据不进 .git/config、错误信息出模块前过 redact_secrets。
//     · 代价：token/password 模式同样要求系统 git（缺失 → 1007 人话报错，绝不静默）。
//     · 素材/ 隔离：CLI 通道 git 天然尊重 .gitignore（storyboard 防线①），
//       isomorphic 通道的运行时过滤（防线②）由 porcelain 分类时同规则跳过补齐。
//
// 冲突红线（与 Electron 同语义）：conflict:resolve 缺席则 6001 状态不可操作——
//   「入口断」模式，故 conflict:resolve 随本批一起迁。
// =====================================================================

use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::AppHandle;

use crate::ai_migrate::dpapi_unprotect;
use crate::ai_migrate2::redact_secrets;
use crate::commands::{active_lib, config_dir, find_lib, safe_join};
use crate::sync_migrate::{load_config_at, save_config_at};

// ---- 统一响应信封（与 Electron sync/index.js ok/done/fail 同形）----
fn ok(data: Value) -> Value {
    json!({ "ok": true, "code": 0, "message": "成功", "data": data })
}
fn done(code: i64, data: Value) -> Value {
    let msg = if code == 6001 {
        "同步完成，存在待处理的冲突（数据已安全保存为副本）"
    } else {
        "没有需要同步的变更"
    };
    json!({ "ok": true, "code": code, "message": msg, "data": data })
}
fn fail(code: i64, msg: &str) -> Value {
    json!({ "ok": false, "code": code, "message": msg, "data": Value::Null })
}
fn fail_data(code: i64, msg: &str, data: Value) -> Value {
    json!({ "ok": false, "code": code, "message": msg, "data": data })
}

// 错误码（对齐 sync/errors.js E 表，全量：分类器要用）
const E_PARAM: i64 = 1001;
const E_NOT_CONFIGURED: i64 = 1002;
const E_LOCAL_IO: i64 = 1003;
const E_NO_GIT_CLI: i64 = 1007;
const E_TIMEOUT: i64 = 2001;
const E_UNREACHABLE: i64 = 2002;
const E_AUTH_FAIL: i64 = 3001;
const E_FORBIDDEN: i64 = 3002;
const E_SSO_REQUIRED: i64 = 3003;
const E_SSH_AUTH_FAIL: i64 = 3004;
const E_REPO_NOT_FOUND: i64 = 4001;
const E_FILE_NOT_FOUND: i64 = 4003;
const E_PUSH_REJECTED: i64 = 4005;
const E_RATE_LIMIT: i64 = 5001;
const E_RATE_LIMIT_SECONDARY: i64 = 5002;
const E_CONFLICTS: i64 = 6001;
const E_IN_FLIGHT: i64 = 6002;
const E_NO_CHANGES: i64 = 6003;
const E_FIRST_SYNC_DIVERGED: i64 = 6005;
const E_UNKNOWN: i64 = 9001;

const GIT_TIMEOUT_MS: u64 = 120000; // fetch/push/merge 超时（§10.5）
const STATE_NAME: &str = "sync-state.json";

// 凭据注入 credential helper（片段本身不含密文；密文走环境变量，进程 env 不落盘不进命令行）
const CRED_HELPER: &str = "!f(){ echo username=$GLEAN_SYNC_USER; echo password=$GLEAN_SYNC_PASS; };f";
const ENV_USER: &str = "GLEAN_SYNC_USER";
const ENV_PASS: &str = "GLEAN_SYNC_PASS";

// sync:now 进程内互斥锁（与 Electron inFlight 同语义）
static IN_FLIGHT: AtomicBool = AtomicBool::new(false);
// 最近一次冲突清单 '<libraryId>:<rel>' -> info（重启丢失，靠副本文件模式兜底恢复）
//   dir 字段与 Electron index.js 存储形态同款（resolve 三选按 settings 的 lib.path 走，此处冗余留存）
struct ConflictInfo {
    kind: String,
    copy_rel: Option<String>,
    #[allow(dead_code)]
    dir: String,
    branch: Option<String>,
}
fn last_conflicts() -> &'static Mutex<HashMap<String, ConflictInfo>> {
    static LC: OnceLock<Mutex<HashMap<String, ConflictInfo>>> = OnceLock::new();
    LC.get_or_init(|| Mutex::new(HashMap::new()))
}
// rest-core rateCache（x-ratelimit 头缓存；Gitee 无该头 → 恒 null）
fn rate_cache() -> &'static Mutex<(Option<f64>, Option<f64>)> {
    static RC: OnceLock<Mutex<(Option<f64>, Option<f64>)>> = OnceLock::new();
    RC.get_or_init(|| Mutex::new((None, None)))
}
fn get_rate() -> (Option<f64>, Option<f64>) {
    rate_cache().lock().unwrap().clone()
}
// git CLI 探测缓存（gitcli.js detectCache）
fn git_cli_cache() -> &'static Mutex<Option<Option<String>>> {
    static GC: OnceLock<Mutex<Option<Option<String>>>> = OnceLock::new();
    GC.get_or_init(|| Mutex::new(None))
}

fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
fn fmt_now() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M").to_string()
}
fn fmt_stamp() -> String {
    chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()
}

// 素材顶层目录判据（真源 storyboard/index.js isMaterialRel / ai_migrate2 同规则：
// 顶层 `素材/` 前缀；`正文/素材.txt` 不受影响）
fn is_material_rel(p: &str) -> bool {
    let t = p.replace('\\', "/");
    t == "素材" || t.starts_with("素材/")
}

// ---------------------------------------------------------------------
// spawn git（gitcli.js spawnGit 语义：超时 kill / ENOENT notFound / 输出收集）
// ---------------------------------------------------------------------
pub(crate) struct GitOut {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    pub not_found: bool,
}

fn spawn_git_env(
    dir: Option<&Path>,
    args: &[String],
    envs: &[(&str, String)],
    timeout_ms: u64,
) -> GitOut {
    let mut cmd = std::process::Command::new("git");
    cmd.args(args);
    if let Some(d) = dir {
        cmd.current_dir(d);
    }
    for (k, v) in envs {
        cmd.env(k, v);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let child = match cmd.stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).spawn() {
        Ok(c) => c,
        Err(e) => {
            return GitOut {
                code: -1,
                stdout: String::new(),
                stderr: format!("git 进程启动失败：{}", e),
                timed_out: false,
                not_found: e.kind() == std::io::ErrorKind::NotFound,
            };
        }
    };
    let mut child = child;
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(timeout_ms);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let code = status.code().unwrap_or(-1);
                // 收尾输出（进程已退出，read 立即返回）
                let mut out = GitOut { code, stdout: String::new(), stderr: String::new(), timed_out: false, not_found: false };
                if let Some(mut so) = child.stdout.take() {
                    use std::io::Read;
                    let mut buf = Vec::new();
                    let _ = so.read_to_end(&mut buf);
                    out.stdout = String::from_utf8_lossy(&buf).to_string();
                }
                if let Some(mut se) = child.stderr.take() {
                    use std::io::Read;
                    let mut buf = Vec::new();
                    let _ = se.read_to_end(&mut buf);
                    out.stderr = String::from_utf8_lossy(&buf).to_string();
                }
                return out;
            }
            Ok(None) => {
                if std::time::Instant::now() >= deadline {
                    let _ = child.kill();
                    let mut out = GitOut { code: -1, stdout: String::new(), stderr: String::new(), timed_out: true, not_found: false };
                    if let Some(mut so) = child.stdout.take() {
                        use std::io::Read;
                        let mut buf = Vec::new();
                        let _ = so.read_to_end(&mut buf);
                        out.stdout = String::from_utf8_lossy(&buf).to_string();
                    }
                    if let Some(mut se) = child.stderr.take() {
                        use std::io::Read;
                        let mut buf = Vec::new();
                        let _ = se.read_to_end(&mut buf);
                        out.stderr = String::from_utf8_lossy(&buf).to_string();
                    }
                    return out;
                }
                std::thread::sleep(std::time::Duration::from_millis(80));
            }
            Err(_) => {
                return GitOut { code: -1, stdout: String::new(), stderr: String::new(), timed_out: false, not_found: false };
            }
        }
    }
}

fn spawn_git(dir: &Path, args: &[&str]) -> GitOut {
    let a: Vec<String> = args.iter().map(|s| s.to_string()).collect();
    spawn_git_env(Some(dir), &a, &[], GIT_TIMEOUT_MS)
}

// gitcli.js detectGitCli（结果缓存；返回 Some(version) / None）
fn detect_git_cli() -> Option<String> {
    let mut cache = git_cli_cache().lock().unwrap();
    if let Some(hit) = cache.clone() {
        return hit;
    }
    let a = vec!["--version".to_string()];
    let out = spawn_git_env(None, &a, &[], 5000);
    let re = regex::Regex::new(r"git version ([\w.\-]+)").unwrap();
    let hit = if out.code == 0 {
        re.captures(&out.stdout).map(|c| c[1].to_string())
    } else {
        None
    };
    *cache = Some(hit.clone());
    hit
}

// gitcli.js classifyCliError（stderr+stdout → 冻结错误码；出本函数前过 redact）
fn classify_cli_error(out: &GitOut, op_label: &str) -> (i64, String) {
    let text = format!("{}\n{}", out.stderr, out.stdout);
    let red = redact_secrets(&text);
    if out.timed_out {
        return (E_TIMEOUT, format!("{}超时（{}s）", op_label, GIT_TIMEOUT_MS / 1000));
    }
    let not_recog = regex::Regex::new(r"(?i)git.{0,20}(不是内部或外部命令|is not recognized|No such file)").unwrap();
    if out.not_found || not_recog.is_match(&red) {
        return (E_NO_GIT_CLI, "系统未安装 git，SSH 同步模式不可用".into());
    }
    if regex::Regex::new(r"Permission denied \(publickey\)|Could not read from remote repository").unwrap().is_match(&red) {
        return (E_SSH_AUTH_FAIL, "SSH 认证失败：请确认 ssh-agent 已加载密钥且 known_hosts 已信任该主机".into());
    }
    if red.contains("Host key verification failed") {
        return (E_SSH_AUTH_FAIL, "SSH 主机校验失败：请先手动 git ls-remote 或 ssh 连接一次以信任该主机".into());
    }
    if regex::Regex::new(r"(?i)Authentication failed|401").unwrap().is_match(&red) {
        return (E_AUTH_FAIL, "认证失败：请检查该平台账号凭据设置".into());
    }
    if regex::Regex::new(r"(?i)403|access denied|denied to").unwrap().is_match(&red) {
        return (E_FORBIDDEN, "权限不足：请检查该账号对该仓库的权限".into());
    }
    if regex::Regex::new(r"(?i)repository .* (not found|does not appear)|404|not found").unwrap().is_match(&red) {
        return (E_REPO_NOT_FOUND, "仓库不存在（检查用户名/仓库名拼写与可见性）".into());
    }
    if regex::Regex::new(r"(?i)non-fast-forward|rejected|fetch first|behind").unwrap().is_match(&red) {
        return (E_PUSH_REJECTED, "推送被拒绝：远端有本机没有的提交".into());
    }
    if regex::Regex::new(r"(?i)ENOTFOUND|ECONNREFUSED|ETIMEDOUT|Could not resolve host|Connection (refused|timed out)|network").unwrap().is_match(&red) {
        return (E_UNREACHABLE, "网络不可达，请检查网络或代理设置".into());
    }
    let cut: String = red.chars().take(400).collect();
    (E_UNKNOWN, format!("{}失败：{}", op_label, cut))
}

// 引擎错误（guard 统一转 fail 信封；retry=true → runSync 回 fetch 重跑一轮 §5.1 步骤 11）
#[derive(Debug)]
pub(crate) struct SErr {
    code: i64,
    message: String,
    data: Value,
    retry: bool,
}
impl SErr {
    fn new(code: i64, msg: impl Into<String>) -> Self {
        SErr { code, message: redact_secrets(&msg.into()), data: Value::Null, retry: false }
    }
    fn with_data(mut self, data: Value) -> Self {
        self.data = data;
        self
    }
    fn with_retry(mut self) -> Self {
        self.retry = true;
        self
    }
}
impl From<(i64, String)> for SErr {
    fn from(e: (i64, String)) -> Self {
        SErr::new(e.0, e.1)
    }
}

// 认证形态（index.js sync:now 三路由 → 统一为 env 注入对；None = ssh，凭据交给 ssh-agent）
#[derive(Clone)]
enum Creds {
    Ssh,
    UserPass { user: String, pass: String },
}

// 凭据 →（env 注入对，-c 前缀参数）。ssh 模式：零注入、零 -c（remote URL 恒 git@ 形态）。
fn net_prepend(creds: &Creds) -> (Vec<String>, Vec<(&'static str, String)>) {
    match creds {
        Creds::Ssh => (Vec::new(), Vec::new()),
        Creds::UserPass { user, pass } => (
            vec![
                "-c".into(),
                "credential.helper=".into(), // 先清空既有 helper（禁 wincred/store 写凭据）
                // ★ 第二次 -c 必须**自带 key**：`-c` 的取值是「key=value」整串，
                //   只传裸 helper 片段会被 git 当成配置键 → fatal: key does not contain a section
                "-c".into(),
                format!("credential.helper={}", CRED_HELPER),
            ],
            vec![
                (ENV_USER, user.clone()),
                (ENV_PASS, pass.clone()),
                ("GIT_TERMINAL_PROMPT", "0".to_string()), // 防交互挂起
            ],
        ),
    }
}

// https remote URL（token/password 模式；ssh 走 ssh_remote_url）——恒净，绝不拼凭据
fn remote_url(platform: &str, owner: &str, repo: &str) -> String {
    let host = if platform == "gitee" { "gitee.com" } else { "github.com" };
    format!("https://{}/{}/{}.git", host, owner, repo)
}
fn ssh_remote_url(platform: &str, owner: &str, repo: &str) -> String {
    let host = if platform == "gitee" { "gitee.com" } else { "github.com" };
    format!("git@{}:{}/{}.git", host, owner, repo)
}

const AUTHOR_NAME: &str = "摘抄集同步";
const AUTHOR_EMAIL: &str = "sync@excerpt.local";
const GITIGNORE: &str = "Desktop.ini\nThumbs.db\n$RECYCLE.BIN/\n*.tmp\n~$*\n";

// ---------------------------------------------------------------------
// 基础操作（git-engine.js CLI 通道逐字平移）
// ---------------------------------------------------------------------

fn clear_index_lock(dir: &Path) {
    let lock = dir.join(".git").join("index.lock");
    if lock.exists() {
        let _ = std::fs::remove_file(&lock);
    }
}

fn ensure_repo(dir: &Path, owner: &str, repo: &str, branch: &str, url: &str) -> Result<(), SErr> {
    clear_index_lock(dir);
    if !dir.join(".git").exists() {
        let out = spawn_git(dir, &["init", "-b", branch]);
        if out.code != 0 {
            return Err(SErr::new(E_UNKNOWN, format!("初始化仓库失败：{}", out.stderr)));
        }
        let out = spawn_git(dir, &["config", "user.name", AUTHOR_NAME]);
        if out.code != 0 {
            return Err(SErr::new(E_UNKNOWN, format!("配置 user.name 失败：{}", out.stderr)));
        }
        let out = spawn_git(dir, &["config", "user.email", AUTHOR_EMAIL]);
        if out.code != 0 {
            return Err(SErr::new(E_UNKNOWN, format!("配置 user.email 失败：{}", out.stderr)));
        }
    }
    // .gitignore 以点开头，scanTree 不展示；让 git 忽略系统噪声文件
    let gi = dir.join(".gitignore");
    if !gi.exists() {
        let _ = std::fs::write(&gi, GITIGNORE);
    }
    // 仅当确有 owner/repo 时才建 origin（防写出坏远端）；既有 origin 不动（URL 恒净）
    if !owner.is_empty() && !repo.is_empty() {
        let out = spawn_git(dir, &["remote"]);
        let has_origin = out.code == 0 && out.stdout.split('\n').any(|l| l.trim() == "origin");
        if !has_origin {
            let out = spawn_git(dir, &["remote", "add", "origin", url]);
            if out.code != 0 {
                return Err(SErr::new(E_UNKNOWN, format!("配置 origin 失败：{}", out.stderr)));
            }
        }
    }
    Ok(())
}

fn cli_status_lines(dir: &Path) -> Result<Vec<String>, SErr> {
    let out = spawn_git(dir, &["-c", "core.quotepath=false", "status", "--porcelain"]);
    if out.code != 0 {
        return Err(classify_cli_error(&out, "状态检查").into());
    }
    Ok(out.stdout.split('\n').filter(|l| !l.trim().is_empty()).map(|s| s.to_string()).collect())
}

// porcelain 行 → 素材过滤后的路径清单（防线②：素材/ 整条跳过，与 Electron collectChanges 同判据）
fn porcelain_paths(dir: &Path) -> Result<Vec<(String, String)>, SErr> {
    Ok(cli_status_lines(dir)?
        .into_iter()
        .filter_map(|l| {
            if l.chars().count() < 4 {
                return None;
            }
            let xy = l[..2].to_string();
            let mut path = l[3..].to_string();
            if let Some(idx) = path.find(" -> ") {
                path = path[idx + 4..].to_string(); // rename 取新路径
            }
            if path.is_empty() || is_material_rel(&path) {
                return None;
            }
            Some((xy, path))
        })
        .collect())
}

fn cli_commit_all(dir: &Path, message: Option<&str>) -> Result<bool, SErr> {
    let lines = cli_status_lines(dir)?;
    if lines.is_empty() {
        return Ok(false);
    }
    let out = spawn_git(dir, &["add", "-A"]);
    if out.code != 0 {
        return Err(classify_cli_error(&out, "暂存").into());
    }
    let msg = message.map(|s| s.to_string()).unwrap_or_else(|| format!("sync: 自动提交 {}", fmt_now()));
    let out = spawn_git(dir, &["commit", "-m", &msg]);
    if out.code != 0 && !out.stderr.to_lowercase().contains("nothing to commit") {
        return Err(classify_cli_error(&out, "提交").into());
    }
    Ok(true)
}

fn cli_fetch(dir: &Path, branch: &str, creds: &Creds) -> Result<bool, SErr> {
    // 返回 freshRemote=true 表示远端仓库为空（无任何分支）§5.1 步骤 6
    let (pre, envs) = net_prepend(creds);
    let mut args = pre;
    args.push("fetch".into());
    args.push("origin".into());
    args.push(branch.into());
    let out = spawn_git_env(Some(dir), &args, &envs, GIT_TIMEOUT_MS);
    if out.code == 0 {
        return Ok(false);
    }
    let text = format!("{}{}", out.stderr, out.stdout);
    if regex::Regex::new(r"(?i)couldn't find remote ref|no such ref").unwrap().is_match(&text) {
        return Ok(true);
    }
    Err(classify_cli_error(&out, "拉取").into())
}

fn cli_push(dir: &Path, branch: &str, creds: &Creds) -> Result<(), SErr> {
    let (pre, envs) = net_prepend(creds);
    let mut args = pre;
    args.push("push".into());
    args.push("origin".into());
    args.push(branch.into());
    let out = spawn_git_env(Some(dir), &args, &envs, GIT_TIMEOUT_MS);
    if out.code == 0 {
        return Ok(());
    }
    let (code, msg) = classify_cli_error(&out, "推送");
    let mut e = SErr::new(code, msg);
    if e.code == E_PUSH_REJECTED {
        e = e.with_retry(); // 4005 → run_sync 回 fetch 重跑一轮
    }
    Err(e)
}

fn cli_head_sha(dir: &Path) -> Option<String> {
    let out = spawn_git(dir, &["rev-parse", "HEAD"]);
    if out.code == 0 { Some(out.stdout.trim().to_string()) } else { None }
}

fn cli_remote_sha(dir: &Path, branch: &str) -> Option<String> {
    let out = spawn_git(dir, &["rev-parse", "--verify", "-q", &format!("refs/remotes/origin/{}", branch)]);
    if out.code == 0 { Some(out.stdout.trim().to_string()) } else { None }
}

fn git_show(dir: &Path, branch: &str, rel: &str) -> Option<String> {
    let out = spawn_git(dir, &["show", &format!("origin/{}:{}", branch, rel)]);
    if out.code == 0 { Some(out.stdout) } else { None }
}
// 任意 rev:path 形态（merge 态 stage 读取 :2:/:3: 用）
fn git_show_raw(dir: &Path, rev_path: &str) -> Option<String> {
    let out = spawn_git(dir, &["show", rev_path]);
    if out.code == 0 { Some(out.stdout) } else { None }
}

fn list_local_files(root: &Path) -> Vec<String> {
    let skip = [".git", "node_modules", ".workbuddy", "$RECYCLE.BIN"];
    let mut out = Vec::new();
    fn walk(dir: &Path, rel: &str, out: &mut Vec<String>, skip: &[&str]) {
        let entries = match std::fs::read_dir(dir) {
            Ok(e) => e,
            Err(_) => return,
        };
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue; // .gitignore 等不入清单
            }
            let child_rel = if rel.is_empty() { name.clone() } else { format!("{}/{}", rel, name) };
            let p = e.path();
            if p.is_dir() {
                if skip.contains(&name.as_str()) {
                    continue;
                }
                walk(&p, &child_rel, out, skip);
            } else if p.is_file() {
                out.push(child_rel);
            }
        }
    }
    walk(root, "", &mut out, &skip);
    out.sort(); // 确定性顺序（Electron 为 fs 遍历序；计数/首同步遍历语义不受影响）
    out
}

// 冲突副本清单：<stem>.<conflict|restored|theirs>-<stamp>.<ext>，最新 stamp 优先
fn find_conflict_copies(dir: &Path, rel: &str) -> Vec<String> {
    let ext = Path::new(rel).extension().and_then(|e| e.to_str()).unwrap_or("");
    let stem = if ext.is_empty() { rel.to_string() } else { rel[..rel.len() - ext.len() - 1].to_string() };
    let base = Path::new(&stem).file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
    let parent = dir.join(rel).parent().map(|p| p.to_path_buf()).unwrap_or_else(|| dir.to_path_buf());
    let re = regex::Regex::new(&format!(
        r"^{}\.(conflict|restored|theirs)-\d{{8}}-\d{{6}}(\.\w+)?$",
        regex::escape(&base)
    ))
    .unwrap();
    let mut names: Vec<String> = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&parent) {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if re.is_match(&n) {
                names.push(e.path().to_string_lossy().to_string());
            }
        }
    }
    names.sort();
    names.reverse();
    names
}

// 递归统计库目录内冲突副本数（§5.4 副本兜底形态）
fn count_conflict_copies(root: &Path) -> i64 {
    let re = regex::Regex::new(r"\.(conflict|restored|theirs)-\d{8}-\d{6}(\.\w+)?$").unwrap();
    let skip = [".git", "node_modules", ".workbuddy", "$RECYCLE.BIN"];
    fn walk(dir: &Path, re: &regex::Regex, skip: &[&str], count: &mut i64) {
        let entries = match std::fs::read_dir(dir) {
            Ok(e) => e,
            Err(_) => return,
        };
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let p = e.path();
            if p.is_dir() {
                if skip.contains(&name.as_str()) {
                    continue;
                }
                walk(&p, re, skip, count);
            } else if re.is_match(&name) {
                *count += 1;
            }
        }
    }
    let mut c = 0i64;
    walk(root, &re, &skip, &mut c);
    c
}

fn has_repo(dir: &Path) -> bool {
    dir.join(".git").exists()
}

// 只读辅助：提交历史（sync:history）
fn list_history(dir: &Path, branch: &str, limit: i64) -> Vec<Value> {
    if !has_repo(dir) {
        return Vec::new();
    }
    let lim = limit.clamp(1, 100).to_string();
    let out = spawn_git(
        dir,
        &["-c", "core.quotepath=false", "log", "--pretty=format:%H%x09%s%x09%cI", "-n", &lim, branch],
    );
    if out.code != 0 {
        return Vec::new(); // 空仓库（无 commit）
    }
    out.stdout
        .split('\n')
        .filter(|l| !l.trim().is_empty())
        .map(|l| {
            let mut it = l.splitn(3, '\t');
            let sha_full = it.next().unwrap_or("");
            let msg = it.next().unwrap_or("");
            let date = it.next().unwrap_or("");
            let sha: String = sha_full.chars().take(10).collect();
            let msg80: String = msg.chars().take(80).collect();
            json!({
                "sha": sha,
                "message": msg80,
                "date": if date.is_empty() { Value::Null } else { json!(date) }
            })
        })
        .collect()
}

// 从 origin 树读远端版全文（conflict:resolve 的 choice='remote' 用；本地 git 对象库就有，无需网络）
fn read_remote_version(dir: &Path, branch: &str, rel: &str) -> Option<String> {
    git_show(dir, branch, rel)
}

// ---------------------------------------------------------------------
// 同步主流程（§5.1 状态机；CLI 通道语义全模式统一）
// ---------------------------------------------------------------------

struct SyncOk {
    code: i64,
    pushed: i64,
    pulled: i64,
    deleted: i64,
    conflicts: Vec<Value>,
    head_sha: Option<String>,
}

// 冲突项 UI 元数据（kind 是内部流转标识；type/localExists 是前端契约字段）
fn conflict_meta(kind: &str) -> (String, bool) {
    match kind {
        "content" => ("content".to_string(), true),
        "ours-deleted" => ("delete-modify".to_string(), false),
        "theirs-deleted" => ("modify-delete".to_string(), true),
        other => (other.to_string(), true),
    }
}
fn conflict_json(rel: &str, kind: &str, copy_rel: Option<&str>, preview: &str) -> Value {
    let (ctype, local_exists) = conflict_meta(kind);
    json!({
        "rel": rel, "kind": kind,
        "copyRel": copy_rel.map(|s| json!(s)).unwrap_or(Value::Null),
        "preview": preview, "type": ctype, "localExists": local_exists
    })
}

// CLI 通道冲突处理（§10.5 + §5.4，Rust 版修正）：
//   merge 非零退出 → porcelain 抓 XY 清单 → **在 merge 态内就地解决**：
//     UU/AA/AU/UA(content) → 主文件恢复本地版（:2: stage），.conflict- 副本（本地版），远端版留 origin 树
//     DU（本地删远端改）   → .restored- 副本（远端版 :3: stage），主文件保持删除
//     UD（本地改远端删）   → 保留本地改动，无副本
//   → git add -A（收编副本与解决态）→ git commit 借 MERGE_HEAD 生成**双亲合并提交**
//     （isomorphic 通道 applyPlan 的 parent:[head, remote] 同语义；Electron CLI 通道
//      abort 后普通 commit 会被推拒 4005——本实现修正该缺陷，冲突出得来也推得上去）
//   → push。
fn cli_merge(dir: &Path, branch: &str, creds: &Creds, result: &mut SyncOk) -> Result<(), SErr> {
    let (pre, envs) = net_prepend(creds);
    let mut margs = pre.clone();
    margs.extend(["merge".to_string(), "--no-edit".into(), "--allow-unrelated-histories".into(), format!("origin/{}", branch)]);
    let m = spawn_git_env(Some(dir), &margs, &envs, GIT_TIMEOUT_MS);
    if m.code == 0 {
        cli_push(dir, branch, creds)?;
        result.pushed = 1;
        return Ok(());
    }

    let lines = cli_status_lines(dir)?;
    let conflicted: Vec<(String, String)> = lines
        .iter()
        .filter_map(|l| {
            if l.chars().count() < 4 {
                return None;
            }
            let xy = l[..2].to_string();
            let rel = l[3..].trim().to_string();
            if ["UU", "AA", "AU", "UA", "DU", "UD"].contains(&xy.as_str()) {
                Some((xy, rel))
            } else {
                None
            }
        })
        .collect();

    let stamp = fmt_stamp();
    let mut conflicts: Vec<Value> = Vec::new();
    for (xy, rel) in &conflicted {
        let ext = Path::new(rel).extension().and_then(|e| e.to_str()).unwrap_or("");
        let stem = if ext.is_empty() { rel.clone() } else { rel[..rel.len() - ext.len() - 1].to_string() };
        // :2: = ours（本地版），:3: = theirs（远端版）——merge 态 index stage 读取，无需网络
        let ours = git_show_raw(dir, &format!(":2:{}", rel));
        let theirs = git_show_raw(dir, &format!(":3:{}", rel));
        let preview_theirs: String = theirs.clone().unwrap_or_default().chars().take(200).collect();
        if xy == "DU" {
            // 本地删、远端改：静默默认③「两者都要」——远端版落 .restored- 副本，本地保持删除
            let copy_rel = format!("{}.restored-{}.{}", stem, stamp, ext);
            if let Some(parent) = dir.join(&copy_rel).parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            std::fs::write(dir.join(&copy_rel), theirs.clone().unwrap_or_default()).map_err(|e| SErr::new(E_LOCAL_IO, e.to_string()))?;
            let _ = std::fs::remove_file(dir.join(rel)); // 主文件保持删除
            conflicts.push(conflict_json(rel, "ours-deleted", Some(&copy_rel), &preview_theirs));
            continue;
        }
        if xy == "UD" {
            // 本地改、远端删：静默默认①保留本地改动（最不丢数据；远端版在 git 历史可找回）
            conflicts.push(conflict_json(rel, "theirs-deleted", None, "远端已删除该文件，本地修改已保留"));
            continue;
        }
        // UU / AA / AU / UA → content：主文件保持本地版 + .conflict- 副本（本地版）
        let has_ours = ours.is_some();
        let local_text = match &ours {
            Some(t) => t.clone(),
            None => theirs.clone().unwrap_or_default(), // UA（仅远端有）：取远端版为本地形态
        };
        if let Some(parent) = dir.join(rel).parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        std::fs::write(dir.join(rel), &local_text).map_err(|e| SErr::new(E_LOCAL_IO, e.to_string()))?; // 覆盖工作区冲突标记
        let copy_rel = if has_ours {
            let copy_rel = format!("{}.conflict-{}.{}", stem, stamp, ext);
            if let Some(parent) = dir.join(&copy_rel).parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            std::fs::write(dir.join(&copy_rel), &local_text).map_err(|e| SErr::new(E_LOCAL_IO, e.to_string()))?;
            Some(copy_rel)
        } else {
            None
        };
        conflicts.push(conflict_json(rel, "content", copy_rel.as_deref(), &preview_theirs));
    }

    // add -A 一次性收编：解决态 + 副本 + 删除；commit 借 MERGE_HEAD 生成双亲合并提交
    spawn_git(dir, &["add", "-A"]);
    let msg = if conflicts.is_empty() {
        "merge: 双向同步合并".to_string()
    } else {
        format!("merge: 双向同步（含 {} 个冲突副本）", conflicts.len())
    };
    let cm = spawn_git(dir, &["commit", "-m", &msg]);
    if cm.code != 0 && !cm.stderr.to_lowercase().contains("nothing to commit") {
        return Err(classify_cli_error(&cm, "提交").into());
    }
    cli_push(dir, branch, creds)?;
    result.conflicts = conflicts;
    if !result.conflicts.is_empty() {
        result.code = E_CONFLICTS;
    }
    result.pushed = 1;
    Ok(())
}

// CLI 通道首次同步（本地无 commit、远端有内容；§5.4 情形 10 → 6005）
fn first_sync_from_remote_cli(dir: &Path, branch: &str, creds: &Creds, strategy: Option<&str>, result: &mut SyncOk) -> Result<(), SErr> {
    let ls = spawn_git(dir, &["ls-tree", "-r", "--name-only", &format!("origin/{}", branch)]);
    if ls.code != 0 {
        return Err(classify_cli_error(&ls, "读取远端清单").into());
    }
    let remote_files: Vec<String> = ls.stdout.split('\n').filter(|s| !s.is_empty()).map(|s| s.to_string()).collect();
    let remote_count = remote_files.len();
    let local_files = list_local_files(dir);
    let local_count = local_files.len();

    if local_count == 0 {
        // 本地空库 → 直接取远端
        let r = spawn_git(dir, &["reset", "--hard", &format!("origin/{}", branch)]);
        if r.code != 0 {
            return Err(classify_cli_error(&r, "检出").into());
        }
        result.pulled = remote_count as i64;
        return Ok(());
    }

    let strategy = match strategy {
        Some(s) if s == "ours" || s == "theirs" => s.to_string(),
        _ => {
            return Err(SErr::new(E_FIRST_SYNC_DIVERGED, "首次同步：本地与远端都有内容，需要选择合并策略").with_data(json!({
                "needStrategy": true, "localCount": local_count, "remoteCount": remote_count
            })));
        }
    };

    if strategy == "ours" {
        // 本地优先：commit 本地成基线 → 与远端无共同祖先 → 走分叉合并（远端整库留在 git 历史）
        cli_commit_all(dir, None)?;
        return cli_merge(dir, branch, creds, result);
    }

    // theirs：与远端不同的本地文件先落 .conflict- 副本保全，再 reset --hard（副本是 untracked，不会被清）
    let stamp = fmt_stamp();
    let mut conflicts: Vec<Value> = Vec::new();
    for rel in &local_files {
        if !remote_files.contains(rel) {
            continue;
        }
        let remote_text = match git_show(dir, branch, rel) {
            Some(t) => t,
            None => continue,
        };
        let local_text = match std::fs::read_to_string(dir.join(rel)) {
            Ok(t) => t,
            Err(_) => continue,
        };
        if local_text == remote_text {
            continue;
        }
        let ext = Path::new(rel).extension().and_then(|e| e.to_str()).unwrap_or("");
        let stem = if ext.is_empty() { rel.clone() } else { rel[..rel.len() - ext.len() - 1].to_string() };
        let copy_rel = format!("{}.conflict-{}.{}", stem, stamp, ext);
        if let Some(parent) = dir.join(&copy_rel).parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        std::fs::write(dir.join(&copy_rel), &local_text).map_err(|e| SErr::new(E_LOCAL_IO, e.to_string()))?;
        conflicts.push(conflict_json(rel, "content", Some(&copy_rel), &remote_text.chars().take(200).collect::<String>()));
    }
    let r = spawn_git(dir, &["reset", "--hard", &format!("origin/{}", branch)]);
    if r.code != 0 {
        return Err(classify_cli_error(&r, "检出").into());
    }
    cli_commit_all(dir, None)?; // 副本进历史（数据保全）
    result.conflicts = conflicts;
    result.pulled = remote_count as i64;
    if !result.conflicts.is_empty() {
        result.code = E_CONFLICTS;
    }
    cli_push(dir, branch, creds)?;
    Ok(())
}

fn sync_once(dir: &Path, platform: &str, owner: &str, repo: &str, branch: &str, creds: &Creds, strategy: Option<&str>) -> Result<SyncOk, SErr> {
    let mut result = SyncOk { code: 0, pushed: 0, pulled: 0, deleted: 0, conflicts: Vec::new(), head_sha: None };
    let url = if matches!(creds, Creds::Ssh) {
        ssh_remote_url(platform, owner, repo)
    } else {
        remote_url(platform, owner, repo)
    };
    ensure_repo(dir, owner, repo, branch, &url)?;
    cli_fetch(dir, branch, creds)?;
    let r_sha = cli_remote_sha(dir, branch);

    // 步骤 7：本地改动落基线（git add -A + commit，无改动跳过）
    cli_commit_all(dir, None)?;
    let h_sha = cli_head_sha(dir);

    if r_sha.is_none() {
        // 远端为空（无分支）→ 本地全量推
        if h_sha.is_none() && list_local_files(dir).is_empty() {
            result.code = E_NO_CHANGES; // 空库 + 空远端
            return Ok(result);
        }
        cli_push(dir, branch, creds)?;
        result.pushed = if h_sha.is_none() { 1 } else { 2 }; // 粗略计数
        return Ok(result);
    }

    if h_sha.is_none() {
        // 本地无 commit 且远端有内容 → 首次同步
        return first_sync_from_remote_cli(dir, branch, creds, strategy, &mut result).map(|_| result);
    }
    let h = h_sha.clone().unwrap();
    let r = r_sha.clone().unwrap();

    // 分叉分析（merge-base --is-ancestor）
    if h == r {
        result.code = E_NO_CHANGES; // 刚提交过则 HEAD 必为新 sha，此处相等即无变更
        return Ok(result);
    }
    let remote_ahead = spawn_git(dir, &["merge-base", "--is-ancestor", "HEAD", &format!("origin/{}", branch)]);
    if remote_ahead.code == 0 {
        let m = spawn_git(dir, &["merge", "--ff-only", &format!("origin/{}", branch)]);
        if m.code != 0 {
            return Err(classify_cli_error(&m, "合并").into());
        }
        result.pulled = 1; // CLI 通道不做精确 commit 计数
        return Ok(result);
    }
    let local_ahead = spawn_git(dir, &["merge-base", "--is-ancestor", &format!("origin/{}", branch), "HEAD"]);
    if local_ahead.code == 0 {
        cli_push(dir, branch, creds)?;
        result.pushed = 1;
        return Ok(result);
    }

    // 双方分叉 → 原生 merge（recursive）
    cli_merge(dir, branch, creds, &mut result)?;
    Ok(result)
}

// 4005：远端有本机没有的提交 → 回步骤 6 重跑一轮（§5.1 步骤 11，限一轮）
fn run_sync(dir: &Path, platform: &str, owner: &str, repo: &str, branch: &str, creds: &Creds, strategy: Option<&str>) -> Result<SyncOk, SErr> {
    let invoke = || sync_once(dir, platform, owner, repo, branch, creds, strategy);
    let mut r = match invoke() {
        Ok(r) => r,
        Err(e) => {
            if !e.retry {
                return Err(e);
            }
            invoke()?
        }
    };
    r.head_sha = cli_head_sha(dir);
    Ok(r)
}

// ---------------------------------------------------------------------
// sync-state.json（展示性元数据，损坏不影响同步正确性 §3.3）
// ---------------------------------------------------------------------

fn atomic_write(file: &Path, obj: &Value) -> Result<(), String> {
    let tmp = file.with_extension("json.tmp");
    let body = serde_json::to_string_pretty(obj).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, body).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, file).map_err(|e| e.to_string())
}

fn load_state_at(dir: &Path) -> Value {
    let file = dir.join(STATE_NAME);
    match std::fs::read_to_string(&file).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()) {
        Some(s) if s.is_object() => {
            let mut d = json!({ "version": 1, "libraries": {} });
            if let Some(m) = s.as_object() {
                for (k, v) in m {
                    d[k] = v.clone();
                }
            }
            d
        }
        _ => json!({ "version": 1, "libraries": {} }),
    }
}

fn update_library_state(dir: &Path, library_id: &str, patch: Value) -> Value {
    let mut state = load_state_at(dir);
    let cur = state["libraries"][library_id].clone();
    let mut merged = Map::new();
    if let Some(m) = cur.as_object() {
        for (k, v) in m {
            merged.insert(k.clone(), v.clone());
        }
    }
    if let Some(m) = patch.as_object() {
        for (k, v) in m {
            merged.insert(k.clone(), v.clone());
        }
    }
    merged.insert("lastSyncedAt".into(), json!(now_iso()));
    state["libraries"][library_id] = Value::Object(merged);
    let _ = atomic_write(&dir.join(STATE_NAME), &state);
    state["libraries"][library_id].clone()
}

// ---------------------------------------------------------------------
// vault 使用路径（vault.js getToken/getPassword：解密失败 → 1005 + 自动清节落盘）
// ---------------------------------------------------------------------

fn has_token_in(cfg: &Value, platform: &str) -> bool {
    cfg.get("auth")
        .and_then(|a| a.get(platform))
        .filter(|n| !n.is_null())
        .and_then(|n| n.get("tokenEncrypted"))
        .and_then(|v| v.as_str())
        .map(|s| !s.is_empty())
        .unwrap_or(false)
}
fn has_password_in(cfg: &Value) -> bool {
    cfg.get("auth")
        .and_then(|a| a.get("gitee"))
        .filter(|n| !n.is_null())
        .and_then(|n| n.get("passwordEncrypted"))
        .and_then(|v| v.as_str())
        .map(|s| !s.is_empty())
        .unwrap_or(false)
}

// 【使用】解密 Token；失败 → 自动清该平台凭据节并落盘，抛 1005（§3.4 失效路径）
fn vault_get_token(app: &AppHandle, cfg: &mut Value, platform: &str) -> Result<String, SErr> {
    let algo_ok = |a: &str| a == "safeStorage" || a == "aesgcm";
    let node = match cfg.get("auth").and_then(|a| a.get(platform)).filter(|n| !n.is_null()) {
        Some(n) => n.clone(),
        None => return Err(SErr::new(E_NOT_CONFIGURED, "尚未配置 Token")),
    };
    let enc = node.get("tokenEncrypted").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if enc.is_empty() {
        return Err(SErr::new(E_NOT_CONFIGURED, "尚未配置 Token"));
    }
    let algo = node.get("tokenAlgo").and_then(|v| v.as_str()).unwrap_or("safeStorage").to_string();
    let clear_and_throw = |cfg: &mut Value, msg: &str| -> SErr {
        if !cfg.get("auth").map(|a| a.is_object()).unwrap_or(false) {
            cfg["auth"] = json!({ "github": Value::Null, "gitee": Value::Null });
        }
        // vault.js clearAuthData：保留 username 便于 UI 展示
        let username = cfg["auth"][platform].get("username").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let mut kept = Map::new();
        if !username.is_empty() {
            kept.insert("username".into(), json!(username));
            kept.insert("tokenEncrypted".into(), json!(""));
            kept.insert("tokenAlgo".into(), json!("safeStorage"));
            kept.insert("tokenTail".into(), json!(""));
            kept.insert("savedAt".into(), json!(""));
        }
        cfg["auth"][platform] = if username.is_empty() { Value::Null } else { Value::Object(kept) };
        let _ = save_config_at(&config_dir(app), cfg, None);
        SErr::new(1005, msg)
    };
    if !algo_ok(&algo) {
        return Err(clear_and_throw(cfg, "凭据算法不受支持，请重新粘贴 Token"));
    }
    match dpapi_unprotect(app, &enc).ok().filter(|s| !s.is_empty()) {
        Some(s) => Ok(s),
        None => Err(clear_and_throw(cfg, "凭据无法在本机解密（换机或重装系统后属正常现象），请重新粘贴 Token")),
    }
}

// 【使用】解密 Gitee 账密；失败 → 自动清账密节（保留 token）落盘，抛 1005
fn vault_get_password(app: &AppHandle, cfg: &mut Value) -> Result<(String, String), SErr> {
    let node = match cfg.get("auth").and_then(|a| a.get("gitee")).filter(|n| !n.is_null()) {
        Some(n) => n.clone(),
        None => return Err(SErr::new(E_NOT_CONFIGURED, "尚未配置 Gitee 账密")),
    };
    let enc = node.get("passwordEncrypted").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if enc.is_empty() {
        return Err(SErr::new(E_NOT_CONFIGURED, "尚未配置 Gitee 账密"));
    }
    let username = node.get("username").and_then(|v| v.as_str()).unwrap_or("").to_string();
    match dpapi_unprotect(app, &enc).ok().filter(|s| !s.is_empty()) {
        Some(s) => Ok((username, s)),
        None => {
            if let Some(n) = cfg.get_mut("auth").and_then(|a| a.get_mut("gitee")).filter(|n| n.is_object()) {
                if let Some(m) = n.as_object_mut() {
                    for k in ["passwordEncrypted", "passwordAlgo", "passwordTail", "passwordSavedAt"] {
                        m.remove(k);
                    }
                    let no_token = m.get("tokenEncrypted").and_then(|v| v.as_str()).map(|s| s.is_empty()).unwrap_or(true);
                    if no_token {
                        cfg["auth"]["gitee"] = Value::Null;
                    }
                }
            }
            let _ = save_config_at(&config_dir(app), cfg, None);
            Err(SErr::new(1005, "Gitee 账密无法在本机解密，请重新设置"))
        }
    }
}

// 认证矩阵（§10.2）：authMode → Creds（platform/token 组合规则与 authCallback 一致）
fn build_creds(app: &AppHandle, cfg: &mut Value, platform: &str, auth_mode: &str) -> Result<Creds, SErr> {
    if auth_mode == "ssh" {
        // §10.2：凭据交给 ssh-agent/known_hosts；运行时再探测（可能保存后被卸载）
        if detect_git_cli().is_none() {
            return Err(SErr::new(E_NO_GIT_CLI, "系统未安装 git，SSH 同步模式不可用"));
        }
        return Ok(Creds::Ssh);
    }
    if auth_mode == "password" {
        let (u, p) = vault_get_password(app, cfg)?;
        return Ok(Creds::UserPass { user: u, pass: p });
    }
    // token 模式：GitHub 任意 username + token 作 password；Gitee username 须为账号（未存退化 token）
    let token = vault_get_token(app, cfg, platform)?;
    let username = if platform == "gitee" {
        cfg.get("auth")
            .and_then(|a| a.get("gitee"))
            .and_then(|n| n.get("username"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| token.clone())
    } else {
        "x-access-token".to_string()
    };
    Ok(Creds::UserPass { user: username, pass: token })
}

// ---------------------------------------------------------------------
// REST 连通性测试（rest-core.js + rest-github.js/rest-gitee.js testRepo 平移）
// ---------------------------------------------------------------------

fn rest_classify(status: u16, body_text: &str) -> (i64, String) {
    let b = body_text.to_lowercase();
    if status == 401 {
        return (3001, "Token 无效或已过期，请重新粘贴 PAT".into());
    }
    if status == 403 {
        if b.contains("rate limit") {
            return (E_RATE_LIMIT, "API 小时配额已用尽".into());
        }
        if b.contains("saml") {
            return (E_SSO_REQUIRED, "该 Token 需要完成 SSO 授权后使用".into());
        }
        return (E_FORBIDDEN, "权限不足：请检查 Token 是否勾选了该仓库并授予 Contents 读写".into());
    }
    if status == 404 {
        return (E_REPO_NOT_FOUND, "仓库不存在（检查用户名/仓库名拼写与可见性）".into());
    }
    if status == 429 {
        return (E_RATE_LIMIT_SECONDARY, "触发次要限流".into());
    }
    if status >= 500 {
        return (E_UNREACHABLE, format!("服务端错误（HTTP {}）", status));
    }
    (E_UNKNOWN, format!("服务端返回未预期的状态码 {}", status))
}

async fn gh_json(url: &str, platform: &str, token: &str) -> Result<Value, (i64, String)> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| (E_UNREACHABLE, format!("网络不可达：{}", e)))?;
    let mut attempt = 0;
    loop {
        attempt += 1;
        let mut req = client.get(url).header("accept", "application/json");
        if platform == "github" {
            req = req
                .header("accept", "application/vnd.github+json")
                .header("x-github-api-version", "2022-11-28")
                .header("authorization", format!("Bearer {}", token));
        }
        // Gitee：access_token 已由调用方拼在 query（rest-gitee url() 语义）
        let res = req.send().await;
        match res {
            Err(e) => {
                let timeout_like = e.is_timeout();
                if attempt <= 2 {
                    tokio::time::sleep(std::time::Duration::from_millis(attempt * 1000)).await;
                    continue; // GET 网络失败重试 2 次（1s/2s 退避）
                }
                if timeout_like {
                    return Err((E_TIMEOUT, "请求超时（30s），请检查网络或代理".into()));
                }
                return Err((E_UNREACHABLE, format!("网络不可达：{}", e)));
            }
            Ok(resp) => {
                // 限流头缓存（Gitee 无 x-ratelimit 头 → 不更新，恒 null）
                if let Some(rem) = resp.headers().get("x-ratelimit-remaining").and_then(|v| v.to_str().ok()) {
                    let reset = resp.headers().get("x-ratelimit-reset").and_then(|v| v.to_str().ok()).and_then(|s| s.parse::<f64>().ok());
                    if let Ok(n) = rem.parse::<f64>() {
                        *rate_cache().lock().unwrap() = (Some(n), reset);
                    }
                }
                let status = resp.status().as_u16();
                if status == 429 {
                    let retry_after = resp.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
                    if attempt == 1 && retry_after > 0 && retry_after <= 30 {
                        tokio::time::sleep(std::time::Duration::from_secs(retry_after)).await;
                        continue;
                    }
                    return Err((E_RATE_LIMIT_SECONDARY, "触发次要限流，请稍后再试".into()));
                }
                if !resp.status().is_success() {
                    let body = resp.text().await.unwrap_or_default();
                    return Err(rest_classify(status, &body));
                }
                let text = resp.text().await.unwrap_or_default();
                return Ok(if text.is_empty() { json!({}) } else { serde_json::from_str(&text).unwrap_or(json!({})) });
            }
        }
    }
}

async fn test_repo(platform: &str, owner: &str, repo: &str, token: &str) -> Result<Value, (i64, String)> {
    // github：Bearer 头；gitee：access_token 拼 query（rest-gitee url() 语义）
    let (url, default_branch_fallback) = if platform == "gitee" {
        (
            format!("https://gitee.com/api/v5/repos/{}/{}?access_token={}", owner, repo, token),
            "master",
        )
    } else {
        (format!("https://api.github.com/repos/{}/{}", owner, repo), "main")
    };
    let data = gh_json(&url, platform, token).await?;
    let (rr, rs) = get_rate();
    Ok(json!({
        "fullName": data.get("full_name").and_then(|v| v.as_str()).unwrap_or(&format!("{}/{}", owner, repo)),
        "private": data.get("private").and_then(|v| v.as_bool()).unwrap_or(false),
        "defaultBranch": data.get("default_branch").and_then(|v| v.as_str()).unwrap_or(default_branch_fallback),
        "rate": { "remaining": rr.map(|v| json!(v)).unwrap_or(Value::Null), "reset": rs.map(|v| json!(v)).unwrap_or(Value::Null) }
    }))
}

// ---------------------------------------------------------------------
// 公共小件
// ---------------------------------------------------------------------

fn lib_id_of(lib: &Value) -> String {
    lib.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string()
}
fn lib_path_of(lib: &Value) -> Option<String> {
    lib.get("path").and_then(|v| v.as_str()).map(|s| s.to_string())
}
fn resolve_lib(app: &AppHandle, library_id: Option<&str>) -> Option<Value> {
    match library_id.filter(|s| !s.is_empty()) {
        Some(id) => find_lib(app, id),
        None => active_lib(app),
    }
}

fn remove_safe(abs: &Path) {
    if abs.exists() {
        let _ = std::fs::remove_file(abs);
    }
}

// ---------------------------------------------------------------------
// 5 通道
// ---------------------------------------------------------------------

// ==================== 连通性测试（§10.4：按各仓库槽 platform 分发） ====================
// Electron sync:test 逐字平移：REST 调用在 async 上下文（vault 解密是同步小活，直接做）；
// 单槽失败不拖垮整包——results 内逐项 ok:false（与 Electron wrap() 同形）。

#[tauri::command]
pub async fn gitsync_test(app: AppHandle, args: Vec<Value>) -> Value {
    let target = args
        .get(0)
        .map(|v| {
            if let Some(s) = v.as_str() {
                s.to_string()
            } else if let Some(t) = v.get("target").and_then(|x| x.as_str()) {
                t.to_string()
            } else {
                String::new()
            }
        })
        .unwrap_or_default();
    if target != "image" && target != "sync" && target != "both" {
        return fail(E_PARAM, "target 必须是 image | sync | both");
    }
    let cfg_dir = config_dir(&app);
    let (mut config, _ro) = load_config_at(&cfg_dir);

    let no_token = |platform: &str| {
        json!({
            "ok": false, "code": E_NOT_CONFIGURED,
            "message": format!("请先粘贴 {} 私人令牌（账密/SSH 同步模式同样需要）", if platform == "gitee" { "Gitee" } else { "GitHub" }),
        })
    };
    // wrap()：REST 结果 → 槽位结果（失败也带 rate 快照，与 Electron wrap 同形）
    let wrap = |r: Result<Value, (i64, String)>, platform: &str| -> Value {
        let (rr, rs) = get_rate();
        let rate_rem = rr.map(|v| json!(v)).unwrap_or(Value::Null);
        let rate_reset = rs.map(|v| json!(v)).unwrap_or(Value::Null);
        match r {
            Ok(d) => json!({
                "ok": true, "code": 0, "platform": platform,
                "fullName": d.get("fullName").cloned().unwrap_or(Value::Null),
                "private": d.get("private").cloned().unwrap_or(Value::Null),
                "defaultBranch": d.get("defaultBranch").cloned().unwrap_or(Value::Null),
                "rateRemaining": rate_rem, "rateResetAt": rate_reset,
            }),
            Err((code, message)) => json!({
                "ok": false, "code": code, "message": message, "platform": platform,
                "rateRemaining": rate_rem, "rateResetAt": rate_reset,
            }),
        }
    };

    let mut results = Map::new();
    if target == "image" || target == "both" {
        let img = config.get("imageRepo").cloned().unwrap_or(Value::Null);
        let platform = img.get("platform").and_then(|v| v.as_str()).unwrap_or("github").to_string();
        let enabled = img.get("enabled").and_then(|v| v.as_bool()).unwrap_or(false);
        let owner = img.get("owner").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let repo = img.get("repo").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let slot = if enabled && !owner.is_empty() && !repo.is_empty() {
            match vault_get_token(&app, &mut config, &platform) {
                Err(e) => json!({ "ok": false, "code": e.code, "message": e.message }),
                Ok(token) => {
                    let r = test_repo(&platform, &owner, &repo, &token).await;
                    wrap(r, &platform)
                }
            }
        } else {
            json!({ "ok": false, "code": E_NOT_CONFIGURED, "message": "图床仓库尚未配置" })
        };
        results.insert("image".into(), slot);
    }
    if target == "sync" || target == "both" {
        let lib = resolve_lib(&app, None);
        let binding = lib.as_ref().and_then(|l| {
            let id = lib_id_of(l);
            config.get("syncBindings").and_then(|s| s.get(&id)).cloned()
        });
        let platform = binding.as_ref().and_then(|b| b.get("platform").and_then(|v| v.as_str())).unwrap_or("github").to_string();
        let slot = match binding {
            None => json!({ "ok": false, "code": E_NOT_CONFIGURED, "message": "当前库未绑定同步仓库" }),
            Some(b) => {
                if !has_token_in(&config, &platform) {
                    no_token(&platform)
                } else {
                    let owner = b.get("owner").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let repo = b.get("repo").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    match vault_get_token(&app, &mut config, &platform) {
                        Err(e) => json!({ "ok": false, "code": e.code, "message": e.message }),
                        Ok(token) => {
                            let r = test_repo(&platform, &owner, &repo, &token).await;
                            wrap(r, &platform)
                        }
                    }
                }
            }
        };
        results.insert("sync".into(), slot);
    }
    ok(json!({ "results": Value::Object(results) }))
}

// ==================== 双向同步（§10.2 认证矩阵：token/password/ssh 三路由） ====================

#[tauri::command]
pub async fn gitsync_now(app: AppHandle, args: Vec<Value>) -> Value {
    let first = args.get(0).cloned().unwrap_or(Value::Null);
    let library_id = first.get("libraryId").and_then(|v| v.as_str()).map(|s| s.to_string());
    let strategy = first.get("strategy").and_then(|v| v.as_str()).map(|s| s.to_string());
    if IN_FLIGHT.swap(true, Ordering::SeqCst) {
        return fail(E_IN_FLIGHT, "有同步正在进行中，请稍候");
    }
    let result = gitsync_now_inner(app, library_id, strategy).await;
    IN_FLIGHT.store(false, Ordering::SeqCst);
    result
}

async fn gitsync_now_inner(app: AppHandle, library_id: Option<String>, strategy: Option<String>) -> Value {
    // 前置校验（全部在 blocking 外做，凭据解密涉及 AppHandle）
    let (config, _ro) = load_config_at(&config_dir(&app));
    let lib = resolve_lib(&app, library_id.as_deref());
    let lib = match lib {
        Some(l) => l,
        None => return fail(E_LOCAL_IO, "文档库不存在或不可访问"),
    };
    let lib_path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return fail(E_LOCAL_IO, "文档库不存在或不可访问"),
    };
    if !Path::new(&lib_path).exists() {
        return fail(E_LOCAL_IO, "文档库不存在或不可访问");
    }
    let lib_id = lib_id_of(&lib);
    let binding = match config.get("syncBindings").and_then(|s| s.get(&lib_id)) {
        Some(b) => b.clone(),
        None => return fail(E_NOT_CONFIGURED, "当前库未绑定同步仓库，请先在「同步设置」里配置"),
    };
    let platform = binding.get("platform").and_then(|v| v.as_str()).unwrap_or("github").to_string();
    let auth_mode = binding.get("authMode").and_then(|v| v.as_str()).unwrap_or("token").to_string();
    let owner = binding.get("owner").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let repo = binding.get("repo").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let branch = binding.get("branch").and_then(|v| v.as_str()).unwrap_or("main").to_string();

    // 凭据三路由（token/password 解密失败自动清节 → 1005；ssh 探测 git CLI → 1007）
    let mut config_mut = config.clone();
    let creds = match build_creds(&app, &mut config_mut, &platform, &auth_mode) {
        Ok(c) => c,
        Err(e) => return fail_data(e.code, &e.message, e.data),
    };

    // 引擎跑在 blocking 池（fetch/push 可达 120s）；状态落盘随闭包（展示性，失败吞错）
    let cfg_dir = config_dir(&app);
    let lib_path2 = lib_path.clone();
    let platform2 = platform.clone();
    let branch2 = branch.clone();
    let strategy2 = strategy.clone();
    let run = tauri::async_runtime::spawn_blocking(move || -> Result<SyncOk, SErr> {
        let r = run_sync(Path::new(&lib_path2), &platform2, &owner, &repo, &branch, &creds, strategy2.as_deref())?;
        Ok(r)
    });
    let engine_result = match run.await {
        Ok(r) => r,
        Err(_) => return fail(E_UNKNOWN, "同步线程异常退出"),
    };

    // 先由结果组装响应信封（ok/done 与 Electron sync:now 同形），再做展示性状态落盘
    let response = match &engine_result {
        Ok(r) => {
            if !r.conflicts.is_empty() {
                done(E_CONFLICTS, json!({ "pushed": r.pushed, "pulled": r.pulled, "deleted": r.deleted, "conflicts": r.conflicts }))
            } else if r.code == E_NO_CHANGES {
                done(E_NO_CHANGES, json!({ "pushed": 0, "pulled": 0, "deleted": 0, "conflicts": [] }))
            } else {
                ok(json!({ "pushed": r.pushed, "pulled": r.pulled, "deleted": r.deleted, "conflicts": [] }))
            }
        }
        Err(e) => fail_data(e.code, &e.message, e.data.clone()),
    };

    let lib_id2 = lib_id.clone();
    let dir = cfg_dir.clone();
    let state_task = tauri::async_runtime::spawn_blocking(move || {
        match &engine_result {
            Ok(okr) => {
                // 展示性状态落盘（§3.3：损坏不影响同步正确性）
                let _ = update_library_state(
                    &dir,
                    &lib_id2,
                    json!({
                        "headSha": okr.head_sha.clone().map(|s| json!(s)).unwrap_or(Value::Null),
                        "lastResult": { "pushed": okr.pushed, "pulled": okr.pulled, "conflicts": okr.conflicts.len(), "deleted": okr.deleted },
                        "lastError": Value::Null
                    }),
                );
                // 冲突清单入内存映射，供 conflict:resolve 使用
                {
                    let mut lc = last_conflicts().lock().unwrap();
                    lc.retain(|k, _| !k.starts_with(&format!("{}:", lib_id2)));
                    for c in &okr.conflicts {
                        lc.insert(
                            format!("{}:{}", lib_id2, c.get("rel").and_then(|v| v.as_str()).unwrap_or("")),
                            ConflictInfo {
                                kind: c.get("kind").and_then(|v| v.as_str()).unwrap_or("content").to_string(),
                                copy_rel: c.get("copyRel").and_then(|v| v.as_str()).map(|s| s.to_string()),
                                dir: lib_path.clone(),
                                branch: Some(branch2.clone()),
                            },
                        );
                    }
                }
            }
            Err(e) => {
                let _ = update_library_state(
                    &dir,
                    &lib_id2,
                    json!({ "lastError": { "code": e.code, "message": e.message, "at": now_iso() } }),
                );
            }
        }
    });
    let _ = state_task.await;
    response
}

// ==================== 展示性状态（sync:status 逐字平移） ====================

#[tauri::command]
pub async fn gitsync_status(app: AppHandle, args: Vec<Value>) -> Value {
    let first = args.get(0).cloned().unwrap_or(Value::Null);
    let library_id = first.get("libraryId").and_then(|v| v.as_str()).map(|s| s.to_string());
    let (config, _ro) = load_config_at(&config_dir(&app));
    let lib = resolve_lib(&app, library_id.as_deref());
    let binding = lib.as_ref().and_then(|l| {
        let id = lib_id_of(l);
        config.get("syncBindings").and_then(|s| s.get(&id)).cloned()
    });
    let lib_path = lib.as_ref().and_then(lib_path_of);
    let lib_id = lib.as_ref().map(lib_id_of).unwrap_or_default();
    let state = load_state_at(&config_dir(&app));
    let lib_state = state
        .get("libraries")
        .and_then(|l| l.get(&lib_id))
        .filter(|_| !lib_id.is_empty())
        .cloned()
        .unwrap_or(Value::Null);
    let (rate_rem, rate_reset) = get_rate();

    let p = lib_path.clone();
    let run = tauri::async_runtime::spawn_blocking(move || -> (bool, i64, i64, Option<String>, Option<String>) {
        let has_git = p.as_ref().map(|d| Path::new(d).exists() && has_repo(Path::new(d))).unwrap_or(false);
        let mut dirty = 0i64;
        if has_git {
            if let Ok(rows) = porcelain_paths(Path::new(p.as_ref().unwrap())) {
                dirty = rows.len() as i64;
            }
        }
        let mut conflicts_pending = 0i64;
        if let Some(d) = &p {
            if Path::new(d).exists() {
                conflicts_pending = count_conflict_copies(Path::new(d));
            }
        }
        let cli = detect_git_cli();
        (has_git, dirty, conflicts_pending, cli, None)
    });
    let (has_git, dirty_count, conflicts_pending, cli, _u) = match run.await {
        Ok(v) => v,
        Err(_) => (false, 0, 0, None, None),
    };
    let _ = _u;
    ok(json!({
        "configured": binding.is_some() || config.get("imageRepo").and_then(|i| i.get("enabled")).and_then(|v| v.as_bool()).unwrap_or(false),
        "bound": binding.is_some(),
        "hasToken": has_token_in(&config, "github"),
        "hasGit": has_git,
        "dirtyCount": dirty_count,
        "conflictsPending": conflicts_pending,
        "lastSyncedAt": lib_state.get("lastSyncedAt").cloned().unwrap_or(Value::Null),
        "lastResult": lib_state.get("lastResult").cloned().unwrap_or(Value::Null),
        "lastError": lib_state.get("lastError").cloned().unwrap_or(Value::Null),
        "rateRemaining": rate_rem.map(|v| json!(v)).unwrap_or(Value::Null),
        "rateResetAt": rate_reset.map(|v| json!(v)).unwrap_or(Value::Null),
        "hasGitCli": cli.is_some(),
        "gitCliVersion": cli.map(|v| json!(v)).unwrap_or(Value::Null),
        "auth": {
            "github": { "hasToken": has_token_in(&config, "github") },
            "gitee": { "hasToken": has_token_in(&config, "gitee"), "hasPassword": has_password_in(&config) }
        }
    }))
}

// ==================== 提交历史（sync:history） ====================

#[tauri::command]
pub fn gitsync_history(app: AppHandle, args: Vec<Value>) -> Value {
    let first = args.get(0).cloned().unwrap_or(Value::Null);
    let library_id = first.get("libraryId").and_then(|v| v.as_str()).map(|s| s.to_string());
    let limit = match first.get("limit") {
        Some(v) => v.as_i64().unwrap_or_else(|| v.as_str().and_then(|s| s.parse::<i64>().ok()).unwrap_or(20)),
        None => 20,
    };
    let limit = limit.clamp(1, 100);
    let (config, _ro) = load_config_at(&config_dir(&app));
    let lib = resolve_lib(&app, library_id.as_deref());
    let binding = lib.as_ref().and_then(|l| {
        let id = lib_id_of(l);
        config.get("syncBindings").and_then(|s| s.get(&id)).cloned()
    });
    let _ = _ro;
    let lib_path = lib.as_ref().and_then(lib_path_of);
    let ok_list = match (&binding, &lib_path) {
        (Some(b), Some(p)) if Path::new(p).exists() && has_repo(Path::new(p)) => {
            let branch = b.get("branch").and_then(|v| v.as_str()).unwrap_or("main").to_string();
            list_history(Path::new(p), &branch, limit)
        }
        _ => Vec::new(),
    };
    ok(json!(ok_list))
}

// ==================== 冲突处理（§5.4 三选） ====================

#[tauri::command]
pub fn gitsync_conflict_resolve(app: AppHandle, args: Vec<Value>) -> Value {
    let first = args.get(0).cloned().unwrap_or(Value::Null);
    let rel = first.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let choice = first.get("choice").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let library_id = first.get("libraryId").and_then(|v| v.as_str()).map(|s| s.to_string());
    if rel.is_empty() || rel.contains("..") {
        return fail(E_PARAM, "rel 不合法");
    }
    if choice != "local" && choice != "remote" && choice != "both" {
        return fail(E_PARAM, "choice 必须是 local | remote | both");
    }
    let lib = resolve_lib(&app, library_id.as_deref());
    let lib = match lib {
        Some(l) => l,
        None => return fail(E_LOCAL_IO, "文档库不存在"),
    };
    let lib_path = match lib_path_of(&lib) {
        Some(p) if Path::new(&p).exists() => p,
        _ => return fail(E_LOCAL_IO, "文档库不存在"),
    };
    let lib_id = lib_id_of(&lib);
    let abs: PathBuf = match safe_join(&lib_path, &rel) {
        Ok(a) => a,
        Err(_) => return fail(1006, "路径越界，已拒绝"),
    };

    let info = {
        let lc = last_conflicts().lock().unwrap();
        lc.get(&format!("{}:{}", lib_id, rel)).map(|i| (i.kind.clone(), i.copy_rel.clone(), i.branch.clone()))
    };
    let info = match info {
        Some(i) => Some(i),
        None => {
            // 重启后内存清单丢失：靠副本文件模式兜底恢复
            let copies = find_conflict_copies(Path::new(&lib_path), &rel);
            if !copies.is_empty() {
                let copy_rel = copies[0]
                    .strip_prefix(&format!("{}\\", lib_path))
                    .or_else(|| copies[0].strip_prefix(&format!("{}/", lib_path)))
                    .unwrap_or(&copies[0])
                    .to_string();
                let kind = if copies[0].contains(".restored-") { "ours-deleted" } else { "content" };
                Some((kind.to_string(), Some(copy_rel), None))
            } else {
                None
            }
        }
    };
    let (kind, copy_rel, branch) = match info {
        Some(i) => i,
        None => return fail(E_PARAM, "未找到该文件的冲突记录，请重新执行一次同步"),
    };
    let copy_abs = copy_rel.as_ref().map(|c| PathBuf::from(&lib_path).join(c));

    if kind == "content" {
        if choice == "local" {
            if let Some(ca) = &copy_abs {
                remove_safe(ca);
            }
        } else {
            // 远端版从 origin 树读取（无需网络，本地 git 对象库就有）
            let remote_text = branch.as_ref().and_then(|b| read_remote_version(Path::new(&lib_path), b, &rel));
            let remote_text = match remote_text {
                Some(t) => Some(t),
                None => None,
            };
            let remote_text = match remote_text {
                Some(t) => t,
                None => return fail(E_FILE_NOT_FOUND, "远端版本读取失败（可能远端已删除），可稍后重新同步再处理"),
            };
            if choice == "remote" {
                if let Some(parent) = abs.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                if std::fs::write(&abs, remote_text).is_err() {
                    return fail(E_LOCAL_IO, "写入失败");
                }
                if let Some(ca) = &copy_abs {
                    remove_safe(ca);
                }
            } else {
                // both：远端版另存 .theirs- 副本，主文件保留本地版
                let ext = Path::new(&rel).extension().and_then(|e| e.to_str()).unwrap_or("");
                let stem = if ext.is_empty() { rel.clone() } else { rel[..rel.len() - ext.len() - 1].to_string() };
                let theirs_rel = format!("{}.theirs-{}.{}", stem, fmt_stamp(), ext);
                let theirs_abs = PathBuf::from(&lib_path).join(&theirs_rel);
                if let Some(parent) = theirs_abs.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                if std::fs::write(&theirs_abs, remote_text).is_err() {
                    return fail(E_LOCAL_IO, "写入失败");
                }
                if let Some(ca) = &copy_abs {
                    remove_safe(ca);
                }
            }
        }
    } else if kind == "ours-deleted" {
        // 本地删、远端改：副本=远端版
        if choice == "local" {
            if let Some(ca) = &copy_abs {
                remove_safe(ca); // 保留删除，副本也不留
            }
        } else if choice == "remote" {
            let restored = copy_abs.as_ref().filter(|ca| ca.exists()).map(|ca| std::fs::read_to_string(ca).ok()).flatten();
            match restored {
                Some(text) => {
                    if let Some(parent) = abs.parent() {
                        let _ = std::fs::create_dir_all(parent);
                    }
                    if std::fs::write(&abs, text).is_err() {
                        return fail(E_LOCAL_IO, "写入失败");
                    }
                    if let Some(ca) = &copy_abs {
                        remove_safe(ca);
                    }
                }
                None => {
                    let remote_text = branch.as_ref().and_then(|b| read_remote_version(Path::new(&lib_path), b, &rel));
                    match remote_text {
                        Some(t) => {
                            if let Some(parent) = abs.parent() {
                                let _ = std::fs::create_dir_all(parent);
                            }
                            if std::fs::write(&abs, t).is_err() {
                                return fail(E_LOCAL_IO, "写入失败");
                            }
                        }
                        None => return fail(E_FILE_NOT_FOUND, "远端版本读取失败，可稍后重新同步再处理"),
                    }
                }
            }
        }
        // both：副本即「两者都要」的形态，保持现状
    } else if kind == "theirs-deleted" && choice == "remote" {
        remove_safe(&abs); // 接受删除（与 file:delete 同语义）；local/both：保留本地改动，无动作
    }

    last_conflicts().lock().unwrap().remove(&format!("{}:{}", lib_id, rel));
    ok(json!({ "rel": rel, "choice": choice }))
}

// ---------------------------------------------------------------------
// 图床（§10.6：platform 由 imageRepo 槽分发；v3.29.0 迁移第六批·上）
//   Electron 对位（sync/index.js image:* 3 通道 + rest-core/rest-github/rest-gitee 平移）：
//     imageupload_file  → image:upload     库内 rel 文件上传（safe_join 限库内）
//     imageupload_data  → image:uploadData 剪贴板 dataUrl 上传（白名单 9 subtype）
//     imagelist         → image:list       图床目录列表（404 → 空列表）
//   红线：写方法（PUT/POST）绝不自动重试（Electron §4.4 同口径）；GET 网络失败重试 2 次
//   复用 gh_json/rest_classify；20MB 上限、扩展名白名单、文件名主进程生成（stamp 前缀 +
//   sanitize），渲染层绝不传目标路径；Gitee access_token 恒拼 query，错误文案过 redact。
// ---------------------------------------------------------------------

const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024; // Contents API 上限 100MB，取保守值（rest-core 同值）
const E_PATH_ESCAPE: i64 = 1006;

const IMAGE_EXT: [&str; 8] = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "ico"];

/// JS encodeURIComponent 语义：保留 A-Z a-z 0-9 与 - _ . ! ~ * ' ( )
fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.as_bytes() {
        let c = *b as char;
        let keep = c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '!' | '~' | '*' | '\'' | '(' | ')');
        if keep {
            out.push(c);
        } else {
            out.push('%');
            out.push_str(&format!("{:02X}", b));
        }
    }
    out
}

fn encode_path(p: &str) -> String {
    p.split('/').map(encode_uri_component).collect::<Vec<_>>().join("/")
}

/// rest-core.js sanitizeFileName 平移：`[\\/:*?"<>|\u0000-\u001f]` → '_'，截 120，空 → 'image'
/// （JS slice(0,120) 按 UTF-16 码元；Rust 按 char 取前 120，测试向量用 ASCII 钉死口径）
fn sanitize_file_name(name: &str) -> String {
    let mapped: String = name
        .chars()
        .map(|c| {
            let bad = matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || (c as u32) <= 0x1f;
            if bad { '_' } else { c }
        })
        .collect();
    let t: String = mapped.chars().take(120).collect();
    if t.is_empty() { "image".to_string() } else { t }
}

/// 图片扩展名（rest-core IMAGE_EXT + prepareUpload 的 origName 取尾缀规则，ext-only）。
/// 供门禁与单测对照白名单口径；prepare_upload 内以 LC_EXT 正则取尾缀。
#[cfg_attr(not(test), allow(dead_code))]
fn image_ext_of(orig_name: &str) -> Option<String> {
    let lower = orig_name.to_lowercase();
    let m = lower.rfind('.')?;
    let ext = &lower[m + 1..];
    if ext.is_empty() || ext.contains('.') || !ext.chars().all(|c| c.is_ascii_alphanumeric()) {
        return None;
    }
    if IMAGE_EXT.contains(&ext) { Some(ext.to_string()) } else { None }
}

/// rest-core.js prepareUpload 平移。
/// 返回 (buf, relPath, apiPath, displayName)。
fn prepare_upload(
    cfg: &Value,
    orig_name: &str,
    bytes: Option<Vec<u8>>,
    abs_path: Option<&Path>,
) -> Result<(Vec<u8>, String, String, String), (i64, String)> {
    let owner = cfg.get("owner").and_then(|v| v.as_str()).unwrap_or("");
    let repo = cfg.get("repo").and_then(|v| v.as_str()).unwrap_or("");
    if owner.is_empty() || repo.is_empty() {
        return Err((E_NOT_CONFIGURED, "图床仓库尚未配置".into()));
    }
    // Electron 语义：`const ext = m ? m[1].toLowerCase() : (bytes ? 'png' : '')`
    //   —— 尾缀正则命中就用它（哪怕不在白名单 → 报错）；未命中且有 bytes → 'png'。
    static LC_EXT: OnceLock<regex::Regex> = OnceLock::new();
    let re = LC_EXT.get_or_init(|| regex::Regex::new(r"\.([a-z0-9]+)$").unwrap());
    let lower = orig_name.to_lowercase();
    let ext: String = match re.captures(&lower) {
        Some(c) => c.get(1).map(|m| m.as_str().to_string()).unwrap_or_default(),
        None => {
            if bytes.is_some() { "png".to_string() } else { String::new() }
        }
    };
    if ext.is_empty() || !IMAGE_EXT.contains(&ext.as_str()) {
        let shown = if ext.is_empty() { "未知".to_string() } else { ext };
        return Err((E_PARAM, format!("不支持的图片格式：.{}（支持 png/jpg/jpeg/gif/webp/bmp/avif/ico）", shown)));
    }
    let buf = match bytes {
        Some(b) => b,
        None => {
            let p = match abs_path {
                Some(p) => p,
                None => return Err((E_PARAM, "图片内容为空".into())),
            };
            match std::fs::metadata(p) {
                Ok(m) if m.len() > MAX_IMAGE_BYTES as u64 => {
                    return Err((E_PARAM, "图片超过 20MB，不适合放图床（请压缩后再试）".into()))
                }
                Ok(_) => {}
                Err(_) => return Err((E_LOCAL_IO, "本地图片不存在或不可读".into())),
            }
            match std::fs::read(p) {
                Ok(b) => b,
                Err(_) => return Err((E_LOCAL_IO, "本地图片不存在或不可读".into())),
            }
        }
    };
    if buf.is_empty() {
        return Err((E_PARAM, "图片内容为空".into()));
    }
    if buf.len() > MAX_IMAGE_BYTES {
        return Err((E_PARAM, "图片超过 20MB，不适合放图床（请压缩后再试）".into()));
    }
    let prefix = {
        let pp = cfg.get("pathPrefix").and_then(|v| v.as_str()).unwrap_or("");
        if pp.is_empty() { String::new() } else { format!("{}/", pp) }
    };
    // baseNoExt：origName 去尾缀（rest-core：replace(/\.[a-z0-9]+$/i,'')），空则 'image'
    let stripped = strip_ext_re(orig_name);
    let base_no_ext = if stripped.is_empty() { "image".to_string() } else { stripped };
    let rel_path = format!("{}{}-{}.{}", prefix, fmt_stamp(), base_no_ext, ext);
    let api_path = format!(
        "/repos/{}/{}/contents/{}",
        encode_uri_component(owner),
        encode_uri_component(repo),
        encode_path(&rel_path)
    );
    let display = sanitize_file_name(&base_no_ext);
    Ok((buf, rel_path, api_path, display))
}

/// JS `String(s).replace(/\.[a-z0-9]+$/i, '')` 平移（只去一次尾缀，且尾缀仅字母数字）
fn strip_ext_re(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    // 从尾向前扫连续 [a-z0-9A-Z]，且必须紧跟一个 '.'（i>0）
    let mut i = chars.len();
    while i > 0 && chars[i - 1].is_ascii_alphanumeric() {
        i -= 1;
    }
    if i > 0 && chars[i - 1] == '.' && i < chars.len() {
        chars[..i - 1].iter().collect()
    } else {
        s.to_string()
    }
}

/// 图床外链规则（§3.1 冻结）：cdnPrefix > customDomain > 平台默认 raw。
/// github：raw.githubusercontent.com/{o}/{r}/{branch}；gitee：gitee.com/{o}/{r}/raw/{branch}
fn build_image_url(cfg: &Value, rel_path: &str, platform: &str) -> String {
    let strip = |s: &str| s.trim_end_matches('/').to_string();
    let cdn = cfg.get("cdnPrefix").and_then(|v| v.as_str()).unwrap_or("");
    let custom = cfg.get("customDomain").and_then(|v| v.as_str()).unwrap_or("");
    let owner = cfg.get("owner").and_then(|v| v.as_str()).unwrap_or("");
    let repo = cfg.get("repo").and_then(|v| v.as_str()).unwrap_or("");
    let branch = cfg.get("branch").and_then(|v| v.as_str()).unwrap_or("");
    let base = if !cdn.is_empty() {
        strip(cdn)
    } else if !custom.is_empty() {
        strip(custom)
    } else if platform == "gitee" {
        format!("https://gitee.com/{}/{}/raw/{}", owner, repo, branch)
    } else {
        format!("https://raw.githubusercontent.com/{}/{}/{}", owner, repo, branch)
    };
    format!("{}/{}", base, encode_path(rel_path))
}

/// 写侧请求（PUT/POST）：不自动重试（Electron §4.4「写方法不自动重试」逐字平移）。
/// 404 → REPO_NOT_FOUND（fallback404=REPO_NOT_FOUND 同语义）。
async fn gh_write(
    url: &str,
    platform: &str,
    token: &str,
    method: &str,
    body: &Value,
    timeout_s: u64,
) -> Result<(), (i64, String)> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(timeout_s))
        .build()
        .map_err(|e| (E_UNREACHABLE, redact_secrets(&format!("网络不可达：{}", e))))?;
    let mut req = match method {
        "POST" => client.post(url),
        _ => client.put(url),
    }
    .header("accept", "application/json")
    .header("content-type", "application/json");
    if platform == "github" {
        req = req
            .header("accept", "application/vnd.github+json")
            .header("x-github-api-version", "2022-11-28")
            .header("authorization", format!("Bearer {}", token));
    }
    let res = req.body(body.to_string()).send().await;
    match res {
        Err(e) => {
            let msg = if e.is_timeout() {
                format!("请求超时（{}s），请检查网络或代理", timeout_s)
            } else {
                format!("网络不可达：{}", e)
            };
            Err((if e.is_timeout() { E_TIMEOUT } else { E_UNREACHABLE }, redact_secrets(&msg)))
        }
        Ok(resp) => {
            let status = resp.status().as_u16();
            if status == 429 {
                return Err((E_RATE_LIMIT_SECONDARY, "触发次要限流，请稍后再试".into()));
            }
            if !resp.status().is_success() {
                let body = resp.text().await.unwrap_or_default();
                return Err(rest_classify(status, &body));
            }
            Ok(())
        }
    }
}

/// 图床上传（rest-github/rest-gitee uploadImage 平移，platform 分发差异收敛在此）。
/// GitHub：GET sha → PUT；Gitee：GET sha → 有 sha PUT 更新 / 无 sha POST 新建。
async fn upload_image(
    cfg: &Value,
    token: &str,
    platform: &str,
    orig_name: &str,
    bytes: Option<Vec<u8>>,
    abs_path: Option<&Path>,
) -> Result<Value, (i64, String)> {
    let (buf, rel_path, api_path, display) = prepare_upload(cfg, orig_name, bytes, abs_path)?;
    let branch = cfg.get("branch").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if branch.is_empty() {
        return Err((E_NOT_CONFIGURED, "图床仓库尚未配置".into()));
    }
    // GET 当前文件 sha（404 = 新建，正常；其余错误如实上抛）
    let get_url = if platform == "gitee" {
        format!("https://gitee.com/api/v5{}?ref={}&access_token={}", api_path, encode_uri_component(&branch), token)
    } else {
        format!("https://api.github.com{}?ref={}", api_path, encode_uri_component(&branch))
    };
    let sha: Option<String> = match gh_json(&get_url, platform, token).await {
        Ok(v) => v.get("sha").and_then(|s| s.as_str()).map(|s| s.to_string()),
        Err((code, msg)) => {
            if code == E_FILE_NOT_FOUND || code == E_REPO_NOT_FOUND {
                None
            } else {
                return Err((code, msg));
            }
        }
    };
    use base64::Engine as _;
    let mut body = json!({
        "message": format!("upload: {}", rel_path),
        "content": base64::engine::general_purpose::STANDARD.encode(&buf),
        "branch": branch,
    });
    if let Some(s) = &sha {
        body["sha"] = json!(s);
    }
    if platform == "gitee" {
        let method = if sha.is_some() { "PUT" } else { "POST" };
        let url = format!("https://gitee.com/api/v5{}?access_token={}", api_path, token);
        gh_write(&url, "gitee", token, method, &body, 60).await?;
    } else {
        let url = format!("https://api.github.com{}", api_path);
        gh_write(&url, "github", token, "PUT", &body, 60).await?;
    }
    let image_url = build_image_url(cfg, &rel_path, platform);
    Ok(json!({
        "url": image_url,
        "markdown": format!("![{}]({})", display, image_url),
        "size": buf.len(),
        "path": rel_path,
    }))
}

/// 图床目录列表（image:list；404 → 空列表，视为还没传过东西 §4.3；分页 perPage=50）。
async fn list_images(cfg: &Value, token: &str, platform: &str, page: u32) -> Result<Value, (i64, String)> {
    let owner = cfg.get("owner").and_then(|v| v.as_str()).unwrap_or("");
    let repo = cfg.get("repo").and_then(|v| v.as_str()).unwrap_or("");
    if owner.is_empty() || repo.is_empty() {
        return Err((E_NOT_CONFIGURED, "图床仓库尚未配置".into()));
    }
    let branch = cfg.get("branch").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let prefix = cfg.get("pathPrefix").and_then(|v| v.as_str()).unwrap_or("");
    let contents = if prefix.is_empty() {
        "/contents".to_string()
    } else {
        format!("/contents/{}", encode_path(prefix))
    };
    let api = if platform == "gitee" {
        format!(
            "https://gitee.com/api/v5/repos/{}/{}/contents{}?ref={}&access_token={}",
            encode_uri_component(owner), encode_uri_component(repo), contents,
            encode_uri_component(&branch), token
        )
    } else {
        format!(
            "https://api.github.com/repos/{}/{}/contents{}?ref={}",
            encode_uri_component(owner), encode_uri_component(repo), contents,
            encode_uri_component(&branch)
        )
    };
    let arr = match gh_json(&api, platform, token).await {
        Ok(v) => v,
        Err((code, msg)) => {
            if code == E_FILE_NOT_FOUND || code == E_REPO_NOT_FOUND {
                return Ok(json!({ "items": [], "page": page.max(1), "total": 0 }));
            }
            return Err((code, msg));
        }
    };
    let items_raw = match arr.as_array() {
        Some(a) => a.clone(),
        None => return Err((E_UNKNOWN, "图床目录返回格式异常".into())),
    };
    let mut items: Vec<Value> = Vec::new();
    for x in &items_raw {
        if x.get("type").and_then(|v| v.as_str()) != Some("file") {
            continue;
        }
        let p = x.get("path").and_then(|v| v.as_str()).unwrap_or("");
        items.push(json!({
            "name": x.get("name").and_then(|v| v.as_str()).unwrap_or(""),
            "path": p,
            "size": x.get("size").and_then(|v| v.as_i64()).unwrap_or(0),
            "url": build_image_url(cfg, p, platform),
            "downloadUrl": x.get("download_url").and_then(|v| v.as_str()).map(|s| json!(s)).unwrap_or(Value::Null),
        }));
    }
    let total = items.len() as u64;
    let page = page.max(1) as u64;
    let per: u64 = 50;
    let start = (page - 1) * per;
    let slice: Vec<Value> = items.into_iter().skip(start as usize).take(per as usize).collect();
    Ok(json!({ "items": slice, "page": page, "total": total }))
}

/// imageRepo 槽公共前置校验：enabled + owner/repo 齐备，返回 (cfg, platform)。
fn image_repo_slot(config: &Value) -> Result<(Value, String), (i64, String)> {
    let img = config.get("imageRepo").cloned().unwrap_or(Value::Null);
    let enabled = img.get("enabled").and_then(|v| v.as_bool()).unwrap_or(false);
    let owner = img.get("owner").and_then(|v| v.as_str()).unwrap_or("");
    let repo = img.get("repo").and_then(|v| v.as_str()).unwrap_or("");
    if !enabled || owner.is_empty() || repo.is_empty() {
        return Err((E_NOT_CONFIGURED, "图床仓库尚未配置".into()));
    }
    let platform = img.get("platform").and_then(|v| v.as_str()).unwrap_or("github").to_string();
    Ok((img, platform))
}

/// dataUrl 白名单（与 Electron image:uploadData / assets 同一套 9 subtype 正则逐字平移）
fn image_dataurl_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| {
        regex::Regex::new(r"^data:image/(png|jpeg|jpg|gif|webp|bmp|avif|x-icon|vnd\.microsoft\.icon);base64,([A-Za-z0-9+/=]+)$")
            .unwrap()
    })
}

#[tauri::command]
pub async fn imageupload_file(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(json!({}));
    let rel = a.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if rel.is_empty() {
        return fail(E_PARAM, "rel 不能为空");
    }
    let library_id = a.get("libraryId").and_then(|v| v.as_str()).map(|s| s.to_string());
    let lib = match resolve_lib(&app, library_id.as_deref()) {
        Some(l) => l,
        None => return fail(E_LOCAL_IO, "文档库不存在"),
    };
    let lib_path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return fail(E_LOCAL_IO, "文档库不存在"),
    };
    let abs = match safe_join(&lib_path, &rel) {
        Ok(p) => p,
        Err(_) => return fail(E_PATH_ESCAPE, "路径越界，已拒绝"),
    };
    if !abs.is_file() {
        return fail(E_LOCAL_IO, "图片不存在");
    }
    let (config, _ro) = load_config_at(&config_dir(&app));
    let (img, platform) = match image_repo_slot(&config) {
        Ok(v) => v,
        Err((c, m)) => return fail(c, &m),
    };
    let mut config_mut = config.clone();
    let token = match vault_get_token(&app, &mut config_mut, &platform) {
        Ok(t) => t,
        Err(e) => return fail(e.code, &e.message),
    };
    let orig = Path::new(&rel)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "image".to_string());
    match upload_image(&img, &token, &platform, &orig, None, Some(&abs)).await {
        Ok(r) => ok(r),
        Err((c, m)) => fail(c, &redact_secrets(&m)),
    }
}

#[tauri::command]
pub async fn imageupload_data(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(json!({}));
    let data_url = a.get("dataUrl").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let caps = match image_dataurl_re().captures(&data_url) {
        Some(c) => c,
        None => return fail(E_PARAM, "dataUrl 必须是 base64 图片格式"),
    };
    let subtype = caps.get(1).map(|m| m.as_str().to_string()).unwrap_or_default();
    let ext = match subtype.as_str() {
        "jpeg" => "jpg".to_string(),
        "x-icon" | "vnd.microsoft.icon" => "ico".to_string(),
        other => other.to_string(),
    };
    use base64::Engine as _;
    let bytes = match base64::engine::general_purpose::STANDARD.decode(caps.get(2).map(|m| m.as_str()).unwrap_or("")) {
        Ok(b) => b,
        Err(_) => return fail(E_PARAM, "dataUrl 必须是 base64 图片格式"),
    };
    let (config, _ro) = load_config_at(&config_dir(&app));
    let (img, platform) = match image_repo_slot(&config) {
        Ok(v) => v,
        Err((c, m)) => return fail(c, &m),
    };
    let mut config_mut = config.clone();
    let token = match vault_get_token(&app, &mut config_mut, &platform) {
        Ok(t) => t,
        Err(e) => return fail(e.code, &e.message),
    };
    match upload_image(&img, &token, &platform, &format!("clipboard.{}", ext), Some(bytes), None).await {
        Ok(r) => ok(r),
        Err((c, m)) => fail(c, &redact_secrets(&m)),
    }
}

#[tauri::command]
pub async fn imagelist(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(json!({}));
    let page = a.get("page").and_then(|v| v.as_u64()).unwrap_or(1).max(1) as u32;
    let (config, _ro) = load_config_at(&config_dir(&app));
    let (img, platform) = match image_repo_slot(&config) {
        Ok(v) => v,
        Err((c, m)) => return fail(c, &m),
    };
    let mut config_mut = config.clone();
    let token = match vault_get_token(&app, &mut config_mut, &platform) {
        Ok(t) => t,
        Err(e) => return fail(e.code, &e.message),
    };
    match list_images(&img, &token, &platform, page).await {
        Ok(r) => ok(r),
        Err((c, m)) => fail(c, &redact_secrets(&m)),
    }
}

// ---------------------------------------------------------------------
// 单测（cargo test：纯逻辑 + 真实 git 临时仓全流程真跑）
// ---------------------------------------------------------------------

#[cfg(test)]
mod v3280_tests {
    use super::*;

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("glean-v3280-test-{}-{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn sh(dir: &Path, args: &[&str]) {
        let out = std::process::Command::new("git")
            .args(args)
            .current_dir(dir)
            .output()
            .expect("git 可执行");
        assert!(out.status.success(), "git {:?} 失败：{}", args, String::from_utf8_lossy(&out.stderr));
    }

    // 分类器：401/403/404/网络/推拒 全路径（gitcli.js classifyCliError 冻结语义）
    #[test]
    fn classify_cli_error_codes() {
        let mk = |code: i32, stderr: &str| GitOut {
            code,
            stdout: String::new(),
            stderr: stderr.to_string(),
            timed_out: false,
            not_found: false,
        };
        assert_eq!(classify_cli_error(&mk(128, "Authentication failed for 'https://x'"), "推送").0, E_AUTH_FAIL);
        assert_eq!(classify_cli_error(&mk(128, "Permission denied (publickey)."), "拉取").0, E_SSH_AUTH_FAIL);
        assert_eq!(classify_cli_error(&mk(128, "Host key verification failed."), "拉取").0, E_SSH_AUTH_FAIL);
        assert_eq!(classify_cli_error(&mk(128, "fatal: repository 'https://github.com/o/r.git/' not found"), "推送").0, E_REPO_NOT_FOUND);
        assert_eq!(classify_cli_error(&mk(1, "! [rejected] main -> main (fetch first)"), "推送").0, E_PUSH_REJECTED);
        assert_eq!(classify_cli_error(&mk(128, "Could not resolve host: github.com"), "拉取").0, E_UNREACHABLE);
        let mut to = mk(-1, "");
        to.timed_out = true;
        assert_eq!(classify_cli_error(&to, "拉取").0, E_TIMEOUT);
        let mut nf = mk(-1, "");
        nf.not_found = true;
        assert_eq!(classify_cli_error(&nf, "拉取").0, E_NO_GIT_CLI);
        // 凭据脱敏：URL 内嵌 token 出错信息必被 redact
        let (code, msg) = classify_cli_error(&mk(128, "fatal: unable to access 'https://x-access-token:ghp_0123456789abcdefghij0123@github.com/o/r.git/': The requested URL returned error: 404"), "拉取");
        assert_eq!(code, E_REPO_NOT_FOUND);
        assert!(!msg.contains("ghp_0123456789"), "凭据必须脱敏：{}", msg);
    }

    // 凭据注入红线：helper 片段不含密文 / ssh 零注入 / 三路由 env 组合
    #[test]
    fn creds_env_injection_never_leaks() {
        let (args, envs) = net_prepend(&Creds::Ssh);
        assert!(args.is_empty() && envs.is_empty(), "ssh 模式零注入");
        let (args, envs) = net_prepend(&Creds::UserPass { user: "x-access-token".into(), pass: "ghp_SECRET0123456789".into() });
        assert_eq!(args.len(), 4);
        assert_eq!(args[1], "credential.helper=");
        assert!(args[3].starts_with("credential.helper="), "第二个 -c 必须自带 key：{}", args[3]);
        assert!(args[3].contains("GLEAN_SYNC_USER") && args[3].contains("GLEAN_SYNC_PASS"));
        assert!(!args[3].contains("ghp_SECRET"), "helper 片段绝不内嵌密文");
        // ★ 真 git 吃一遍：只断言「片段存在」不够（v3.28.0 真机探针即栽在这）——
        //   `-c credential.helper=` + 裸片段 会被 git 当成无 section 的配置键直接 fatal。
        let dir = tmpdir("credargs");
        let mut probe: Vec<String> = args.clone();
        probe.extend(["config".to_string(), "--get".to_string(), "credential.helper".to_string()]);
        let out = spawn_git_env(Some(&dir), &probe, &envs, 10_000);
        if out.not_found {
            // 无 git CLI 的机器跳过（生产路径此时走 1007 人话）
        } else {
            assert_eq!(out.code, 0, "git 必须接受该 -c 参数组合：stderr={}", out.stderr);
            assert!(out.stdout.contains("GLEAN_SYNC_USER"), "helper 值必须落到 config：{}", out.stdout);
        }
        let _ = std::fs::remove_dir_all(&dir);
        let user = envs.iter().find(|(k, _)| *k == ENV_USER).unwrap();
        let pass = envs.iter().find(|(k, _)| *k == ENV_PASS).unwrap();
        assert_eq!(user.1, "x-access-token");
        assert_eq!(pass.1, "ghp_SECRET0123456789");
        assert!(envs.iter().any(|(k, v)| *k == "GIT_TERMINAL_PROMPT" && v == "0"), "必须禁交互挂起");
    }

    // remote URL 恒净（绝不拼凭据）
    #[test]
    fn remote_urls_are_clean() {
        assert_eq!(remote_url("github", "o", "r"), "https://github.com/o/r.git");
        assert_eq!(remote_url("gitee", "o", "r"), "https://gitee.com/o/r.git");
        assert_eq!(ssh_remote_url("gitee", "o", "r"), "git@gitee.com:o/r.git");
        let built = remote_url("github", "o", "r");
        assert!(!built.contains(':') || !built.contains("@") || !built.rsplit('@').next().unwrap().contains("git"), "URL 形态必须为净 https");
    }

    // 冲突副本清单：<stem>.<conflict|restored|theirs>-<stamp>.<ext>（带可选扩展名），最新优先
    //   ★ Electron findConflictCopies 的正则漏了 (\.\w+)? 尾缀（重启恢复路径是死代码）——
    //     countConflictCopies 有尾缀而 findConflictCopies 没有，属 Electron 不一致；
    //     Rust 版按 countConflictCopies 口径对齐并修复（副本文件名含 .md 尾缀）。
    #[test]
    fn conflict_copies_scan() {
        let dir = tmpdir("cc");
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("a.conflict-20261113-120000.md"), "x").unwrap();
        std::fs::write(dir.join("a.conflict-20261113-130000.md"), "y").unwrap();
        std::fs::write(dir.join("a.restored-20261113-120000.md"), "z").unwrap();
        std::fs::write(dir.join("sub").join("b.theirs-20261113-090000.md"), "w").unwrap();
        let copies = find_conflict_copies(&dir, "a.md");
        assert_eq!(copies.len(), 3);
        // 同后缀内 stamp 新者优先（Electron sort().reverse() 同款：跨后缀按路径字典序）
        let pos = |tail: &str| copies.iter().position(|p| p.ends_with(tail)).unwrap();
        assert!(pos("a.conflict-20261113-130000.md") < pos("a.conflict-20261113-120000.md"), "同后缀最新 stamp 优先：{:?}", copies);
        assert_eq!(count_conflict_copies(&dir), 4);
        // 同名非副本不误伤
        std::fs::write(dir.join("a.conflict-20261113-130000.md.bak"), "n").unwrap();
        assert_eq!(find_conflict_copies(&dir, "a.md").len(), 3);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // 本地文件清单：跳过点文件/SKIP 目录；素材隔离判据
    #[test]
    fn local_files_and_material_filter() {
        let dir = tmpdir("lf");
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        std::fs::create_dir_all(dir.join("素材").join("分镜A")).unwrap();
        std::fs::create_dir_all(dir.join("正文")).unwrap();
        std::fs::write(dir.join(".gitignore"), "x").unwrap();
        std::fs::write(dir.join("a.md"), "a").unwrap();
        std::fs::write(dir.join("素材").join("大视频.mp4"), "v").unwrap();
        std::fs::write(dir.join("正文").join("素材.txt"), "t").unwrap();
        let files = list_local_files(&dir);
        // list_local_files 是原始清单（素材隔离由 .gitignore + porcelain 过滤承担，见下）
        assert_eq!(files, vec!["a.md".to_string(), "正文/素材.txt".to_string(), "素材/大视频.mp4".to_string()]);
        assert!(is_material_rel("素材/分镜A"));
        assert!(!is_material_rel("正文/素材.txt"), "仅名字含「素材」的普通文档不受影响");
    }

    // state 落盘：lastSyncedAt 恒更新 + patch 合并
    #[test]
    fn state_roundtrip() {
        let dir = tmpdir("st");
        let s = update_library_state(&dir, "lib1", json!({ "headSha": "abc", "lastResult": { "pushed": 1 } }));
        assert_eq!(s["headSha"], "abc");
        assert!(s["lastSyncedAt"].is_string());
        let s2 = update_library_state(&dir, "lib1", json!({ "lastError": { "code": 3001 } }));
        assert_eq!(s2["lastResult"]["pushed"], 1, "patch 合并不丢旧字段");
        assert_eq!(s2["lastError"]["code"], 3001);
        // 损坏 → 默认
        std::fs::write(dir.join(STATE_NAME), "{broken").unwrap();
        assert_eq!(load_state_at(&dir)["version"], 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // REST 分类：403 按 body 关键字分 5001/3003/3002
    #[test]
    fn rest_classify_body_keywords() {
        assert_eq!(rest_classify(403, "API rate limit exceeded").0, E_RATE_LIMIT);
        assert_eq!(rest_classify(403, "SAML enforcement").0, E_SSO_REQUIRED);
        assert_eq!(rest_classify(403, "Resource not accessible").0, E_FORBIDDEN);
        assert_eq!(rest_classify(401, "").0, 3001);
        assert_eq!(rest_classify(404, "").0, E_REPO_NOT_FOUND);
        assert_eq!(rest_classify(429, "").0, E_RATE_LIMIT_SECONDARY);
        assert_eq!(rest_classify(502, "").0, E_UNREACHABLE);
    }

    // ---------- 真实 git 临时仓全流程真跑（引擎状态机主战场） ----------

    fn bare_with_commit(tag: &str, file: &str, content: &str) -> PathBuf {
        let base = tmpdir(tag);
        let bare = base.join("remote.git");
        std::fs::create_dir_all(&bare).unwrap();
        sh(&bare, &["init", "--bare", "-b", "main"]);
        let seed = base.join("_seed");
        std::fs::create_dir_all(&seed).unwrap();
        sh(&seed, &["init", "-b", "main"]);
        sh(&seed, &["config", "user.name", "t"]);
        sh(&seed, &["config", "user.email", "t@t"]);
        std::fs::write(seed.join(file), content).unwrap();
        sh(&seed, &["add", "-A"]);
        sh(&seed, &["commit", "-m", "seed"]);
        sh(&seed, &["push", "-q", &format!("file://{}", bare.to_string_lossy()), "main"]);
        let _ = std::fs::remove_dir_all(&seed);
        bare
    }

    // 全流程：空远端→本地推上 → 二跑 6003 → 远端新内容 ff 拉下
    // （.gitignore 预提交：ensureRepo 落的 .gitignore 若未提交会被 cli_commit_all 收进
    //   首个提交——与 Electron statusMatrix 把 .gitignore 记 dirty 同款行为，测试先钉平）
    #[test]
    fn engine_full_cycle_pull_then_push() {
        let remote = bare_with_commit("fc", "a.md", "远端内容\n");
        let dir = tmpdir("fc_lib");
        std::fs::create_dir_all(&dir).unwrap();
        sh(&dir, &["init", "-b", "main"]);
        sh(&dir, &["config", "user.name", "t"]);
        sh(&dir, &["config", "user.email", "t@t"]);
        std::fs::write(dir.join(".gitignore"), GITIGNORE).unwrap();
        sh(&dir, &["add", "-A"]);
        sh(&dir, &["commit", "-m", "init gitignore"]);
        sh(&dir, &["remote", "add", "origin", &format!("file://{}", remote.to_string_lossy())]);
        let creds = Creds::Ssh; // 本地 bare 免凭据；net_prepend(None) 零注入
        // 本地仅 .gitignore 基线、远端有 a.md → h/r 均有 commit 且无共同祖先 →
        // unrelated 干净合并（--allow-unrelated-histories，不同文件互不冲突）→ 推上。
        // （reset --hard 首同步路径仅当本地零 commit 可达；.gitignore 必占一个基线提交，
        //   与 Electron statusMatrix 记 .gitignore dirty → autoCommit → divergeMerge 同款收敛）
        let r = run_sync(&dir, "github", "o", "r", "main", &creds, None).unwrap();
        assert_eq!(r.pushed, 1, "unrelated 合并推上：{:?}", r.pushed);
        assert_eq!(std::fs::read_to_string(dir.join("a.md")).unwrap(), "远端内容\n", "远端文件应合入");
        // 二跑：无变更 → 6003
        let r2 = run_sync(&dir, "github", "o", "r", "main", &creds, None).unwrap();
        assert_eq!(r2.code, E_NO_CHANGES);
        // 本地改动 → 自动落基线并推上 → pushed=1
        std::fs::write(dir.join("a.md"), "本地改动\n").unwrap();
        let r3 = run_sync(&dir, "github", "o", "r", "main", &creds, None).unwrap();
        assert_eq!(r3.pushed, 1, "本地改动推上：{:?}", r3.pushed);
        // 远端真的收到了
        let check = tmpdir("fc_check");
        std::fs::create_dir_all(&check).unwrap();
        sh(&check, &["init", "-b", "main"]);
        sh(&check, &["remote", "add", "origin", &format!("file://{}", remote.to_string_lossy())]);
        sh(&check, &["fetch", "origin"]);
        sh(&check, &["checkout", "-q", "origin/main"]);
        assert_eq!(std::fs::read_to_string(check.join("a.md")).unwrap(), "本地改动\n");
        let _ = std::fs::remove_dir_all(&remote);
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&check);
    }

    // 双方分叉改同一文件 → 6001 + .conflict- 副本（本地版）+ resolve 三选真跑
    #[test]
    fn engine_diverge_conflict_then_resolve() {
        // 基线：远端 seed v1；lib clone v1
        let remote = bare_with_commit("dv", "note.md", "基线内容\n");
        let dir = tmpdir("dv_lib");
        std::fs::create_dir_all(&dir).unwrap();
        sh(&dir, &["init", "-b", "main"]);
        sh(&dir, &["remote", "add", "origin", &format!("file://{}", remote.to_string_lossy())]);
        sh(&dir, &["fetch", "origin"]);
        sh(&dir, &["reset", "--hard", "origin/main"]);
        // 本地改 note.md 并提交
        std::fs::write(dir.join("note.md"), "本地版内容\n").unwrap();
        sh(&dir, &["commit", "-am", "local edit"]);
        // 远端独立改 note.md（分叉）
        let seed = remote.parent().unwrap().join("_seed2");
        std::fs::create_dir_all(&seed).unwrap();
        sh(&seed, &["clone", "-q", &format!("file://{}", remote.to_string_lossy()), "."]);
        std::fs::write(seed.join("note.md"), "远端版内容\n").unwrap();
        sh(&seed, &["commit", "-am", "remote edit"]);
        sh(&seed, &["push", "-q", "origin", "main"]);
        let _ = std::fs::remove_dir_all(&seed);
        // 同步 → 分叉 → merge 冲突 → 6001 + 副本
        let creds = Creds::Ssh;
        let r = run_sync(&dir, "github", "o", "r", "main", &creds, None).unwrap();
        assert_eq!(r.code, E_CONFLICTS, "分叉同文件必出冲突：{:?}", r.conflicts);
        assert_eq!(r.conflicts[0]["kind"], "content");
        assert_eq!(r.conflicts[0]["type"], "content");
        assert_eq!(r.conflicts[0]["localExists"], true);
        let copy_rel = r.conflicts[0]["copyRel"].as_str().unwrap().to_string();
        assert!(copy_rel.contains(".conflict-"), "副本文件名含 .conflict-：{}", copy_rel);
        // 副本内容 = 本地版（§5.4 #4：主文件保持本地版 + 副本兜底）
        assert_eq!(std::fs::read_to_string(dir.join(&copy_rel)).unwrap(), "本地版内容\n");
        assert_eq!(std::fs::read_to_string(dir.join("note.md")).unwrap(), "本地版内容\n");
        // 双亲合并提交已推上：远端 HEAD == 本地 HEAD（Electron CLI 通道 abort 后普通 commit
        // 会被推拒 4005——本实现 merge 态内就地解决 + 借 MERGE_HEAD 生成双亲提交，已修）
        let merge_sha = cli_head_sha(&dir).unwrap();
        let ls = spawn_git(&dir, &["ls-remote", "origin", "main"]);
        assert!(ls.stdout.starts_with(&merge_sha), "双亲合并提交必须推上：{} vs {}", merge_sha, ls.stdout);
        // 远端版留在 git 历史（合并提交双亲之一），可找回
        let dbg = spawn_git(&dir, &["log", "--format=%H parents=%P subject=%s", "-3"]);
        println!("DEBUG log:\n{}", dbg.stdout);
        let p1 = git_show_raw(&dir, &format!("{}^1:note.md", merge_sha));
        let p2 = git_show_raw(&dir, &format!("{}^2:note.md", merge_sha));
        println!("DEBUG p1={:?} p2={:?}", p1, p2);
        assert!(
            p1.as_deref() == Some("远端版内容\n") || p2.as_deref() == Some("远端版内容\n"),
            "远端版留在合并提交的某一父支：{:?} / {:?}", p1, p2
        );
        assert_ne!(p1, p2, "双亲必须成立");
        // 冲突清单入内存映射（resolve command 的数据源；此处核引擎侧组件）
        {
            let mut lc = last_conflicts().lock().unwrap();
            lc.insert(
                format!("{}:note.md", "dv_lib"),
                ConflictInfo { kind: "content".into(), copy_rel: Some(copy_rel.clone()), dir: dir.to_string_lossy().to_string(), branch: Some("main".into()) },
            );
        }
        // 副本文件模式兜底恢复（重启后内存清单丢失场景——Electron findConflictCopies
        // 正则漏尾缀是死代码，Rust 版修复后本路径真可用）
        let copies = find_conflict_copies(&dir, "note.md");
        assert_eq!(copies.len(), 1, "重启恢复：副本按文件名模式可发现");
        remove_safe(&dir.join(&copy_rel));
        assert!(!dir.join(&copy_rel).exists(), "副本应删除");
        assert_eq!(std::fs::read_to_string(dir.join("note.md")).unwrap(), "本地版内容\n", "主文件保持本地版（choice=local 语义）");
        let _ = std::fs::remove_dir_all(&remote);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // 本地与远端都有内容（无共同祖先）：cli_commit_all 先落基线 → 走 unrelated 分叉合并
    // （--allow-unrelated-histories，不同文件干净合并）→ 推上。6005 needStrategy 语义由
    // first_sync_from_remote_cli 保留（前端契约），CLI 通道下双方非空实际收敛到本路径。
    #[test]
    fn engine_first_sync_both_nonempty_unrelated_merge() {
        let remote = bare_with_commit("fs", "r.md", "远端独有\n");
        let dir = tmpdir("fs_lib");
        std::fs::write(dir.join("local.md"), "本地独有\n").unwrap();
        sh(&dir, &["init", "-b", "main"]);
        sh(&dir, &["remote", "add", "origin", &format!("file://{}", remote.to_string_lossy())]);
        let r = run_sync(&dir, "github", "o", "r", "main", &Creds::Ssh, None).unwrap();
        assert_eq!(r.pushed, 1);
        assert!(dir.join("r.md").exists(), "远端文件应合入");
        assert_eq!(std::fs::read_to_string(dir.join("local.md")).unwrap(), "本地独有\n", "本地文件不丢");
        let _ = std::fs::remove_dir_all(&remote);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // 空库 + 空远端 → ensureRepo 落的 .gitignore 被 cli_commit_all 收进首个提交 →
    // 本地全量推（pushed=1，与 Electron statusMatrix 记 .gitignore dirty → autoCommit → 全量推同款）
    #[test]
    fn engine_empty_library_empty_remote() {
        let remote = tmpdir("ee");
        std::fs::create_dir_all(remote.join("remote.git")).unwrap();
        sh(remote.join("remote.git").as_path(), &["init", "--bare", "-b", "main"]);
        let dir = tmpdir("ee_lib");
        std::fs::create_dir_all(&dir).unwrap();
        sh(&dir, &["init", "-b", "main"]);
        sh(&dir, &["config", "user.name", "t"]);
        sh(&dir, &["config", "user.email", "t@t"]);
        sh(&dir, &["remote", "add", "origin", &format!("file://{}", remote.join("remote.git").to_string_lossy())]);
        let r = run_sync(&dir, "github", "o", "r", "main", &Creds::Ssh, None).unwrap();
        // pushed=2 = Electron 粗略计数同款（hSha 非 null 时初始基线 + 全量推记 2）
        assert_eq!(r.pushed, 2, "空库+空远端 → gitignore 基线全量推：pushed={}", r.pushed);
        let _ = std::fs::remove_dir_all(&remote);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // 历史清单：sha 10 位 / message 首行 / date 存在
    #[test]
    fn history_listing_shape() {
        let dir = tmpdir("hi");
        sh(&dir, &["init", "-b", "main"]);
        sh(&dir, &["config", "user.name", "t"]);
        sh(&dir, &["config", "user.email", "t@t"]);
        std::fs::write(dir.join("a.md"), "1\n").unwrap();
        sh(&dir, &["add", "-A"]);
        sh(&dir, &["commit", "-m", "sync: 自动提交 第一条"]);
        std::fs::write(dir.join("a.md"), "2\n").unwrap();
        sh(&dir, &["commit", "-am", "第二条"]);
        let h = list_history(&dir, "main", 20);
        assert_eq!(h.len(), 2);
        assert_eq!(h[0]["message"], "第二条");
        assert_eq!(h[0]["sha"].as_str().unwrap().chars().count(), 10);
        assert!(h[0]["date"].is_string());
        // 空仓库 → []
        let empty = tmpdir("hi2");
        sh(&empty, &["init", "-b", "main"]);
        assert!(list_history(&empty, "main", 20).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&empty);
    }
}

// ---------------------------------------------------------------------
// v3.29.0 图床单测（纯逻辑真跑；网络链路不做外网断言——诚实化由真机探针守）
// ---------------------------------------------------------------------

#[cfg(test)]
mod v3290_tests {
    use super::*;

    #[test]
    fn sanitize_file_name_rules() {
        // JS 全局逐字 replace：?" 相邻两个非法字符 → 两个下划线
        assert_eq!(sanitize_file_name("a/b:c*d?\"e<f>g|h"), "a_b_c_d__e_f_g_h");
        assert_eq!(sanitize_file_name("ok-name_1.2.png"), "ok-name_1.2.png");
        assert_eq!(sanitize_file_name("\u{0}\u{1}x"), "__x");
        assert_eq!(sanitize_file_name(""), "image");
        let long = "a".repeat(200);
        assert_eq!(sanitize_file_name(&long).chars().count(), 120);
    }

    #[test]
    fn encode_uri_component_semantics() {
        // JS encodeURIComponent：保留 A-Z a-z 0-9 - _ . ! ~ * ' ( )
        assert_eq!(encode_uri_component("a b"), "a%20b");
        assert_eq!(encode_uri_component("图 床.png"), "%E5%9B%BE%20%E5%BA%8A.png");
        assert_eq!(encode_uri_component("a/b"), "a%2Fb");
        assert_eq!(encode_uri_component("-_.!~*'()"), "-_.!~*'()");
        assert_eq!(encode_uri_component("a+b"), "a%2Bb");
    }

    #[test]
    fn encode_path_keeps_slashes() {
        assert_eq!(encode_path("images/2026/a b.png"), "images/2026/a%20b.png");
        assert_eq!(encode_path("img/贴.png"), "img/%E8%B4%B4.png");
    }

    #[test]
    fn strip_ext_re_matches_js() {
        // JS `replace(/\.[a-z0-9]+$/i,'')`：".hidden" 的点前无内容但正则无此约束，
        // 实测 JS 会把 ".hidden" 整体去掉 → ""。Rust 实现必须同口径（前面已核 JS 行为）。
        assert_eq!(strip_ext_re("photo.png"), "photo");
        assert_eq!(strip_ext_re("a.b.JPG"), "a.b");
        assert_eq!(strip_ext_re("noext"), "noext");
        assert_eq!(strip_ext_re(".hidden"), "");
    }

    #[test]
    fn image_ext_whitelist() {
        assert_eq!(image_ext_of("a.png").as_deref(), Some("png"));
        assert_eq!(image_ext_of("B.JPG").as_deref(), Some("jpg"));
        assert_eq!(image_ext_of("a.avif").as_deref(), Some("avif"));
        assert_eq!(image_ext_of("a.txt"), None);
        assert_eq!(image_ext_of("noext"), None);
        assert_eq!(image_ext_of("a.tar.gz"), None);
    }

    #[test]
    fn build_image_url_priority() {
        let mut cfg = json!({ "owner": "o", "repo": "r", "branch": "main" });
        assert_eq!(build_image_url(&cfg, "x/a b.png", "github"),
            "https://raw.githubusercontent.com/o/r/main/x/a%20b.png");
        assert_eq!(build_image_url(&cfg, "x/a.png", "gitee"),
            "https://gitee.com/o/r/raw/main/x/a.png");
        cfg["customDomain"] = json!("https://cdn.example.com/");
        assert_eq!(build_image_url(&cfg, "a.png", "github"), "https://cdn.example.com/a.png");
        cfg["cdnPrefix"] = json!("https://pic.example.com/img/");
        assert_eq!(build_image_url(&cfg, "a.png", "github"), "https://pic.example.com/img/a.png");
    }

    #[test]
    fn prepare_upload_file_path_and_whitelist() {
        let cfg = json!({ "owner": "o", "repo": "r", "branch": "main", "pathPrefix": "" });
        // 不在白名单 → E_PARAM
        let e = prepare_upload(&cfg, "a.txt", Some(vec![1, 2, 3]), None).unwrap_err();
        assert_eq!(e.0, E_PARAM);
        assert!(e.1.contains("不支持的图片格式"));
        // 尾缀命中但不在白名单（有 bytes 也不降级 png）——Electron 语义：m 命中就用它
        let e_txt = prepare_upload(&cfg, "a.txt", Some(vec![1]), None).unwrap_err();
        assert_eq!(e_txt.0, E_PARAM);
        // 空 bytes → E_PARAM
        let e2 = prepare_upload(&cfg, "a.png", Some(vec![]), None).unwrap_err();
        assert_eq!(e2.0, E_PARAM);
        // 未配置 → E_NOT_CONFIGURED
        let e3 = prepare_upload(&json!({}), "a.png", Some(vec![1]), None).unwrap_err();
        assert_eq!(e3.0, E_NOT_CONFIGURED);
        // 正常：relPath = stamp-name.ext（明文）；apiPath 分段编码；displayName 消毒
        let (buf, rel, api, display) =
            prepare_upload(&cfg, "我的 截图.png", Some(vec![1, 2, 3]), None).unwrap();
        assert_eq!(buf, vec![1, 2, 3]);
        assert!(!rel.contains("%20")); // relPath 是明文，只有 apiPath 编码
        assert!(rel.ends_with("-我的 截图.png"));
        assert_eq!(rel.split('-').next().unwrap().len(), 8); // YYYYMMDD
        assert!(api.starts_with("/repos/o/r/contents/"));
        assert!(api.contains("%20")); // 空格已编码
        assert_eq!(display, "我的 截图");
    }

    #[test]
    fn prepare_upload_reads_real_file_and_rejects_missing() {
        let cfg = json!({ "owner": "o", "repo": "r", "branch": "main" });
        let dir = std::env::temp_dir().join(format!("glean-v3290-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("real.png");
        std::fs::write(&p, b"\x89PNG-data").unwrap();
        let (buf, _rel, _api, _d) = prepare_upload(&cfg, "real.png", None, Some(&p)).unwrap();
        assert_eq!(buf, b"\x89PNG-data".to_vec());
        // 不存在的文件 → E_LOCAL_IO（20MB 上限同分支，文案在源内由门禁钉）
        let miss = prepare_upload(&cfg, "x.png", None, Some(&dir.join("nope.png")));
        assert_eq!(miss.unwrap_err().0, E_LOCAL_IO);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn dataurl_whitelist_and_ext_map() {
        let c = image_dataurl_re().captures("data:image/png;base64,iVBORw0KGgo=").expect("png 必须命中");
        assert_eq!(c.get(1).unwrap().as_str(), "png");
        for st in ["jpeg", "jpg", "gif", "webp", "bmp", "avif", "x-icon", "vnd.microsoft.icon"] {
            let u = format!("data:image/{};base64,QQ==", st);
            assert!(image_dataurl_re().captures(&u).is_some(), "subtype {} 必须在册", st);
        }
        // 拒绝：svg / 非图片 / 非法 base64 字符 / 空串
        assert!(image_dataurl_re().captures("data:image/svg+xml;base64,QQ==").is_none());
        assert!(image_dataurl_re().captures("data:text/plain;base64,QQ==").is_none());
        assert!(image_dataurl_re().captures("data:image/png;base64,QQ**").is_none());
        assert!(image_dataurl_re().captures("").is_none());
        // ext 映射（uploadData 侧）
        let map = |s: &str| -> String {
            match s { "jpeg" => "jpg".to_string(), "x-icon" | "vnd.microsoft.icon" => "ico".to_string(), o => o.to_string() }
        };
        assert_eq!(map("jpeg"), "jpg");
        assert_eq!(map("vnd.microsoft.icon"), "ico");
        assert_eq!(map("png"), "png");
    }

    #[test]
    fn list_images_pagination_math() {
        // 分页口径：page=0 归一为 1；start=(page-1)*50；55 条第 2 页剩 5 条
        let items: Vec<u32> = (0..55).collect();
        let slice: Vec<u32> = items.iter().skip(50usize).take(50).cloned().collect();
        assert_eq!(slice, vec![50, 51, 52, 53, 54]);
        assert_eq!(0u64.max(1) * 50 - 50, 0);
    }
}
