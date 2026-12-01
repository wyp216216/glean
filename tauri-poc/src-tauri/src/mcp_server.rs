// =====================================================================
// mcp_server.rs —— v3.31.0 迁移收官：Glean 作为 MCP Server 的无头 stdio 服务
// （迁移主线最后一批 aiMcp 5 通道的落地面：aiMcpServerProbe 以子进程拉起
//   `<exe> --glean-mcp` 做真实 stdio 握手自检；外部 MCP 客户端（Claude Desktop
//   等）也走同一入口。无头语义逐字对齐 Electron mcp-server.js runMcp：
//
//   · newline-delimited JSON-RPC 2.0：initialize / ping / tools/list / tools/call
//   · exposed 总闸**真拒服务**（§6.1.1）：仅显式 false 才拒（fail-open），退出码 3
//     —— 外部客户端据此报「连接失败」而非静默挂起
//   · toolAllow 过滤 + append_diary 受 allowAppend 总闸（缺省全放行，兼容存量）
//   · tools/call **双重拒绝**（裁定 D）：未知工具 / 已知但未获准都 -32602
//     —— 藏起来 ≠ 拦住，否则总闸是假的
//
// 与 Electron 的诚实差异（登记，不谎报）：
//   · storyboard_generate 不在 Tauri MCP 面（提示词编译不在 Rust 可执行集，
//     v3.19 runnable 原则同款：不可执行不谎报可调用）→ v3.81.0 起对外 13 工具
//     （Electron 14 = 9 - storyboard + reading_progress 两只 + marks_list + unresolved_links
//      + orphan_docs + backlinks）
//   · 无 ELECTRON_RUN_AS_NODE 概念：Tauri exe 即 server 本体，shim 直接指向 exe
//
// 无头启动形态（lib.rs）：headless 时 ① 不注册 single-instance（无头实例可与
//   GUI 并存，不抢单实例锁）② context.config_mut().app.windows.clear() 不建窗口
//   ③ build() 后不进事件循环，主线程直接跑 stdin 循环，EOF 即退出。
// =====================================================================

use serde_json::{json, Value};
use std::io::Write as _;
use tauri::AppHandle;

use crate::commands::load_settings;
use crate::tools_loop::exec_tool;

pub(crate) const MCP_PROTOCOL_VERSION: &str = "2024-11-05";
pub(crate) const MCP_SERVER_NAME: &str = "glean";

