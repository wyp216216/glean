# 拾穗 Glean — v2.7.0 交付总览（2026-09-21）

## 一句话结论

**v2.7.0 十项需求全部落地交付。** 产物 `dist/Glean-便携版-2.7.0.zip`（129.0 MB / 115 文件），四方 md5 全等（`ec67ac2d…`），真实 GUI 启动 16/16 通过，**全量 1104 项断言零失败**。

详细交付说明：`交付说明-v2.7.0.md`　|　需求台账与落地记录：`docs/v2/17-需求调研与分析-v2.7.md`

## 十项需求落地

| 类别 | 编号 | 内容 | 状态 |
|---|---|---|---|
| 缺陷 | R1 | 悬浮球「主题」双根因：定位脱锚兜底 + 代理点击被立刻关掉（stopPropagation + 直调） | ✅ |
| 缺陷 | R5 | 语法参考弹窗 560px → 800px 大档 | ✅ |
| 缺陷 | D2 | 快捷键提示窗遮挡底部 → 限高 `calc(100vh - 56px)` + 先显示再测量 | ✅ |
| 缺陷 | D3 | 文档路径常显（移出可折叠工具区，单行 ellipsis） | ✅ |
| 中改 | D1 | 列表高亮错位 → 测量口径改 `offsetTop`/`offsetHeight` + 动画结束补测 | ✅ |
| 中改 | R6 | 悬浮球改「滑入即展示」（mousemove 子树判定 + 180ms 消抖 + 点击锁定） | ✅ |
| 大改 | R3 | 模板关联 + 类型工具列（日记/摘抄笔记/会议周报，各配归档路径） | ✅ |
| 大改 | R2 | 编辑器 AI 助手（OpenAI 兼容接入、safeStorage 凭据、SSE 流式、diff 预览三键落盘） | ✅ |
| 大改 | R4 | 粒子动效四场景（切主题迸发/保存星屑/删除碎裂/悬浮球拖尾） | ✅ |
| 收尾 | — | 新增 2 道防线 + 全量回归 + 打包 2.7.0 | ✅ |

## 三条最值得记的技术决策

1. **D1 换口径，不加延时**——真凶是 `getBoundingClientRect()` 被进场动画 `translateY(8px)` 与 hover `translateY(-2px)` 污染；改用布局值 `offsetTop` 天然免疫，比「加 setTimeout 等动画跑完」在慢机器上更稳。
2. **R6 放弃 mouseenter/mouseleave**——两个致命缺陷：子树不会二次触发 `mouseenter`（穿越环上 12 项空隙后无法续命消抖）＋ 全屏遮罩会盖住环上空隙导致指针被判「离开」。改 `document mousemove` + `fabEl.contains(e.target)`。
3. **AI 凭据红线**——ApiKey 只进主进程内存与 safeStorage 密文，界面只回 `hasKey` + 尾 4 位；加密组件不可用直接拒存（1006），**绝不降级明文**；请求全由主进程发出，CSP 逐字节未放宽。

## 顺手挖出两个「只有真跑才暴露」的打包隐患

| 隐患 | 现象 | 修法 |
|---|---|---|
| staging 脚本多级 pattern **全漏拷** | `glob_match` 拿 `\` 分隔的 `relpath` 比对 `/` 分隔的 pattern → `lib/markmap/**`、`node_modules/**` 一个文件都没拷（实测只落 25 个文件，应 844） | 归一化为 `/` 再比对 |
| 白名单漏**传递依赖** | `build.files` 只列 50 个包，electron-builder 算出来是 52 个；`_check_asar_requires.js` 扫出 `abort-controller`/`base64-js`/`ieee754` 在包内解析不到 | 补齐 4 个（含 `event-target-shim`），require 链完全闭合 |

> 反直觉的发现：**electron-builder 自己打的 asar 反而不干净**——它把 `call-bind-apply-helpers` 归到了 `node_modules/call-bind/node_modules/`（npm 实际提升到顶层），导致 `call-bound`/`dunder-proto` 引用解析不到。所以本项目保留「按白名单手工 stage」是有实际收益的，不是历史包袱。

## 质量证据（1104 项断言）

| 防线 | 结果 | 防线 | 结果 |
|---|---|---|---|
| smoke.test.js | 153/153 | _wcag_v23.js | 84/84 |
| theme.test.js | 164/164（最低 4.52:1） | _check_v24_features.js | 12/12 |
| sync.test.js | 181/181（2 组 E2E SKIP） | _check_v24_d1d2.js | 17/17 |
| _probe_v23.js | 133/133 | _verify_launch.js | 49/49 |
| _probe_sync.js | 53/53 | **_check_v27.js（新增）** | **106/106** |
| _check_asar270.js | 136/136 | **_check_asar_requires.js（新增）** | **ALL RESOLVED** |
| zip 全量核验 | 115/115 md5 0 差异 | _launch_check.sh（真实 GUI） | 16/16 |

一键汇总：`bash _all_checks.sh`（v2.7 旧入口 `_all_checks_270.sh` 已于 v3.96 移除）

## 待拍板 / 遗留

1. **D3 与 R6 是代判**（会话中断未收答复）：D3 取 A 方案（路径常显一行截断），R6 取 A 方案（滑入展开 + 点击仍可手动开合）。均为最保守、不丢功能的选择，**要改随时打断我**。
2. **git init**：项目仍无 git 仓库，`build-tmp/` 已堆到 900MB+（每版复制一次 stage/check/zip 脚本）。建议下期第一件事。
3. **Tauri 平移**：调研已完成（`docs/v2/19`），但**用户在 Windows 上打不出 mac 包**（两个框架卡同一条平台线），用户已据此否决平移、转入本版迭代。结论归档待用。

## 本次会话其他产出

| 文件 | 内容 |
|---|---|
| `_check_v27.js` | v2.7 专项 106 项（源级断言 + 行为模拟：脱锚定位 / 指示条口径 / 面板限高 / 类型一致链 / AI 安全视图 / 粒子预算 / 滑入状态机） |
| `_check_asar_requires.js` | asar 内 require 链闭合探针（遍历包内每个 `.js` 抽 require 说明符，逐文件解析并强制落在包内） |
| `_all_checks.sh` | 全量静态门禁一键汇总（v2.7 旧入口 `_all_checks_270.sh` 已于 v3.96 移除） |
| `交付说明-v2.7.0.md` | 交付内容 / 设计决策 / 质量证据 / 两个打包隐患复盘 |
| `dist/Glean-便携版-2.7.0.zip` + `dist/Glean-便携版-2.7.0/` | 分发包（129.0 MB / 115 文件） |
