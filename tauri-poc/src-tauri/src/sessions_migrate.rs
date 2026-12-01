// =====================================================================
// sessions_migrate.rs —— v3.32.0：阅读会话指标两通道（session:track / session:stats）
//
// Electron 侧实现：sessions/index.js（渲染层 openFile 埋点 → 主进程 JSONL 落盘）。
//   <userDataDir>/sessions/<libraryId>.jsonl，每行 { rel, start, end, secs }。
// 本文件语义逐字对齐该模块（Tauri 版此前走 fallback 拿到 null → 弹窗空态；
//   v3.31.0 迁移主线收官后新功能不允许再留 PENDING，故两通道随功能同落地）。
//
// 硬性守卫（与 Electron 同款，_check_v3320_sessions.js 桥面断言 + cargo test 单测）：
//   · rel 非空且必须落在库内（safe_join 越界 1006 拒绝）；libraryId 找不到 1002。
//   · secs = end-start，非有限/end<=start 不计；正常夹取 [1, SESSION_MAX_SECS(4h)]。
//   · days 夹取 [1, 365]，默认 90。
//   · 坏行跳过不炸统计；无会话文件 = 空态（ok:true）。
//   · 零联网：纯本地 JSONL 读写。
// =====================================================================

use chrono::{Datelike, Duration, Local, NaiveDate, TimeZone, Timelike};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use tauri::AppHandle;

use crate::commands::{active_lib, app_data_dir, load_settings, safe_join};

const SESSION_MAX_SECS: i64 = 4 * 3600;
const SESSION_MIN_SECS: i64 = 1;
const SESSION_DAYS_DEFAULT: i64 = 90;
const SESSION_DAYS_MAX: i64 = 365;

// v3.33.0 年度阅读挑战：目标值夹取区间（分钟），与 Electron sessions/index.js 逐字同值
const CHG_GOAL_DEFAULT: i64 = 1200;
const CHG_GOAL_MIN: i64 = 60;
const CHG_GOAL_MAX: i64 = 60000;

fn ok(data: Value) -> Value {
    json!({ "ok": true, "code": 0, "message": "成功", "data": data })
}
fn fail(code: i32, msg: &str) -> Value {
    json!({ "ok": false, "code": code, "message": msg, "data": Value::Null })
}
const E_PARAM: i32 = 1001;
const E_NO_LIB: i32 = 1002;
const E_LOCAL_IO: i32 = 1003;
const E_PATH_ESCAPE: i32 = 1006;

/// 时间戳（毫秒）→ 本地日期 YYYY-MM-DD（与 JS sessLocalDate 同款）
pub(crate) fn sess_local_date(ts_ms: i64) -> String {
    match Local.timestamp_millis_opt(ts_ms).single() {
        Some(t) => t.format("%Y-%m-%d").to_string(),
        None => String::new(),
    }
}

/// 单段时长夹取：非有限 / end<=start → 0；入参为毫秒时间戳，差值折秒后夹取
/// [1, SESSION_MAX_SECS]（与 Electron 同款；门禁 eval 首跑抓出的单位 bug 同修）
pub(crate) fn sess_clamp_secs(start: f64, end: f64) -> i64 {
    if !start.is_finite() || !end.is_finite() || start <= 0.0 || end <= 0.0 || end <= start {
        return 0;
    }
    let secs = ((end - start) / 1000.0).round() as i64;
    if secs < SESSION_MIN_SECS {
        return 0;
    }
    secs.min(SESSION_MAX_SECS)
}