// ---------------------------------------------------------------------
// 对外工具集（与 tools/glean-tools.js toolDefs() 跨源共真源）
// 门禁 _check_v3310_ai_mcp.js 直读本 JSON 与 Electron toolDefs() 逐字段比对：
//   name / description / inputSchema 全等 + 恰好缺 storyboard_generate。
// ---------------------------------------------------------------------
// MCP_TOOLS_BEGIN
pub(crate) const MCP_TOOLS_JSON: &str = r#"[
  {
    "name": "list_docs",
    "description": "列出 Glean 当前文档库的全部文档（md / txt / json，相对路径 + 修改时间）",
    "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
  },
  {
    "name": "search_notes",
    "description": "按关键词搜索 Glean 摘抄库（默认搜文件名，fulltext=true 时同时搜正文），返回命中片段",
    "inputSchema": { "type": "object", "properties": { "query": { "type": "string" }, "fulltext": { "type": "boolean" } }, "required": ["query"] }
  },
  {
    "name": "read_note",
    "description": "读取 Glean 库内指定文档全文。path 支持相对路径、文件名或标题",
    "inputSchema": { "type": "object", "properties": { "path": { "type": "string" } }, "required": ["path"] }
  },
  {
    "name": "recent_notes",
    "description": "Glean 库内最近修改的 N 篇文档（默认 10）",
    "inputSchema": { "type": "object", "properties": { "limit": { "type": "number" } } }
  },
  {
    "name": "list_diary",
    "description": "列出 Glean 日记（日记/YYYY/YYYY-MM/ 目录下按日期命名的文档）",
    "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
  },
  {
    "name": "append_diary",
    "description": "向 Glean 某天的日记追加一段内容（默认今天；文件不存在会用模板创建）。只追加不修改已有内容",
    "inputSchema": { "type": "object", "properties": { "content": { "type": "string" }, "date": { "type": "string", "description": "YYYY-MM-DD，缺省今天" } }, "required": ["content"] }
  },
  {
    "name": "meeting_extract_actions",
    "description": "把模型抽出的行动项追加到某份**会议纪要**的「待办」小节末尾（只追加，不改既有行、不动其他段；非会议纪要一律拒绝）",
    "inputSchema": { "type": "object", "properties": { "rel": { "type": "string", "description": "会议纪要文档的相对路径" }, "items": { "type": "array", "description": "行动项数组；每条 { text, owner?, due? }，due 用 YYYY-MM-DD", "items": { "type": "object", "properties": { "text": { "type": "string" }, "owner": { "type": "string" }, "due": { "type": "string" } }, "required": ["text"] } } }, "required": ["rel", "items"] }
  },
  {
    "name": "reading_progress_get",
    "description": "查询某篇文档的阅读进度（读到百分之几、最近更新时间）。path 支持相对路径、文件名或标题",
    "inputSchema": { "type": "object", "properties": { "path": { "type": "string" } }, "required": ["path"] }
  },
  {
    "name": "reading_progress_set",
    "description": "把某篇文档的阅读进度置到指定位置（0..1，如 0.62 表示 62%）。只写阅读位置记录，不改文档内容",
    "inputSchema": { "type": "object", "properties": { "path": { "type": "string" }, "pct": { "type": "number", "description": "0..1，如 0.62 表示 62%" } }, "required": ["path", "pct"] }
  },
  {
    "name": "marks_list",
    "description": "列出 Glean 全库划线（正文 ==这样== 的高亮句子），按文档分组、最近修改在前。默认只给引文、不带上下文以省上下文；withContext=true 才带前后文。threads=true 同时列出收藏的线索（默认只报条数）",
    "inputSchema": { "type": "object", "properties": { "kw": { "type": "string", "description": "只保留引文/上下文/标题/路径里含该词的划线" }, "limit": { "type": "number", "description": "最多列几条（默认 40，上限 200）" }, "withContext": { "type": "boolean", "description": "是否附带每条划线的前后文（默认 false）" }, "threads": { "type": "boolean", "description": "是否同时列出收藏的线索（默认 false，只报条数）" } } }
  },
  {
    "name": "unresolved_links",
    "description": "列出 Glean 库里解析不到目标文档的双链 [[目标]]（含同名歧义）：按引用文档分组给出行号与原目标。只读清单，不改任何文件；改名整理后可用它确认没留下断链",
    "inputSchema": { "type": "object", "properties": { "limit": { "type": "number", "description": "最多列几条（默认 40，上限 200）" } } }
  },
  {
    "name": "orphan_docs",
    "description": "列出 Glean 库里没有任何其他文档双链指向的孤岛文档（零入链）：按路径排序。只读清单，不改任何文件；整理库结构时可用它找出没人引用的篇目",
    "inputSchema": { "type": "object", "properties": { "limit": { "type": "number", "description": "最多列几条（默认 40，上限 200）" } } }
  },
  {
    "name": "backlinks",
    "description": "列出引用了某篇文档的全部文档（[[双链]] 反链，谁引用了我）：每篇引用者给出所在行号与上下文片段，按路径排序。path 支持相对路径、文件名或标题。只读清单，不改任何文件",
    "inputSchema": { "type": "object", "properties": { "path": { "type": "string", "description": "被引用文档：相对路径、文件名或标题" }, "limit": { "type": "number", "description": "最多列几篇（默认 40，上限 200）" } }, "required": ["path"] }
  },
  {
    "name": "append_section",
    "description": "向 Glean 库内某篇 md 文档的指定标题小节末尾追加一段内容（只追加，不改既有行；标题不存在或重名歧义会明确报错，绝不猜、不新建小节）。path 支持相对路径、文件名或标题",
    "inputSchema": { "type": "object", "properties": { "path": { "type": "string", "description": "目标文档：相对路径、文件名或标题" }, "heading": { "type": "string", "description": "目标小节标题（不带 # 号，按标题文字精确匹配；重名歧义会拒绝）" }, "content": { "type": "string", "description": "要追加的内容（可多行）" } }, "required": ["path", "heading", "content"] }
  }
]"#;
// MCP_TOOLS_END

