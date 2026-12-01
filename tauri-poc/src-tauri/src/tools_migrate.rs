// =====================================================================
// tools_migrate.rs —— v3.19.0：AI 工具元数据目录迁移（U-04）
//
// 背景（问题清单 U-04，2026-11-12 若云老师验收）：
//   Tauri 版「工具元数据 · AI 可调用的工具」弹窗报「未取到工具元数据」
//   —— aiToolsCatalog 通道在桥的 PENDING 清单里，Rust 侧没有对应命令。
//
// 做法（为什么不是手抄）：
//   工具声明由 tools/registry.js 内建 + ai/index.js 若干处显式 register 拼成，
//   手抄必然漂移。故用 _extract_tools_catalog.js 走 createAi().register(fakeIpc)
//   截获**真实 handler** 导出 ai/tools-catalog.json，Rust 侧 include_str 同一份文件
//   （与 builtin-pack.json 同款双端共源）。门禁 _check_v3190 会重跑导出逻辑比对，
//   JSON 一旦与运行时不一致即红。
//
// 边界（诚实）：
//   · 本命令只出**声明**（id/wire/title/displayName/summary/examples/sideEffect/
//     version/origin/paramsSchema），不含任何 handler。
//   · Tauri 版工具执行链（工具循环 / 审批 / MCP server）尚未迁移，故弹窗列出的是
//     「Electron 侧注册表里有哪些工具」，不等于本版能调用——这一点在渲染层按
//     runnable 字段如实标注（见 ai:tools:catalog 的 runnable 计算）。
// =====================================================================

use serde_json::{json, Value};
use tauri::AppHandle;

/// 双端共源：与 Electron 侧 _extract_tools_catalog.js 导出的是同一个文件
/// v3.21.0：pub(crate) —— tools_loop.rs 的 wire 面同取这一份（wireRead 字段）
pub(crate) const TOOLS_CATALOG_JSON: &str = include_str!("../../../ai/tools-catalog.json");

/// Tauri 版本已具备执行链的工具 id。
/// v3.21.0：内建只读 5 只随工具循环落地可调用（tools_loop.rs）。
/// v3.22.0：append_diary 随审批链路落地（第 6 只；其余写/联网/danger 未迁，不谎报）。
/// 渲染层据此把「本版可调用 / 本版未迁移」分开显示，不把没做的说成能用。
const RUNNABLE_IDS: &[&str] = &[
    "glean.list_docs",
    "glean.search_notes",
    "glean.read_note",
    "glean.recent_notes",
    "glean.list_diary",
    // v3.22.0：append_diary 随审批链路落地
    "glean.append_diary",
    // v3.23.0（迁移第三批收尾）：append 家族第二只 + create_folder（常规审批，不挂 allowAppend）
    "glean.meeting_extract_actions",
    "glean.create_folder",
];

fn catalog_payload() -> Value {
    match serde_json::from_str::<Value>(TOOLS_CATALOG_JSON) {
        Ok(v) => {
            let mut tools = v.get("tools").cloned().unwrap_or(json!([]));
            if let Some(arr) = tools.as_array_mut() {
                for t in arr.iter_mut() {
                    if let Some(obj) = t.as_object_mut() {
                        let id = obj.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
                        let runnable = RUNNABLE_IDS.contains(&id.as_str());
                        obj.insert("runnable".into(), json!(runnable));
                    }
                }
            }
            json!({ "ok": true, "tools": tools })
        }
        // fail-soft：与 Electron 同口径——解析失败返回 ok:false + 空数组，绝不抛
        Err(e) => json!({
            "ok": false,
            "tools": [],
            "error": format!("工具目录读取失败：{}", e)
        }),
    }
}

/// ai:tools:catalog —— 渲染层「元数据卡 / 审批弹层 / 工具卡」的同一份来源
#[tauri::command]
pub fn ai_tools_catalog(_app: AppHandle, _args: Vec<Value>) -> Value {
    catalog_payload()
}