/// 连续天数（day_secs[date]=当日秒数；今天没读从昨天回溯不归零，与 JS sessStreak 同口径）
fn sess_streak(day_secs: &BTreeMap<String, i64>, today: &str) -> Value {
    let mut cur = today.to_string();
    let mut current = 0i64;
    let has = |s: &str| day_secs.get(s).copied().unwrap_or(0) > 0;
    if !cur.is_empty() && !has(&cur) {
        if let Ok(d) = NaiveDate::parse_from_str(&cur, "%Y-%m-%d") {
            cur = (d - Duration::days(1)).format("%Y-%m-%d").to_string();
        }
    }
    while !cur.is_empty() && has(&cur) {
        current += 1;
        match NaiveDate::parse_from_str(&cur, "%Y-%m-%d") {
            Ok(d) => cur = (d - Duration::days(1)).format("%Y-%m-%d").to_string(),
            Err(_) => break,
        }
    }
    let mut longest = 0i64;
    let mut run = 0i64;
    let mut last = String::new();
    for k in day_secs.keys() {
        if day_secs.get(k).copied().unwrap_or(0) <= 0 {
            continue;
        }
        let prev_ok = !last.is_empty() && NaiveDate::parse_from_str(k, "%Y-%m-%d")
            .map(|d| (d - Duration::days(1)).format("%Y-%m-%d").to_string() == last)
            .unwrap_or(false);
        run = if prev_ok { run + 1 } else { 1 };
        if run > longest {
            longest = run;
        }
        last = k.clone();
    }
    json!({ "current": current, "longest": longest })
}

/// 聚合（与 JS sessAggregate 同款）：records → 近 n 天逐日 / 汇总 / streak / Top5。
/// today 显式传参（单测确定性）；分桶键 = 每段 start 的本地日期。
fn sess_aggregate(records: &[Value], today: NaiveDate, n: i64) -> Value {
    let days_n = n.clamp(1, SESSION_DAYS_MAX);
    let mut day_secs: BTreeMap<String, i64> = BTreeMap::new();
    let mut day_cnt: BTreeMap<String, i64> = BTreeMap::new();
    let mut per_doc: BTreeMap<String, i64> = BTreeMap::new();
    let mut total_secs = 0i64;
    let mut sessions = 0i64;
    for r in records {
        let rel = match r.get("rel").and_then(|v| v.as_str()) {
            Some(s) if !s.is_empty() => s.to_string(),
            _ => continue,
        };
        let start = r.get("start").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let end = r.get("end").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let secs = sess_clamp_secs(start, end);
        if secs < SESSION_MIN_SECS {
            continue;
        }
        let d = sess_local_date(start.round() as i64);
        if d.is_empty() {
            continue;
        }
        *day_secs.entry(d.clone()).or_insert(0) += secs;
        *day_cnt.entry(d).or_insert(0) += 1;
        *per_doc.entry(rel.clone()).or_insert(0) += secs;
        total_secs += secs;
        sessions += 1;
    }
    let docs = per_doc.len();
    let mut days_out = Vec::with_capacity(days_n as usize);
    for i in (0..days_n).rev() {
        let d = today - Duration::days(i);
        let key = d.format("%Y-%m-%d").to_string();
        let secs = day_secs.get(&key).copied().unwrap_or(0);
        days_out.push(json!({
            "date": key,
            "minutes": (secs as f64 / 60.0).round() as i64,
            "sessions": day_cnt.get(&key).copied().unwrap_or(0),
        }));
    }
    let mut top: Vec<(String, i64)> = per_doc
        .iter()
        .map(|(rel, s)| (rel.clone(), ((*s as f64 / 60.0).round() as i64)))
        .collect();
    top.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    top.truncate(5);
    let top_json: Vec<Value> = top
        .iter()
        .map(|(rel, m)| json!({ "rel": rel, "minutes": m }))
        .collect();
    json!({
        "days": days_out,
        "totals": {
            "minutes": (total_secs as f64 / 60.0).round() as i64,
            "sessions": sessions,
            "docs": docs,
        },
        "streak": sess_streak(&day_secs, &today.format("%Y-%m-%d").to_string()),
        "top": top_json,
    })
}

/// 会话文件路径：<app_data_dir>/sessions/<消毒后 libraryId>.jsonl
fn sess_file_of(app: &AppHandle, library_id: &str) -> PathBuf {
    app_data_dir(app).join("sessions").join(format!("{}.jsonl", sess_safe_id(library_id)))
}

/// libraryId → 文件名安全串（jsonl / goal.json 共用，避免两份消毒逻辑漂移）
fn sess_safe_id(library_id: &str) -> String {
    if library_id.is_empty() {
        return "default".to_string();
    }
    library_id
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' })
        .collect()
}