/// MCP 对外工具全集（tools/list 与 aiMcpServerGet 的 tools[] 同源）
pub(crate) fn mcp_tools() -> Vec<Value> {
    serde_json::from_str(MCP_TOOLS_JSON).unwrap_or_default()
}

/// 已知工具名（aiMcpServerSet 的 toolAllow 白名单裁剪同源）
pub(crate) fn mcp_known_names() -> Vec<String> {
    mcp_tools()
        .iter()
        .filter_map(|t| t.get("name").and_then(|v| v.as_str()).map(String::from))
        .collect()
}

// ---------------------------------------------------------------------
// 过滤器（fail-open：仅显式 false 才算关；toolAllow 非数组 = 全放行）
// ---------------------------------------------------------------------
pub(crate) struct McpFilter {
    pub tool_allow: Option<Vec<String>>,
    pub allow_append: bool,
}

pub(crate) fn filter_from_settings(s: &Value) -> McpFilter {
    let m = s.get("mcpServer");
    McpFilter {
        tool_allow: m
            .and_then(|m| m.get("toolAllow"))
            .and_then(|v| v.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(String::from))
                    .collect()
            }),
        allow_append: !matches!(
            m.and_then(|m| m.get("allowAppend")).and_then(|v| v.as_bool()),
            Some(false)
        ),
    }
}

/// §6.1 过滤：toolAllow 白名单 + 写工具受 allowAppend 总闸
/// （Electron mcp-server.js allowedTools 逐字对齐：v3.86.0 起写工具两只 append_diary /
///   append_section 同挂总闸；meeting_extract_actions 只受 toolAllow 管——现状平移）
pub(crate) fn allowed_tools(filter: &McpFilter) -> Vec<Value> {
    mcp_tools()
        .into_iter()
        .filter(|t| {
            let name = t.get("name").and_then(|v| v.as_str()).unwrap_or("");
            if let Some(allow) = &filter.tool_allow {
                if !allow.iter().any(|a| a == name) {
                    return false;
                }
            }
            if (name == "append_diary" || name == "append_section") && !filter.allow_append {
                return false;
            }
            true
        })
        .collect()
}

// ---------------------------------------------------------------------
// JSON-RPC 响应构造（newline-delimited 单帧）
// ---------------------------------------------------------------------
fn result_msg(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}
fn error_msg(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// 分派前闸：缺 method / notifications/* → None（无响应，静默忽略）
pub(crate) fn dispatchable_method(msg: &Value) -> Option<&str> {
    let method = msg.get("method").and_then(|v| v.as_str())?;
    if method.starts_with("notifications/") {
        return None;
    }
    Some(method)
}

/// 单条请求处理（无响应返回 None：notifications/* 与缺 method 静默忽略）
pub(crate) fn handle_msg(app: &AppHandle, filter: &McpFilter, msg: &Value) -> Option<Value> {
    let method = dispatchable_method(msg)?;
    let id = msg.get("id").cloned().unwrap_or(Value::Null);
    match method {
        "initialize" => Some(result_msg(
            id,
            json!({
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": { "tools": {} },
                "serverInfo": { "name": MCP_SERVER_NAME, "version": app.package_info().version.to_string() }
            }),
        )),
        "ping" => Some(result_msg(id, json!({}))),
        "tools/list" => Some(result_msg(id, json!({ "tools": allowed_tools(filter) }))),
        "tools/call" => {
            let p = msg.get("params").cloned().unwrap_or(json!({}));
            let name = p.get("name").and_then(|v| v.as_str()).unwrap_or("");
            // 裁定 D 双重拒绝：未知 / 已知但未获准，两类都 -32602（沿用既有错误码）
            if !mcp_tools()
                .iter()
                .any(|t| t.get("name").and_then(|v| v.as_str()) == Some(name))
            {
                return Some(error_msg(id, -32602, &format!("未知工具：{}", name)));
            }
            if !allowed_tools(filter)
                .iter()
                .any(|t| t.get("name").and_then(|v| v.as_str()) == Some(name))
            {
                return Some(error_msg(id, -32602, &format!("工具未获准：{}", name)));
            }
            let args = p.get("arguments").cloned().unwrap_or(json!({}));
            // 与 GUI 工具循环同一执行核心（exec_tool：只读 5 + append 家族三写）
            match exec_tool(app, &format!("glean__{}", name), &args) {
                Ok(text) => Some(result_msg(
                    id,
                    json!({ "content": [ { "type": "text", "text": text } ] }),
                )),
                Err(e) => Some(error_msg(id, -32602, &e)),
            }
        }
        _ => Some(error_msg(id, -32601, &format!("方法不存在：{}", method))),
    }
}

// ---------------------------------------------------------------------
// 无头主循环（lib.rs headless 分支调用；返回进程退出码）
// ---------------------------------------------------------------------
pub(crate) fn run_headless(app: &AppHandle) -> i32 {
    // §6.1.1 exposed 总闸真拒服务：fail-open，仅显式 false 才拒；退出码 3
    let s = load_settings(app);
    if matches!(
        s.get("mcpServer")
            .and_then(|m| m.get("exposed"))
            .and_then(|v| v.as_bool()),
        Some(false)
    ) {
        eprintln!("[glean-mcp] 服务端已在 Glean 设置中关闭（mcpServer.exposed=false），拒绝服务。");
        return 3;
    }
    let filter = filter_from_settings(&s);
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    let mut buf = String::new();
    loop {
        buf.clear();
        match stdin.read_line(&mut buf) {
            Ok(0) | Err(_) => break, // EOF / 读失败：收尾退出
            Ok(_) => {}
        }
        let line = buf.trim();
        if line.is_empty() {
            continue;
        }
        let msg: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(_) => continue, // 非 JSON 帧直接跳过（不断流，与 Electron 同）
        };
        if let Some(resp) = handle_msg(app, &filter, &msg) {
            let mut frame = serde_json::to_string(&resp).unwrap_or_default();
            frame.push('\n');
            if out.write_all(frame.as_bytes()).is_err() {
                break;
            }
            let _ = out.flush();
        }
    }
    0
}

// ---------------------------------------------------------------------
// 单测（纯逻辑区：过滤 / 响应构造 / 工具集形状；执行路径归真机探针）
// ---------------------------------------------------------------------
#[cfg(test)]
mod tests {
    use super::*;

    fn filter(allow: Option<Vec<&str>>, allow_append: bool) -> McpFilter {
        McpFilter {
            tool_allow: allow.map(|a| a.into_iter().map(String::from).collect()),
            allow_append,
        }
    }