/// 年度目标文件路径：<app_data_dir>/sessions/<消毒后 libraryId>.goal.json
fn chg_goal_file_of(app: &AppHandle, library_id: &str) -> PathBuf {
    app_data_dir(app).join("sessions").join(format!("{}.goal.json", sess_safe_id(library_id)))
}

/// 目标库解析：显式 libraryId 优先，缺省回落「当前激活库」（与 assets_migrate 同序）
fn resolve_lib(app: &AppHandle, library_id: &str) -> Option<Value> {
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

/// session:track —— 渲染层结算一段阅读会话（追加 JSONL 一行）
#[tauri::command]
pub fn session_track(app: AppHandle, args: Vec<Value>) -> Value {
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
    let lib_path = lib.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if safe_join(&lib_path, &rel).is_err() {
        return fail(E_PATH_ESCAPE, "路径越界，已拒绝");
    }
    let start = a.get("start").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let end = a.get("end").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let secs = sess_clamp_secs(start, end);
    if secs < SESSION_MIN_SECS {
        return ok(json!({ "secs": 0 }));
    }
    let lib_id = lib.get("id").and_then(|v| v.as_str()).unwrap_or(&library_id).to_string();
    let line = json!({
        "rel": rel,
        "start": start.round() as i64,
        "end": end.round() as i64,
        "secs": secs,
    });
    let file = sess_file_of(&app, &lib_id);
    if let Some(dir) = file.parent() {
        if let Err(e) = fs::create_dir_all(dir) {
            return fail(E_LOCAL_IO, &format!("本地写入失败：{}", e));
        }
    }
    use std::io::Write;
    let mut f = match fs::OpenOptions::new().create(true).append(true).open(&file) {
        Ok(f) => f,
        Err(e) => return fail(E_LOCAL_IO, &format!("本地写入失败：{}", e)),
    };
    if let Err(e) = writeln!(f, "{}", line) {
        return fail(E_LOCAL_IO, &format!("本地写入失败：{}", e));
    }
    ok(json!({ "secs": secs }))
}

/// session:stats —— 聚合近 N 天阅读会话（坏行跳过；无文件 = 空态）
#[tauri::command]
pub fn session_stats(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let library_id = a.get("libraryId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let days = a.get("days").and_then(|v| v.as_i64()).unwrap_or(SESSION_DAYS_DEFAULT);
    let lib = match resolve_lib(&app, &library_id) {
        Some(l) => l,
        None => {
            return ok(json!({
                "days": [], "totals": { "minutes": 0, "sessions": 0, "docs": 0 },
                "streak": { "current": 0, "longest": 0 }, "top": []
            }));
        }
    };
    let lib_id = lib.get("id").and_then(|v| v.as_str()).unwrap_or(&library_id).to_string();
    let file = sess_file_of(&app, &lib_id);
    let mut records: Vec<Value> = Vec::new();
    if let Ok(text) = fs::read_to_string(&file) {
        for ln in text.lines() {
            let t = ln.trim();
            if t.is_empty() {
                continue;
            }
            if let Ok(v) = serde_json::from_str::<Value>(t) {
                records.push(v);
            }
        }
    }
    ok(sess_aggregate(&records, Local::now().date_naive(), days))
}

// =====================================================================
// v3.33.0 年度阅读挑战（P3 观察项第二刀）
//
// 语义逐字对齐 Electron sessions/index.js（chgClampGoal / chgDayOfYear /
//   chgPaceMinutes / chgBadges / chgAggregate）：同一份 JSONL 派生，**零新落盘数据类型**，
//   徽章与进度全部现算（数据变了徽章就变，不保留「发过就永久亮」的历史）。
// 目标值单独落 <app_data_dir>/sessions/<libId>.goal.json，缺失/坏 JSON 一律回落默认 1200。
// =====================================================================

/// 年度目标夹取：非法 / <=0 → 默认 1200；否则夹取 [60, 60000]（越界按边界值，不报错）
pub(crate) fn chg_clamp_goal(m: f64) -> i64 {
    if !m.is_finite() {
        return CHG_GOAL_DEFAULT;
    }
    let n = m.round();
    if n <= 0.0 {
        return CHG_GOAL_DEFAULT;
    }
    (n as i64).clamp(CHG_GOAL_MIN, CHG_GOAL_MAX)
}

/// 当年第几天（1 起）+ 当年总天数（配速基准用，与 JS chgDayOfYear 同款）
fn chg_day_of_year(today: NaiveDate) -> (i64, i64) {
    let day = today.ordinal() as i64;
    let total = NaiveDate::from_ymd_opt(today.year(), 12, 31)
        .map(|d| d.ordinal() as i64)
        .unwrap_or(365);
    (day.clamp(1, total), total)
}

/// 配速基准：按年进度线性「今天该读到哪」（是基准不是承诺，面板内注明）
pub(crate) fn chg_pace_minutes(goal: f64, today: NaiveDate) -> i64 {
    let (day, total) = chg_day_of_year(today);
    ((chg_clamp_goal(goal) as f64) * (day as f64 / total as f64)).round() as i64
}

/// 徽章八枚（纯派生）
fn chg_badges(minutes: i64, sessions: i64, docs: i64, longest: i64, night: i64) -> Vec<Value> {
    let mk = |id: &str, name: &str, desc: &str, have: i64, need: i64| {
        json!({ "id": id, "name": name, "desc": desc, "have": have, "need": need, "got": have >= need })
    };
    vec![
        mk("first_open", "开卷", "当年首次打开文档阅读", sessions, 1),
        mk("hour_1", "一小时", "当年累计阅读 1 小时", minutes, 60),
        mk("hour_10", "十小时", "当年累计阅读 10 小时", minutes, 600),
        mk("hour_50", "五十小时", "当年累计阅读 50 小时", minutes, 3000),
        mk("week_7", "七日不辍", "当年最长连续阅读 7 天", longest, 7),
        mk("month_30", "月读不辍", "当年最长连续阅读 30 天", longest, 30),
        mk("docs_10", "博览十篇", "当年有阅读记录的文档达 10 篇", docs, 10),
        mk("night_owl", "夜读", "当年在 0–5 点开读（夜猫子彩蛋）", night, 1),
    ]
}

/// 年度聚合（与 JS chgAggregate 同款）：只算 today 所在年份；坏段过滤同 sess_aggregate。
fn chg_aggregate(records: &[Value], today: NaiveDate, goal_minutes: f64) -> Value {
    let year = today.format("%Y").to_string();
    let prefix = format!("{}-", year);
    let mut day_secs: BTreeMap<String, i64> = BTreeMap::new();
    let mut per_doc: BTreeMap<String, i64> = BTreeMap::new();
    let mut months = [0i64; 12];
    let mut total_secs = 0i64;
    let mut sessions = 0i64;
    let mut night = 0i64;
    for r in records {
        let rel = match r.get("rel").and_then(|v| v.as_str()) {
            Some(s) if !s.is_empty() => s.to_string(),
            _ => continue,
        };
        let start = r.get("start").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let end = r.get("end").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let secs = sess_clamp_secs(start, end);
        if secs < SESSION_MIN_SECS {
            continue;
        }
        let d = sess_local_date(start.round() as i64);
        if !d.starts_with(&prefix) {
            continue; // 只算当年（跨年记录不混进来）
        }
        *day_secs.entry(d.clone()).or_insert(0) += secs;
        *per_doc.entry(rel).or_insert(0) += secs;
        if let Some(mi) = d.get(5..7).and_then(|s| s.parse::<usize>().ok()) {
            if (1..=12).contains(&mi) {
                months[mi - 1] += secs;
            }
        }
        if let Some(t) = Local.timestamp_millis_opt(start.round() as i64).single() {
            let h = t.hour();
            if h < 5 {
                night += 1;
            }
        }
        total_secs += secs;
        sessions += 1;
    }
    let minutes = (total_secs as f64 / 60.0).round() as i64;
    let goal = chg_clamp_goal(goal_minutes);
    let docs = per_doc.len() as i64;
    let days = day_secs.len() as i64;
    let streak = sess_streak(&day_secs, &today.format("%Y-%m-%d").to_string());
    let longest = streak.get("longest").and_then(|v| v.as_i64()).unwrap_or(0);
    let months_json: Vec<Value> = months
        .iter()
        .enumerate()
        .map(|(i, s)| json!({ "month": i as i64 + 1, "minutes": (*s as f64 / 60.0).round() as i64 }))
        .collect();
    let mut top: Vec<(String, i64)> = per_doc
        .iter()
        .map(|(rel, s)| (rel.clone(), ((*s as f64 / 60.0).round() as i64)))
        .collect();
    top.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    top.truncate(5);
    let top_json: Vec<Value> = top.iter().map(|(rel, m)| json!({ "rel": rel, "minutes": m })).collect();
    let pace = chg_pace_minutes(goal as f64, today);
    let percent = ((minutes as f64 / goal as f64) * 100.0).round() as i64;
    json!({
        "year": today.year(),
        "goalMinutes": goal,
        "minutes": minutes,
        "sessions": sessions,
        "days": days,
        "docs": docs,
        "percent": percent.min(100),
        "remainMinutes": (goal - minutes).max(0),
        "paceMinutes": pace,
        "gapMinutes": minutes - pace,
        "streak": streak,
        "months": months_json,
        "top": top_json,
        "badges": chg_badges(minutes, sessions, docs, longest, night),
    })
}

/// 读目标值：文件缺失 / 坏 JSON / 非法值一律回落默认（绝不因坏文件让面板打不开）
fn chg_read_goal(app: &AppHandle, library_id: &str) -> i64 {
    match fs::read_to_string(chg_goal_file_of(app, library_id)) {
        Ok(t) => match serde_json::from_str::<Value>(&t) {
            Ok(v) => chg_clamp_goal(v.get("goalMinutes").and_then(|x| x.as_f64()).unwrap_or(0.0)),
            Err(_) => CHG_GOAL_DEFAULT,
        },
        Err(_) => CHG_GOAL_DEFAULT,
    }
}

/// 读回会话记录（坏行跳过；无文件 = 空）
fn sess_read_records(app: &AppHandle, library_id: &str) -> Vec<Value> {
    let mut records: Vec<Value> = Vec::new();
    if let Ok(text) = fs::read_to_string(sess_file_of(app, library_id)) {
        for ln in text.lines() {
            let t = ln.trim();
            if t.is_empty() {
                continue;
            }
            if let Ok(v) = serde_json::from_str::<Value>(t) {
                records.push(v);
            }
        }
    }
    records
}

/// session:challenge —— 当年聚合 + 目标 + 徽章（纯读，零副作用）
#[tauri::command]
pub fn session_challenge(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let library_id = a.get("libraryId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let today = Local::now().date_naive();
    let lib = match resolve_lib(&app, &library_id) {
        Some(l) => l,
        None => return ok(chg_aggregate(&[], today, CHG_GOAL_DEFAULT as f64)),
    };
    let lib_id = lib.get("id").and_then(|v| v.as_str()).unwrap_or(&library_id).to_string();
    let records = sess_read_records(&app, &lib_id);
    let goal = chg_read_goal(&app, &lib_id);
    ok(chg_aggregate(&records, today, goal as f64))
}

/// session:challengeGoal —— 调整年度目标（夹取后如实返回落盘值；越界不报错）
#[tauri::command]
pub fn session_challenge_goal(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let library_id = a.get("libraryId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let lib = match resolve_lib(&app, &library_id) {
        Some(l) => l,
        None => return fail(E_NO_LIB, "库不存在"),
    };
    let raw = a
        .get("goalMinutes")
        .and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|s| s.trim().parse::<f64>().ok())))
        .unwrap_or(0.0);
    if !raw.is_finite() || raw.round() <= 0.0 {
        return fail(E_PARAM, "目标必须是正数分钟");
    }
    let goal = chg_clamp_goal(raw);
    let lib_id = lib.get("id").and_then(|v| v.as_str()).unwrap_or(&library_id).to_string();
    let file = chg_goal_file_of(&app, &lib_id);
    if let Some(dir) = file.parent() {
        if let Err(e) = fs::create_dir_all(dir) {
            return fail(E_LOCAL_IO, &format!("本地写入失败：{}", e));
        }
    }
    if let Err(e) = fs::write(&file, json!({ "goalMinutes": goal }).to_string()) {
        return fail(E_LOCAL_IO, &format!("本地写入失败：{}", e));
    }
    ok(json!({ "goalMinutes": goal }))
}

// ---- 单测（纯逻辑确定性：固定日期基准，不依赖当下时钟）----
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamp_secs_bounds() {
        // 入参为毫秒时间戳（与渲染层 Date.now() 同单位）
        assert_eq!(sess_clamp_secs(0.0, 100.0), 0); // 非法起点不计
        assert_eq!(sess_clamp_secs(100.0, 100.0), 0); // end<=start 不计
        assert_eq!(sess_clamp_secs(1000.0, 1000.5), 0); // <1s 不计
        assert_eq!(sess_clamp_secs(-1.0, 10.0), 0);
        assert_eq!(sess_clamp_secs(1.0, 1.0 + 3600.0 * 9.0 * 1000.0), SESSION_MAX_SECS); // 9h 挂机截到 4h
        assert_eq!(sess_clamp_secs(1.0, 1.0 + 90.0 * 1000.0), 90);
    }

    #[test]
    fn aggregate_days_window_and_top() {
        let today = NaiveDate::from_ymd_opt(2026, 11, 14).unwrap();
        // 2026-11-14 08:00 本地（毫秒时间戳按本地时区解析回日期，纯函数用日历时秒构造）
        let mk = |rel: &str, base_secs: i64, span: i64| -> Value {
            // 用固定日期的本地午夜 + base_secs 构造 start/end，保证分桶确定性
            let midnight = Local
                .with_ymd_and_hms(2026, 11, 14, 0, 0, 0)
                .single()
                .unwrap()
                .timestamp_millis();
            let s = (midnight + base_secs * 1000) as f64;
            json!({ "rel": rel, "start": s, "end": s + (span * 1000) as f64, "secs": span })
        };
        let recs = vec![mk("a.md", 3600, 600), mk("a.md", 7200, 300), mk("b.md", 100, 120)];
        let v = sess_aggregate(&recs, today, 3);
        let days = v["days"].as_array().unwrap();
        assert_eq!(days.len(), 3);
        assert_eq!(days[0]["date"], json!("2026-11-12"));
        assert_eq!(days[2]["date"], json!("2026-11-14"));
        assert_eq!(days[2]["minutes"], json!(17)); // (600+300+120)/60 = 17
        assert_eq!(days[2]["sessions"], json!(3));
        assert_eq!(v["totals"]["minutes"], json!(17));
        assert_eq!(v["totals"]["sessions"], json!(3));
        assert_eq!(v["totals"]["docs"], json!(2));
        let top = v["top"].as_array().unwrap();
        assert_eq!(top.len(), 2);
        assert_eq!(top[0]["rel"], json!("a.md"));
        assert_eq!(top[0]["minutes"], json!(15));
        assert_eq!(v["streak"]["current"], json!(1)); // 仅今天有
        assert_eq!(v["streak"]["longest"], json!(1));
    }

    #[test]
    fn aggregate_skips_bad_rows_and_clamps() {
        let today = NaiveDate::from_ymd_opt(2026, 11, 14).unwrap();
        let recs = vec![
            json!({ "rel": "", "start": 1.0, "end": 2.0 }), // 空 rel 跳过
            json!({ "rel": "x.md", "start": 100.0, "end": 100.0 }), // 零时长跳过
            json!({ "rel": "y.md", "start": 1.0, "end": 1.0 + 3600.0 * 100.0 * 1000.0 }), // 挂机截 4h
        ];
        let v = sess_aggregate(&recs, today, 7);
        assert_eq!(v["totals"]["minutes"], json!(240));
        assert_eq!(v["totals"]["sessions"], json!(1));
        assert_eq!(v["totals"]["docs"], json!(1));
    }

    #[test]
    fn streak_walks_back_to_yesterday() {
        let mut m: BTreeMap<String, i64> = BTreeMap::new();
        m.insert("2026-11-12".into(), 60);
        m.insert("2026-11-13".into(), 60);
        let v = sess_streak(&m, "2026-11-14"); // 今天没读 → 从昨天回溯
        assert_eq!(v["current"], json!(2));
        assert_eq!(v["longest"], json!(2));
    }

    // ---- v3.33.0 年度阅读挑战 ----

    #[test]
    fn challenge_goal_clamp_bounds() {
        // 非法 / 非正 → 默认 1200（不是 0，也不是拒绝）
        assert_eq!(chg_clamp_goal(0.0), CHG_GOAL_DEFAULT);
        assert_eq!(chg_clamp_goal(-5.0), CHG_GOAL_DEFAULT);
        assert_eq!(chg_clamp_goal(f64::NAN), CHG_GOAL_DEFAULT);
        // 越界夹取到边界（60 = 1h / 60000 = ~1000h）
        assert_eq!(chg_clamp_goal(1.0), CHG_GOAL_MIN);
        assert_eq!(chg_clamp_goal(9_999_999.0), CHG_GOAL_MAX);
        assert_eq!(chg_clamp_goal(1200.4), 1200);
        assert_eq!(chg_clamp_goal(1200.6), 1201);
    }

    #[test]
    fn challenge_pace_is_linear_by_day() {
        let today = NaiveDate::from_ymd_opt(2026, 11, 14).unwrap(); // 2026 非闰年：第 318 天 / 365
        assert_eq!(chg_day_of_year(today), (318, 365));
        assert_eq!(chg_pace_minutes(3650.0, today), 3180); // 3650 × 318/365 = 3180
        let jan1 = NaiveDate::from_ymd_opt(2026, 1, 1).unwrap();
        assert_eq!(chg_pace_minutes(3650.0, jan1), 10); // 首日基准极小，不虚高
        let leap = NaiveDate::from_ymd_opt(2028, 12, 31).unwrap(); // 2028 闰年 366 天
        assert_eq!(chg_day_of_year(leap), (366, 366));
        assert_eq!(chg_pace_minutes(1200.0, leap), 1200);
    }

    #[test]
    fn challenge_aggregate_filters_year_and_badges() {
        let today = NaiveDate::from_ymd_opt(2026, 11, 14).unwrap();
        let mk = |y: i32, mo: u32, d: u32, h: u32, span: i64| -> Value {
            let s = Local.with_ymd_and_hms(y, mo, d, h, 0, 0).single().unwrap().timestamp_millis() as f64;
            json!({ "rel": "x.md", "start": s, "end": s + (span * 1000) as f64, "secs": span })
        };
        let recs = vec![
            mk(2025, 12, 31, 10, 600), // 去年 → 排除
            mk(2026, 3, 5, 10, 600),   // 10 分钟（白天）
            mk(2026, 3, 6, 2, 600),    // 10 分钟（0–5 点 → 夜读）
        ];
        let v = chg_aggregate(&recs, today, 1200.0);
        assert_eq!(v["year"], json!(2026));
        assert_eq!(v["minutes"], json!(20));
        assert_eq!(v["sessions"], json!(2));
        assert_eq!(v["days"], json!(2));
        assert_eq!(v["goalMinutes"], json!(1200));
        assert_eq!(v["percent"], json!(2)); // 20/1200 = 1.67 → 2
        assert_eq!(v["remainMinutes"], json!(1180));
        assert_eq!(v["paceMinutes"], json!(1045)); // 1200 × 318/365 = 1045.48 → 1045
        assert_eq!(v["months"][2]["minutes"], json!(20)); // 3 月 05 日 + 06 日各 10 分钟
        assert_eq!(v["months"][11]["minutes"], json!(0));
        let badges = v["badges"].as_array().unwrap();
        assert_eq!(badges.len(), 8);
        let got = |id: &str| badges.iter().find(|b| b["id"] == json!(id)).unwrap()["got"].as_bool().unwrap();
        assert!(got("first_open"));
        assert!(!got("hour_1")); // 20 分钟 < 60
        assert!(got("night_owl"));
        assert!(!got("week_7"));
    }
}