    #[test]
    fn tools_shape_without_storyboard() {
        let tools = mcp_tools();
        assert_eq!(tools.len(), 14, "Tauri MCP 面 = Electron 15 - storyboard_generate（v3.86.0 起 +append_section）");
        let names: Vec<&str> = tools
            .iter()
            .filter_map(|t| t.get("name").and_then(|v| v.as_str()))
            .collect();
        assert_eq!(
            names,
            vec![
                "list_docs",
                "search_notes",
                "read_note",
                "recent_notes",
                "list_diary",
                "append_diary",
                "meeting_extract_actions",
                "reading_progress_get",
                "reading_progress_set",
                "marks_list",
                "unresolved_links",
                "orphan_docs",
                "backlinks",
                "append_section"
            ]
        );
        for t in &tools {
            assert!(t.get("description").and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false), "{} 缺 description", t["name"]);
            assert!(t.get("inputSchema").map(|v| v.is_object()).unwrap_or(false), "{} 缺 inputSchema", t["name"]);
        }
        assert!(!names.contains(&"storyboard_generate"), "不可执行的工具绝不谎报可调用");
    }

    #[test]
    fn known_names_match_tools() {
        assert_eq!(mcp_known_names().len(), 14);
        assert!(mcp_known_names().contains(&"list_docs".to_string()));
        assert!(mcp_known_names().contains(&"append_diary".to_string()));
        assert!(mcp_known_names().contains(&"reading_progress_set".to_string()));
        assert!(mcp_known_names().contains(&"marks_list".to_string()));
        assert!(mcp_known_names().contains(&"unresolved_links".to_string()));
        assert!(mcp_known_names().contains(&"orphan_docs".to_string()));
        assert!(mcp_known_names().contains(&"backlinks".to_string()));
        assert!(mcp_known_names().contains(&"append_section".to_string()));
    }

    #[test]
    fn filter_fail_open() {
        // 缺 mcpServer 节 → 全放行（兼容存量，不升级即断）
        let f = filter_from_settings(&json!({}));
        assert!(f.tool_allow.is_none());
        assert!(f.allow_append);
        // 显式 false 才关
        let f = filter_from_settings(&json!({ "mcpServer": { "allowAppend": false } }));
        assert!(!f.allow_append);
        let f = filter_from_settings(&json!({ "mcpServer": { "allowAppend": true } }));
        assert!(f.allow_append);
        // toolAllow 非数组 = 全放行
        let f = filter_from_settings(&json!({ "mcpServer": { "toolAllow": "garbage" } }));
        assert!(f.tool_allow.is_none());
    }

    #[test]
    fn allowed_tools_whitelist_and_append_gate() {
        let all = filter(None, true);
        // 11 → 12（v3.75.0 加 orphan_docs）→ 13（v3.81.0 加 backlinks）→ 14（v3.86.0 加 append_section）
        assert_eq!(allowed_tools(&all).len(), 14);
        // 只放行两个
        let two = filter(Some(vec!["list_docs", "append_diary"]), true);
        let names: Vec<String> = allowed_tools(&two)
            .iter()
            .filter_map(|t| t.get("name").and_then(|v| v.as_str()).map(String::from))
            .collect();
        assert_eq!(names, vec!["list_docs", "append_diary"]);
        // allowAppend=false 藏两只写工具（v3.86.0：append_diary + append_section 同挂总闸；
        // meeting 不受总闸——Electron 现状平移）
        let no_append = filter(None, false);
        let names: Vec<String> = allowed_tools(&no_append)
            .iter()
            .filter_map(|t| t.get("name").and_then(|v| v.as_str()).map(String::from))
            .collect();
        // 10 → 11（v3.75.0）→ 12（v3.81.0）→ 12（v3.86.0 加 append_section 后 14-2=12）
        assert_eq!(names.len(), 12);
        assert!(!names.iter().any(|n| n == "append_diary"));
        assert!(!names.iter().any(|n| n == "append_section"));
        assert!(names.iter().any(|n| n == "meeting_extract_actions"));
        // 全关是合法状态：toolAllow=[] → 空
        let none = filter(Some(vec![]), true);
        assert!(allowed_tools(&none).is_empty());
    }

    #[test]
    fn notifications_and_unknown_method() {
        // notifications/* 与缺 method → 无响应（分派前闸，纯函数直测）
        assert!(dispatchable_method(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).is_none());
        assert!(dispatchable_method(&json!({ "jsonrpc": "2.0" })).is_none());
        assert_eq!(dispatchable_method(&json!({ "jsonrpc": "2.0", "method": "ping" })), Some("ping"));
    }

    #[test]
    fn error_shapes() {
        let e = error_msg(json!(7), -32602, "未知工具：x");
        assert_eq!(e["jsonrpc"], "2.0");
        assert_eq!(e["id"], 7);
        assert_eq!(e["error"]["code"], -32602);
        assert_eq!(e["error"]["message"], "未知工具：x");
        let r = result_msg(json!(1), json!({}));
        assert_eq!(r["result"], json!({}));
    }
}
