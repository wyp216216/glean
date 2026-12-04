# 拾穗 Glean（excerpt-reader）

桌面端 Markdown 文档管理编辑器（Electron）。最初为「文本摘抄」工作区 outputs/ 的每日摘抄而做，v1.1 起改造为**通用 md 文档管理器**：多库、目录树、阅读/编辑双模式、导出。**v2.5.0 起产品名统一为「Glean · 拾穗」**（旧目录名「摘抄集」仅作为数据迁移源保留）。

## 落盘与门禁纪律（v2.10 教训沉淀，强制）

1. **同文件禁并行写**：对同一个文件一次性发多个 Edit，工具会逐个返回「成功」但实际只有部分落盘（v2.10 实测：`styles.css` 3 处全丢，且当时无任何断言覆盖 → 门禁测不出来）。**改法**：同文件一次只发一个 Edit；落盘后**逐处回读**关键行确认；规格类改动（字号/色值/间距）必须补断言，让这类静默丢失会翻红。
2. **负向断言必须带反向对照**（「有牙」自证）：每条否定断言都要能回答「篡改哪个表达式会让它 FAIL」。落地做法是把「变异 → 跑门禁 → 必须 FAIL → 还原 → md5 逐位一致 → 复跑必须绿」写成 harness 一键跑（范本：`_check_v29.js` 的 A-META、v2.10 的 `_t_teeth.js` 7 例）。
3. **断言锚点不得落在注释里**：v2.10 抓到的假绿三连——①锚点在 `/* */` 内被 `stripC` 抹掉 → `indexOf=-1` → `slice(-1)` → **恒真**；②选择器写错（`#txt-view` vs `.txt-view`）→ 扫不到也算过；③只断言「字样出现」不钉闸口正则 → 真违规被掩盖。**改法**：锚点在 raw 文本上取 + 切片长度下限 + 配一条正向存在断言。
4. **`stripJs` 的块注释坑**：renderer.js 里字符串字面量含 `/*`（如 `'agents/*.md'`）会让 `stripJs` 的块注释正则吞到文件尾——v2.10 实测吞掉 renderer 4319–4571 共 9435 字符，该区段的否定断言全是盲区。**受影响断言一律改用 raw 文本**；`stripJs` 本体待单独立项修（影响面覆盖 `_check_v27/v28/v29`）。
5. **本机执行纪律**：bash shim 会丢工作目录（`cd: null directory`）——**长命令一律显式 `cd /d/project/excerpt-reader &&` 开头**；跑批结果落文件再读（stdout 会间歇性全空）；PowerShell `>` 默认 UTF-16，写结果文件用 `-Encoding utf8`。
6. **`.ai-pane` 段内新增内容一律追加在 `visibility: hidden` 之后**：`_check_v27` / `_check_v28` / `_probe_v29_view` 用的是**定锚窗口**（`top:` 到 `visibility: hidden` 之间 ≤500 字符）。往 `.ai-pane` 里塞 CSS 变量或注释会把 `visibility: hidden` 推出窗口 → 三个脚本回归 FAIL（v2.11 R-B4a 实测踩到）。规矩：`top:` 与 `visibility: hidden` 保持紧邻，新增内容放其后。
7. **CSS 真源 + JS 回落的双段断言**：凡「CSS 变量做单一真源、JS 读取并回落」的写法，断言必须三段齐全——①CSS 真源在场 ②JS 读真源的代码在场 ③读不到时的回落分支在场。缺任一段，改动都能被静默回退而门禁不响（v2.11 R-B4a 的 top 下限即此模式）。
8. **断言数值必须独立推演，禁止从被测实现读数回填**：v2.11 R-B8 实测——停靠拖宽方向第一版写反（右停靠分隔条在左缘，向右拖应变窄），静态门禁的断言值是照着错误实现写的（同错），没拦住；真正拦住的是行为探针的独立推演（注释里先写明「右停靠条在左缘、右拖=变窄=360」）。规矩：**断言里的期望值先于实现独立算出来，行为级探针与静态断言双轨**。
9. **容器级 resize 触发链三段式**：浮层/弹层改布局接管（fixed → 挤压正文）时，`window resize` 监听不会触发——必须：①监听抽成具名函数（如 `ovResizeCharts`）②布局接管点显式补调（dock/undock/调宽松手）③行为级 spy 实例断言（注入假实例 → `resize()` 计数）。v2.11 R-B8 的 ECharts 重排即此模式。

## 使用

双击 `启动摘抄集.bat`，或命令行：

```
npm start        # 开发运行
npm run dist     # 打包 NSIS 安装包（需管理员终端，输出到 dist/）
```

导出免安装目录版（推荐，本机实测可用）：

```
node ./node_modules/electron-builder/cli.js --win --dir -c.win.signAndEditExecutable=false
"C:\Users\71941\AppData\Local\electron-builder\Cache\winCodeSign\rcedit-x64.exe" dist/win-unpacked/Glean.exe --set-icon "build\icon.ico" --set-version-string ProductName "Glean" --set-version-string FileDescription "Glean 拾穗 - Markdown 文档管理编辑器" --set-file-version "2.8.0" --set-product-version "2.8.0"
```

> **v2.8 #1 修复**：rcedit 命令补 `--set-icon`——现象：任务栏/资源管理器显示 Electron 默认图标。
> 根因：`signAndEditExecutable=false` 跳过自动 rcedit 后，手工补元信息的命令只写了
> `--set-version-string` / `--set-file-version`，没人给 exe 打图标资源。
> 同时 `build.files` 白名单补 `build/icon.ico`（asar 内没有它 → `main.js` 的 `fs.existsSync`
> 判空 → 窗口图标静默回落 Electron 默认）。
> **核验状态（2026-09-22，S4 复审修）**：已按 `scripts/build/_stage280.py` stage 并
> `asar pack` 出 `build-tmp/app-2.8.0.asar`，`node _check_v28.js build-tmp/app-2.8.0.asar`
> 的 #1 产物断言**全绿**（asar 内含 `build/icon.ico`、ICO 魔数 `00000100`、与源文件
> md5 `37358f01f463be1c33185a797821ada5` 字节级一致）。
> **仍未核验**：exe 资源图标（rcedit 段，需先 `electron-builder --dir`）与最终
> `dist/Glean-便携版-2.8.0.zip` —— 本轮**不出包**，故这两项记「修复完成、验收挂起」，
> 出包后跑 `node _check_v28.js dist/Glean-便携版-2.8.0.zip` 复核，**不得据 asar 全绿判放行**。

> `productName` 是 `Glean`，所以免签后产物是 `dist/win-unpacked/Glean.exe`；rcedit 补的元信息要与上一版同格式（`Glean 拾穗 - Markdown 文档管理编辑器`），核验方式：`node build-tmp/_exestr.js dist/win-unpacked/Glean.exe` 应能扫出该串与版本号。

为什么这么麻烦：非管理员 / 未开开发者模式的 Windows 上，electron-builder 解压 winCodeSign 时会因 `Cannot create symbolic link`（缺符号链接特权）失败并陷入重试循环，连带 rcedit 步骤一起失败。`signAndEditExecutable=false` 跳过自动 rcedit，再用缓存里已解出的 `rcedit-x64.exe` 手工补一次元信息，效果等价且退出码为 0。

## 换电脑 / 分发

**便携版（推荐）**：`dist/Glean-便携版-<版本号>/`——**免解压**，直接双击里面的 `Glean.exe`。
> 注意：`package.json` 的 `build.files` 清单里**没有 `package.json` 本身**，手工打 asar 必须显式补上（`fs.copyFileSync('package.json', stage)`）。缺了它 Electron 找不到 `main` 入口 → 静默退出，不建窗口、不写日志，现象就是「双击没反应」，且不影响构建、文件全在、只有真启动才暴露。核验脚本里 `top.includes('package.json')` 是必过断言。

**分发用压缩包**：`dist/Glean-便携版-<版本号>.zip`（当前 2.7.0，129.0 MB，115 文件）。解压后得到上述目录，内含程序 + 摘抄数据，拷到任何 Windows x64 电脑即可用。
> 产物名必须带版本号，交付时清掉旧包——曾因新旧同名 zip 并存，用户解压到旧版本而多绕一大圈排查。

- 程序会优先把「exe 同级的 outputs 文件夹」自动登记为第一个库，便携包换机后无需配置
- 其他文件夹随时用侧栏「＋库」添加，选什么都能当文档库
- 库列表、主题、字号、阅读进度都存在 userData，换机后重新添加库即可

**安装包**：`npm run dist` 生成 NSIS 安装包（需在管理员终端执行，因 winCodeSign 解压需符号链接特权）。

## 功能

### v2.7.0 新增一览

| 项 | 内容 | 入口 |
|---|---|---|
| 编辑器 AI 助手 | OpenAI 兼容自定义接入（baseURL + 模型名 + ApiKey，通吃 OpenAI/DeepSeek/Kimi/本地 Ollama）；选中文本优先、无选中整篇；SSE 流式 + 可中止；结果先出 diff 预览卡片（替换/插入/丢弃）才写盘 | 编辑模式提示栏「AI」→ 右侧面板 |
| ApiKey 安全 | 只进主进程内存 + safeStorage（Windows DPAPI）加密落盘；界面只回 `hasKey` + 尾 4 位；加密组件不可用即拒存（1006），绝不降级明文；请求全由主进程发出，CSP 未放宽 | 同上（面板右上齿轮） |
| 模板类型工具列 | 日记 / 摘抄笔记 / 会议周报三类；模板新建自动打类型标签 + 落对应归档路径；侧栏常显工具列（图标/名称/篇数/路径/＋） | 侧栏「类型」区；右键改路径 |
| 悬浮球滑入即展示 | 鼠标移到球上 12 项自动展开，移开收起（180ms 消抖）；点击=锁定不自动收，再点=收起；拖动改位保留 | 鼠标滑过右下角悬浮球 |
| 粒子动效四场景 | 切主题从点击处迸发 / 保存星屑上浮 / 删文档碎裂飘散 / 悬浮球菜单拖尾；全屏单 canvas + 池上限 200 + 清空即停 + DPR 上限 2x；reduced-motion 一票否决 | 自动 |
| 悬浮球待机氛围 | 呼吸光晕 + 三粒缓慢上浮微光，纯 CSS 零 JS 常驻帧 | 自动 |
| 四缺陷修复 | 主题面板双根因（定位脱锚 / 代理点击被立刻关掉）、快捷键窗遮挡底部、文档路径不展示、列表高亮条错位 | 自动 |
| 语法参考弹窗加大 | 从 `wide`（560px）改走大档（800px） | 编辑模式「语法参考」 |

### v2.6.0 新增一览

| 项 | 内容 | 入口 |
|---|---|---|
| 侧栏工具区折叠 | 库路径/搜索/视图切换/搜正文/分类胶囊/日期过滤整块收放，状态记忆 | 库选择行尾折叠钮 |
| 顶栏常驻折叠钮 | 面板折叠图标常驻，收回入口不再依赖「⋯」且不被挤压 | 顶栏最右折叠钮 |
| 动效场景全景 | 折叠过渡（顶栏/工具区）、焦点过渡、删除移出动画、启动首帧淡入、状态栏 fadeSwap、折叠图标翻转；新增 --ease-in 出场曲线 | 自动 |
| 三缺陷修复 | 脑图风格切换崩溃（lineWidth）、悬浮球菜单两倍球心错位、列表条目半透明蒙雾 | 自动 |
| 搜索联动 | Ctrl+F / 悬浮球搜索在工具区收起态自动先展开再聚焦 | Ctrl+F |

### v2.5.0 新增一览

| 项 | 内容 | 入口 |
|---|---|---|
| 顶栏折叠 | 次级控件收进「⋯」更多菜单，顶栏只留高频控件；可选「显示全部按钮」 | 顶栏最右「⋯」/ 右侧热区按钮 |
| 库路径折叠 | 库路径行默认收起，行尾 ▾ 临时展开，点路径可复制 | 侧栏库选择行尾箭头 |
| 悬浮球 12 项 | 环形均布 12 个快捷动作（保存/模式/侧栏/顶栏/主题/搜索/日记/随机/新建/无干扰/快捷键/回顶部） | 拖拽球单击 |
| 更名 | 全称「Glean · 拾穗」（旧「摘抄集」仅作数据迁移源） | 标题栏 / 关于 |
| 脑图导出 | 导出 PNG / SVG，自动铺当前主题底色 | 脑图右上工具条 |
| 脑图风格 | 四套风格（单色/层级/分支/看板）运行时切换 + 记忆 | 脑图右上工具条下拉 |
| 脑图对照 | 编辑态与脑图左右分栏，输入 300ms 防抖实时刷新（与预览互斥） | 状态栏 ❐ |
| 同步弹窗按平台分页 | Tab 从功能域改为平台：GitHub / Gitee / 通用；图床与绑定设置页内平铺，按平台自动重挂载 | 设置 → 同步与图床 |
| 动效扩展 | 列表交错入场、保存脉冲、悬浮球回弹、错误抖动、只读条轻摆；全部只走 opacity/transform，受「减弱动效」总闸约束 | 自动 |
| 代码块高亮 | highlight.js 11（48 语言随包）挂主进程渲染链路，一处覆盖阅读/预览/导出 HTML/PDF | 自动 |
| 弹窗尺寸加大 | 三档 400 / 600 / 800px，内边距与标题字号同步上调 | 自动 |

同时修复：深色主题脑图文字不可见、同步弹窗选中 Tab 深底深字、切 Tab 弹窗尺寸跳变、浅色按钮边框观感、激活态字重导致的布局跳动。

### 主题（18 套配色）

顶栏「◐ 主题」打开面板选择，选中即生效并持久化。面板分两组：基础配色 + 传统色谱。

**基础配色**

| 主题 | 类型 | 说明 |
|---|---|---|
| 跟随系统 | 自动 | 随 Windows 明暗在「米白 / 暖黑」之间切换 |
| 米白 | 浅色 | 默认，暖纸调 |
| 羊皮纸 | 浅色 | 更黄更旧，长文阅读 |
| 护眼绿 | 浅色 | 低刺激，久看不累 |
| 青瓷 | 浅色 | 冷调青灰 |
| 暖黑 | 深色 | 暖调深色 |
| 暮蓝 | 深色 | 低亮冷蓝，夜间护眼 |
| 墨黑 | 深色 | 纯黑高对比 |

**传统色谱**（色名取自 [zhongguose.com](http://zhongguose.com) 中国传统色）

| 主题 | 类型 | 底色 | 正文 | 强调 | 气质 |
|---|---|---|---|---|---|
| 松烟入墨 | 深色 | 玄青 `#2C363F` | 月白 `#D6ECF0` | 朱砂 `#FF8560` | 冷峻沉着，适合长文 |
| 素绢春晓 | 浅色 | 鱼肚白 `#FCEFE8` | 黛蓝 `#425066` | 靛蓝 `#146A96` | 温润清亮，日间首选 |
| 宫墙暮雪 | 深色 | 绛紫 `#3B2E36` | 象牙白 `#FFFDE8` | 赤金 `#D4A843` | 复古厚重，夜里暖 |
| 雨过天青 | 浅色 | 浅青 `#EDF4F3` | 深青 `#22403C` | 碧落 `#1F6F68` | 极简通透 |
| 敦煌飞天 | 深色 | 赭褐 `#3D2B1F` | 胡粉 `#E8DCC5` | 朱膘 `#E8865C` | 矿物颜料层，浓郁神秘 |
| 宋瓷冰裂 | 浅色 | 粉青 `#D6E4E1` | 墨灰 `#3A3A3A` | 黛色 `#4A5B6A` | 极低饱和，无干扰 |
| 桃夭灼灼 | 浅色 | 退红 `#F8E8E8` | 紫檀 `#4A3038` | 桃红 `#A83A4A` | 明媚鲜活，创意写作 |
| 星汉灿烂 | 深色 | 玄色 `#1A1E28` | 月白 `#D0D8E0` | 赤金 `#D4A843` | 星轨金属感，深夜思考 |

每套主题是完整色板（11 个变量：背景 / 面板 / 线条 / 正文 / 次要文字 / 强调色 / 选中底 / 危险色 / 引用块底 / 危险块底 / 阴影），不是反色。

**新增主题只需两步**：在 `renderer.js` 的 `THEMES` 数组加一项（`id/name/dark/bg/accent`，传统色谱再加 `traditional: true` 就会归到第二组），在 `styles.css` 加对应的 `body[data-theme='<id>']` 变量块。

**对比度约束**：所有主题的「正文/次要文字/强调色/危险色」对底色的对比度均已校验 **WCAG AA ≥ 4.5:1**，当前 15 套最低 4.50:1。新增或改色后跑 `node theme.test.js` 会自动重新校验色板完整性与对比度，不达标会列出具体项。

> **移植外部配色方案的注意事项**：本项目是 Markdown 阅读器，正文占比高，对比度要求比代码编辑器严格得多。如果把编辑器语法高亮主题移植过来，需要先把 Token 映射到 Markdown 语义（`Comment`→次要文字、`Keyword`→强调色、`Selection`→选中底、`Error`→危险色），再逐色校验对比度。实践中低饱和亮色主题和「深底淡字」方案最容易踩坑——编辑器里靠周围高对比色「托」起来的注释色，搬到连续正文里会直接糊掉。

### 字体随主题（v1.5.0）

三套开源字体（全部 SIL OFL 1.1）随包分发于 `fonts/`，许可文本在 `fonts/LICENSE/`：

| 字体族 | 字体 | 用途 |
|---|---|---|
| 界面族 | 思源黑体 CN VF | 全部界面 chrome（不开放切换） |
| 正文族 | 思源宋体 CN Regular | 阅读正文（可选） |
| 楷体族 | 霞鹜文楷 GB Screen（GB2312 常用集子集版） | 阅读正文（可选，手书感）；生僻字自动回落随包思源宋体 |
| 等宽族 | 系统栈（Cascadia Mono/Consolas） | 编辑器，0 体积预算 |

**正文与标题字体随主题自动配对**：暖纸亮色（米白/羊皮纸/护眼绿/青瓷）走宋体书卷气，现代暗色（暖黑/暮蓝/墨黑）走黑体保清晰，传统色谱（松烟入墨/素绢春晓等 8 套）走文楷墨迹；行宽与纸张卡片化同样有主题预设（传统色谱默认 640 窄行宽 + 纸张开）。

设置入口：顶栏「◐ 主题」→ 外观面板「正文字体」分区，三选一：**跟随主题 / 思源宋体 / 霞鹜文楷**。手动选定后该维度脱离主题预设（切主题不再影响），点「恢复跟随主题」回到预设联动；标题字体联动正文（选文楷时标题同文楷）。字体卡上的「字」样张即该字体本体渲染，所见即所得。

### 阅读形式（v1.5.0）

设置入口：顶栏「◐ 主题」→ 外观面板「阅读」分区 + 状态栏右侧两个图标钮（栏数 / 无干扰）。

| 形式 | 说明 |
|---|---|
| 滚动 / 翻页 | 翻页为滚动位移式：按视口 90% 步进并对齐行高，200ms 动效，状态栏显示「翻页 · 第 N / M 屏」 |
| 单栏 / 双栏 | 双栏为连续两栏内容流（栏间 1px 分隔线）；阅读区需 ≥824px，窄窗自动回单栏 |
| 纸张卡片化 | 正文从裸文本升级为纸张卡片（面板底色 + 描边 + 阴影，全部引用主题既有变量） |
| 行宽四档 | 窄 640 / 标准 720 / 宽 880 / 满幅，窄窗自动收缩永不溢出 |
| 打字机定位 | 仅编辑模式：光标行恒定锚定视口 40% 高，滚轮抢占 2s，退出编辑自动关 |
| 无干扰模式 | `Ctrl+Shift+F` / 状态栏钮 / 面板开关进入；`Esc`、再按快捷键、鼠标移到屏幕顶部浮出精简条（标题 + 未保存标记 + 保存 + 上下篇 + 退出）均可退出 |

互斥规则（自动降级必有 toast 提示 + 开关禁用态 + 悬停原因说明）：翻页 × 双栏互斥；翻页下纸张开关置灰（整页即纸张）；打字机仅编辑模式可用。

阅读模式键位：翻页模式下 `↑↓ / PgUp / PgDn / Space` 页内翻页、`←→` 上一篇下一篇、`Home/End` 首末屏；滚动模式保持现状（↑↓ 上下篇）。阅读位置跨模式记忆。

### 新建文档模板

顶栏「新建」或 `Ctrl+N` 打开模板选择器，6 套内置模板：

| 模板 | 结构 |
|---|---|
| 空白文档 | 仅标题 |
| 摘抄卡片 | 书名 / 作者 / 摘抄日期 + 原文引用 + 感想 |
| 读书笔记 | 书籍信息 + 一句话总结 + 核心观点 + 金句 + 行动清单 |
| 日记 | 日期标题 + 天气心情 + 流水 + 待办 |
| 会议记录 | 时间地点参与人表格 + 议题 + 决议 + 待办表格 |
| 技术笔记 | 背景 + 方案 + 代码块 + 踩坑 + 参考 |

模板定义在 `main.js` 顶部的 `TEMPLATES` 数组，`body` 里支持三个占位符：`{{title}}` `{{date}}` `{{time}}`，由 `file:createFromTemplate` 替换。加模板只需往数组里追加一项。上次用过的模板会记住（`settings.lastTemplate`）。

### 编辑时的语法提示

进入编辑模式后编辑器上方出现提示栏：

- **插入 ▾** —— 按「标题与段落 / 强调 / 列表 / 链接与图片 / 代码块与表格」分组列出常用语法，点击插入到光标处（选中文字时会自动包裹）
- **实时行首提示** —— 光标所在行匹配到什么语法就显示什么，如 `## 标题`、`- [ ] 待办`、`| 表格行 |`
- **语法参考** —— 完整语法表弹层，点任意一行直接插入（`Ctrl+/`）
- 提示栏可关闭（点 ×），重进编辑模式会恢复

语法数据在 `renderer.js` 的 `MD_SYNTAX`（插入表的单一数据源）与 `LINE_RULES`（行首识别规则）两个常量里。

### 库管理（多库）
- 侧栏顶部下拉切换文档库，「＋库」选任意文件夹加入，「移除」只从列表摘掉、不动磁盘文件
- 首次启动自动登记候选库：`D:\project\文本摘抄\outputs` → `C:\Users\71941\WorkBuddy\文本摘抄\outputs`
- 每个库独立记忆「上次打开的文档」与滚动位置

### 浏览
- **目录树视图**：递归展示文件夹与 md 文件，可折叠；支持**拖拽文件到文件夹**完成移动
- **列表视图**：按文章类型分组（现代散文随笔 / 古典诗词文赋 / 中外文学经典，从作者元信息自动判断），类型胶囊筛选带数量
- **搜索**：篇名/日期搜索；勾选「搜正文」可在全文检索并显示命中片段
- **随机一篇**：不知道读什么时的轻入口
- **目录监听**：库内文件变动自动刷新（约 1 秒延迟），无需重启

### 阅读
- **文档大纲**：按 H1–H3 生成，点击跳转（顶栏「大纲」按钮）
- **阅读进度记忆**：关掉重开自动回到上次的文档和滚动位置
- 上一篇/下一篇：顶栏按钮 + 键盘 ↑/↓
- **深色模式**：见上方主题一节
- 字号、行距实时调节并持久化

### 编辑
- 顶栏「编辑」切到 textarea 编辑模式，「保存」写回磁盘（Ctrl+S）
- **未保存拦截**：有改动时切换文档/库、切换模式、关闭窗口都会先弹确认
- 状态栏显示当前文件相对路径、字数统计、「● 未保存」标记

### 文件操作
- **新建**：`新建` 按钮或右键空白处 → 文档 / 文件夹（Ctrl+N 新建文档）
- **重命名 / 删除 / 移动**：右键任意节点，或在文件夹空白处右键新建
- 删除走系统回收站（`shell.trashItem`），不做不可逆删除
- 所有路径操作经过越界校验，`../` 逃逸会被拒绝

### 导出
- **导出 HTML**：单文件、内联样式，可直接发人
- **导出 PDF**：A4、保留背景色，适合存档打印

### 快捷键
| 按键 | 作用 |
|---|---|
| `Ctrl+S` | 保存 |
| `Ctrl+E` | 切换 阅读/编辑 模式 |
| `Ctrl+F` | 聚焦搜索框 |
| `Ctrl+Shift+F` | 无干扰模式开关 |
| `Ctrl+N` | 新建文档（弹模板选择器） |
| `Ctrl+Shift+N` | 新建文件夹 |
| `Ctrl+B` | 在编辑模式插入粗体标记 |
| `Ctrl+/` | 打开 Markdown 语法参考 |
| `Tab` | 编辑模式插入两个空格（不跳焦点） |
| `↑` / `↓` | 滚动模式：上一篇 / 下一篇；翻页模式：页内翻页（非编辑态） |
| `←` / `→` | 翻页模式：上一篇 / 下一篇 |
| `PgUp` / `PgDn` / `Space` | 翻页模式：页内翻页 |
| `Home` / `End` | 翻页模式：首屏 / 末屏 |
| `Esc` | 关浮层；无干扰模式下优先退出无干扰 |

## 技术

- Electron 33 + 原生 HTML/CSS/JS（无框架，够用就好）
- marked 12 渲染 markdown（gfm + breaks）
- 设置持久化：`userData/settings.json`（主题、字号、行距、库列表、当前库、上次文件、滚动位置）
- 主进程 27 个 IPC 通道，preload 经 contextBridge 暴露白名单 API，渲染层开 CSP、无 nodeIntegration
- 已禁用硬件加速并关闭 Chromium 沙箱（兼容远程桌面 / 无 GPU / 受限环境，缺这几项会白屏或闪退）
- **保存的 mtime 不变式（v3.80.0 起）**：渲染层 `saveBaseMtime` = 「内存正文来自磁盘的哪个版本」，`save()` 拿它走 `file:write` 的 `opts.expectMtime`（主进程 1ms 容差，命中回 `MTIME_CHANGED` + 当前 mtime）。
  **凡把正文来源换成磁盘、或本进程写了当前文档的地方，都必须同步刷新它**（`openFile` / `reloadCurrentFromDisk` / `onExternalChange` / 脑图退出写回 / 图床替换 / 加关系；改名搬动归 0）。漏一处 = 用户下次 Ctrl+S 收到假警报。改这一带先跑 `node _checks/_check_v3800_save_expect_mtime.js`。

## 排障

- **白屏**：确认 `main.js` 顶部仍保留 `no-sandbox` / `disable-gpu` 开关；主进程会写 `%TEMP%/excerpt-reader-diag.log`
- **单实例锁**：开发版（`npm start`）和打包版共用「摘抄集」锁，二者同时只会存活一个，后启动的自动退出；验证打包版前先结束 dev 进程
- **NSIS 安装包**：`npm run dist` 需在**管理员终端**执行（winCodeSign 解压需符号链接特权）；非管理员环境用 `--win --dir` 出免安装版
- **启动即静默退出（exit 0 无窗口）**：检查环境变量 `ELECTRON_RUN_AS_NODE`——被设为 1 时 Electron 会降级成纯 Node，应用不执行任何逻辑直接退出
- **打包目录不完整**（缺 dll、启动即退）：上一次打包被中途杀掉会留下残件，删掉 `dist/win-unpacked` 重跑
- **弹窗关不掉 / 关了却照做**（共享弹层 `#modal-mask`）：
  - 关闭路径**三条**（v3.97.0 起）—— **点「取消」按钮** / **点遮罩** / **Esc**（文档级统一收口 `modalEscDismiss()`，
    mask 可见即 closeModal(null)；主题面板、无 input 确认框、展示弹窗全覆盖）。v3.97.0 前 Esc 关不掉，
    真缺口与修法见 `docs/design-2026-12/设计方案-v3.97-共享弹层Esc出口.md`。
  - `#modal-input` 上的 Escape 就地收口并 stopPropagation（防同键冒泡到中央收口双响应）。
  - 调用方**必须接住 `openModal()` 的返回值**：取消 / 点遮罩 / Esc 都 resolve `null`，只有确认 resolve `true`。
    `await openModal(...)` 之后不判返回值 = 用户以为自己取消了、动作却照样执行（批 8d 真实事故）。
  - 正例：`const go = await showPptxExportNotice(...); if (!go) return false;`
- **模块整块没挂上**（点了没反应、`No handler registered for 'xxx:yyy'`）：
  先翻 `%TEMP%/excerpt-reader-diag.log` 找「模块挂载失败」。最常见原因是 `xxxCtx()` 里用了
  main.js 顶部**没有解构**的 electron 成员（批 8d：`clipboard` 漏解构，`office` 模块挂了三个批次）。

## 待办 / 已知语义缺口

- ~~**统一弹层语义（未做）**~~ ✅ **v3.97.0 已做**：`#modal-mask` 类共享弹窗补文档级 Esc 出口
  （`modalEscDismiss()` 统一入口，mask 可见即 closeModal(null)）；审批弹层 `approveState` 独占 Esc=deny
  前置 return 不变（安全红线）；git 面板游离监听并入中央收口消除双响应；input Esc 补 stopPropagation。
  第 65 跑评估推翻「全 App 语义变更」顾虑，方案 1 升建议默认。设计见
  `docs/design-2026-12/设计方案-v3.97-共享弹层Esc出口.md`，判据原档见 `tests/walkthrough/batch8d-dom-facts.md` 第二节。
- **真机验收结论复核（未做）**：批 5 起 `office` 模块因 `clipboard` 未解构而**从未挂载成功**，
  故 REQ-2012 / REQ-2102~2105（Office 导入导出、剪藏）在批 5/6/7 的**真机验收结论全部作废**，
  需用**打包产物**（不是 dev）重做一遍全链路：docx/xlsx/pptx 导入 → 导出 → 剪藏 → PDF 交系统打开。
  另：凡「模块挂载」类结论，必须附 diag 里那行「已挂载」的实际日志，不许只凭门禁绿。

## 后端逻辑自测

主进程业务逻辑可在纯 Node 下跑冒烟测试：用 `Module._resolveFilename` 劫持 `require('electron')` 返回 stub 对象，再直接调用注册的 IPC handler，在临时沙箱目录里验证建/读/写/改/移/删/搜/导出。注意 stub 调用 handler 时要传 `event` 占位参数（`handler({}, ...args)`），否则参数错位。

```
node smoke.test.js   # IPC / 模板 / 文件操作 / 字体槽与阅读形式 链路（158 项断言，含 v2.6 组与 v2.8 #4 待办模板）
node theme.test.js   # 主题色板完整性 + WCAG AA 对比度（164 项断言）
```

> v2.5~v2.8 追加的核验脚本：`_probe_v23.js`（渲染层 133，含 D8 行为级）、`_probe_sync.js`（同步弹窗 53）、`_wcag_v23.js`（84）、`_check_v24_features.js`（12）、`_check_v24_d1d2.js`（17）、`_verify_launch.js`（49）、`_check_v27.js`（v2.7 迭代专项 108）、`_check_v28.js`（v2.8 专项：图标 / 预览恢复 / 折叠作用域 / FAB hover / 波纹 / 卡片化 / 待办写闸）、`_check_asar270.js`（打包产物结构 + require 链路 136）、`_check_asar_requires.js`（asar 内 require 链闭合，无数字断言）、`bash _launch_check.sh`（真实启动 16）、`bash _all_checks_270.sh`（v2.7 旧入口，已于 v3.96 移除；现行入口 `_all_checks.sh`）。

> **v2.8 #4 待办独立视图**：数据口径取「跨全库扫 checkbox 行」（主进程 `todo:scan`，按 `libraryId` + `mtime` 缓存，上限 2000 条），**不是**只读「待办事项」类型文档——会议记录 / 日记里的 `- [ ]` 小节也是真待办。条目勾选走 `todo:toggle`，**三道写闸缺一不可**：① 行内容重验（目标行剥掉 checkbox 前缀后与条目 `text` 全等；不等则在 ±5 行窗口内按 text 精确匹配，**唯一命中**才写并回传补偿后的真实行号，零 / 多命中一律 `LINE_MOVED` 拒写，绝不做子串 / 模糊匹配）② mtime 比对（变了仍走 ① 重验，文本对上即允许写，出参带 `mtimeChanged` 留痕）③ dirty 协调（`rel === currentRel` 且编辑器有未保存改动时，渲染层先 `askConfirm` + `save()` 再回写——不静默写、也不直接拒）。聚合视图**只写状态位**（只换 `[ ]` / `[x]` 一处字节），不改文字不删行；内容改动一律 `openTodoSource` 回源文档打开并按行号占全文比例滚动。`_check_v28.js` 的 C5 段做渲染层行为级断言（分组 / 筛选 / 折叠 / roving 键盘 / 闸三弹层），D 段用临时库跑 `todo:scan` / `todo:toggle` **真读写**逐闸断言。

> **打包链（v2.7 实测口径）**：`scripts/build/_stage270.py`（按 `build.files` 白名单 stage，自动剔除 `*.md`/`*.d.ts`/`*.map`/test 目录）→ `asar.createPackage` → `node _check_asar270.js` + `node _check_asar_requires.js` → electron-builder `--dir` → rcedit 补元信息（**v2.8 起必须带 `--set-icon`**）→ `scripts/build/_pkg270.py` 装配便携版（换 asar / 补 outputs 与说明）→ `scripts/build/_zip270.py` → `scripts/build/_extract_zip_asar270.py` 四方 md5 对表 → `bash _launch_check.sh` → `node _check_v28.js`（v2.8 新增：zip 内 asar 的图标核验等专项）。
> 打包脚本已从 `build-tmp/` 迁到 `scripts/build/` 入库（`build-tmp/` 整体进 `.gitignore`）；下个版本复制上一版脚本改版本号即可，历史版本在 git 里。
> 两个必须记住的坑：① `glob_match` 里 `relpath` 的 `\` 与 pattern 的 `/` 必须先归一化，否则 `lib/markmap/**`、`node_modules/**` 这类多级 pattern **静默全漏拷**；② 白名单要包含**传递依赖**（`abort-controller`/`event-target-shim`/`base64-js`/`ieee754`），否则 asar 结构核验全绿但真跑到那条分支才炸。

`smoke.test.js` 里几个易踩的返回结构（照着写断言就行）：
- `file:read` 返回正文的字段是 **`raw`**（不是 `content`）
- `tree:list` 返回 `{library, tree, flat}`，**没有 `ok` 字段**；`flat` 节点字段是 `name/title/rel/kind`
- `excerpts:search` 返回**裸数组**，元素字段是 `file/title/date/snippet`
- `library:add` 会弹原生目录选择框，返回 `{ok, activeId}`；测试里需先给 stub 的 `dialog.showOpenDialog` 注入目录
- `export:html` / `export:pdf` 会弹原生保存框，测试里需给 `dialog.showSaveDialog` 注入路径

## v3.97.1（2026-12-02 周三开发轮）：需求池 #14 主窗口置顶闭环
- 真缺口：全库 `setAlwaysOnTop` 只在桌面球窗独立窗体（screen-saver 级）；主窗口无置顶入口。落地＝球窗模块 `register(ipcMain)` 内挂 `win:set-always-on-top`（**不进 main.js 顶层，handle 计数保持 38**）+ preload `winSetAlwaysOnTop` + 悬浮球动作环加一格「窗口置顶」（8→9，`step` 仍走 minStep 兜底，几何常量不动）+ `toggleAlwaysOnTop()` 以主进程实测态回写（窗口级，不进 settings，重启恢复默认不置顶）。Tauri/无桥平台明确 toast 降级，不假成功。
- 新增 `pin` 图标（icons.js 唯一真源，currentColor 零新色值，`_check_v2191_icons.js` 总数 34→35）；置顶态样式 `.bubble-item[data-cmd="always-on-top"].is-on` 走 accent，含 hover 同权重守卫。图标态**就地切 class**，不重建动作环（避开「点球菜单闪没」D4 坑）。
- 验证：专项 `_check_v3971_always_on_top.js` 31/0（6 牙）；全量 `bash _all_checks.sh` **263/0**；smoke 243/0、theme 201/0、sync 181/0；真机探针 `_probe_v3971_aot.py` 10/0 + paper/dark 双截图。APK release `Glean-Android-3.97.1-arm64.apk`（36M，versionName 3.97.1 / versionCode 3097001，CN=Glean）专项 35/0；旧 3.97.0 包移除。
- **重基线两条硬教训**：① 批量改门禁脚本禁用 Python 文本模式写（Windows 翻 CRLF，`_check_eol.js` B3 红），必须二进制读写且以 git HEAD 行尾为准；② `ipcRenderer.invoke(`（187→188）与 `ipcRenderer.invoke`（188→189）两种口径分开滚，断言消息里的历史数字不能当期望值。
- **版本钉边界**：指向源码历史注释的变异锚（如 `_check_v3970_modal_esc.js` 的 `v3.97.0 #31`）不随版本滚，只滚 F2 双源版本断言；否则牙死。
- 设计方案：`docs/design-2026-12/设计方案-v3.97.1-主窗口置顶.md`。提交：`c8131fb` feat / `c5fb029` test / `c19fb9a` chore / 本条 docs。

## v3.97.2（2026-12-02 周三开发轮）：需求池 #16 AI 用量尾缀起步（方案 1）
- 真缺口：`ai/index.js` SSE 帧循环只取 `choices[0]`，provider 顶层 `usage` 逐字丢弃（源头未接）+ 渲染层无展示。落地＝`streamOnce` 采集顶层 usage（只认对象形态）→ `accUsage` 多轮数值累加（isFinite 守卫，没给的字段不算 0）→ agent loop 三 return 点与 `ai:chat` 单轮路径**条件展开**透传 → 主聊天成功路径气泡尾缀 `.ai-usage`（`toLocaleString() + ' tokens'`）。口径：provider 无 usage 不显示不写 0、精确值不加 ≈、其余 aiChat 消费方不扩散（方案 1 只做主聊天）。
- **契约兼容关键**：返回体加字段用 `...(usage ? { usage } : {})` 展开——无 usage 时键集与旧版逐字节一致，`_check_v213_loop`/`_check_v219_a` 的 `{ok,text}` 键集断言原样回绿；首轮 `usage: usage || undefined` 显式键被键集断言逮住（`Object.keys` 含显式 undefined 键）。
- 样式 `.ai-usage`：10px / `--text-dim` / 右对齐 / `nowrap`（压 `.ai-msg` 的 `pre-wrap` 继承），零新色值。
- 验证：专项 `_check_v3972_ai_usage.js` 30/0（8 牙 + accUsage 行为真跑 3 例）；全量 `bash _all_checks.sh` **264/0**（10 门禁版本钉 3.97.1→3.97.2 二进制滚动）；smoke 243/0、theme 201/0、sync 181/0；真机探针 `_probe_v3972_ai_usage.py` 10/0 + 双主题截图（尾缀清晰无遮挡）。APK 与专项门禁结果见下。
- APK：release `tauri-poc/Glean-Android-3.97.2-arm64.apk`（36,714,765 B，versionName 3.97.2 / versionCode 3097002，CN=Glean, OU=RuoYun，apksigner 签名校验过，cargo 48s + gradle 1m39s）；release 专项 `_check_v3134_android_release.js` **35/0 ALL GREEN**；旧 3.97.1 包移除。
- **门禁牙写法两条**：① 抽函数切片按花括号配平截取（首个 `}` 在 for 循环体内，`indexOf('}')` 必截断）；② CSS 变异牙要替换**整条目标规则**（`replace('var(--text-dim)',…)` 命中文件首个同形串在别处，牙死）。

## v3.97.3（2026-12-02 周三开发轮）：需求池 #16 方案 2 本会话累计用量状态行
- 真缺口：方案 1 只在单条气泡尾缀显示**本轮**用量，看不到「这条会话一共用掉多少」，长会话无体量提示。落地＝AI 面板底部 `#ai-usage-line`（`.ai-foot` 内、`#ai-scope` 之后、`#ai-direct-write` 之前，v217 D 段次序不破）：每轮成功 `aiUsageAccrue(res.usage)` 累加 `usage.total_tokens`，`renderAiUsageLine()` 为显隐/文案/提示色唯一真源。
- 口径：累计 = 各轮 prompt+completion 直接相加（**含每轮重发的上下文**，tooltip 写明「仅供粗略参考」）；阈值 `AI_USAGE_WARN_TOKENS = 48000` = 2 × `ai/compact.js` `DEFAULT_BUDGET_CHARS`（24000，本项目 token 口径=字符近似）；`>=` 含等号转 `is-warn`（主题 `--warning`），并给「可开新会话」tooltip。0 / 无 usage 整行 `hidden`、清文本、**不写 0**。
- 复位两处：`aiHistoryClear()`（新会话）与载入历史会话（`aiHistory = msgs` 后）——历史会话过往用量未入账，从载入后重新起算，不伪造历史数字。
- 样式：`.ai-usage-line { 10px; var(--text-dim); margin:-2px 0 6px }` + `.ai-usage-line.is-warn { var(--warning) }`，零新色值；`-2px` 压回 `#ai-scope` 的 6px 底距。
- 验证：专项 `_check_v3973_ai_usage_line.js` **40/0**（12 牙 + 行为真跑 9：`new Function` 原样抽三个函数 + stub classList 元素）；全量 `bash _all_checks.sh` **265/0 ALL GREEN**；smoke 243/0、theme 201/0、sync 181/0；真机探针 `_probe_v3973_usage_line.py` **16/0**（含 860px 窄窗单行 + paper/dark `--warning` 取值不同证随主题）+ 双截图肉眼复核。
- APK：release `tauri-poc/Glean-Android-3.97.3-arm64.apk`（36,718,877 B，versionName 3.97.3 / versionCode 3097003 aapt 实核，CN=Glean, OU=RuoYun，apksigner 校验过，cargo+gradle 1m35s）；release 专项 `_check_v3134_android_release.js` **35/0 ALL GREEN**；旧 3.97.2 包移除。
- **本轮四条教训**（已写进设计方案 §7）：① 版本钉滚动要两轮扫——裸值替换会把正则里 `3\.97\.2` 改成未转义的 `3.97.3`（断言变宽但全绿），必须用 `String.raw` 精确串补回（本轮补 10 门禁）；② 计数类断言一律锚精确选择器（`.ai-usage` 子串计数被新 `.ai-usage-line` 撞红）；③ 别整行硬锚函数体（`aiHistoryClear` 加复位就红），改断言「函数体含关键动作」；④ **探针几何断言必须先证容器有真实尺寸**——默认启动态是 AI rail，`.ai-foot` 0×0，`top >= bottom-1` 在 0 上恒真，首版就这么假绿过。

## v3.98.0（2026-12-02 周三开发轮）：需求池 #37 按色回看统计·第一轮「落盘增量」
- 基线说明：本轮基线 `b25fea7` 含外部贡献 PR #1「预览/编辑态复制 Markdown」（`226dc98`，未单独 bump 版本），由本轮统一 bump 3.98.0。
- 真缺口（v3.61 遗留）：`review.json` 条目是 `[上次回看日, 次数]` 二元数组，**颜色不在账上**——按色筛选能筛，但看不出「红·疑问平均几天被翻到」。落地＝条目可选第三位 `[日, 次数, 色]`（`mkNormColor` 同表：none/r/g/b/o/p），`v` 仍为 1，**只增位不改义**。
- 写入语义三条：本次带色 → 写/改第三位；本次没带色 → **保留旧色**（不拿空值抹历史）；新条没带色 → 仍是两位（旧格式逐字节兼容）。旧两位账**只读不重写**（不做批量迁移，下次回看那条才补位）。
- 改动面：`mkReviewEntry` 第三位规范化；`mkReviewSeen` 收第 4 参 color（老调用方三参不破）；`mkReviewMerge` 撞键合并带色（先到者优先）并首次进导出面；`marks:reviewSet` 认 `{rel,quote,color}` 与 `[rel,quote,color]`；`mrMarkSeen` pending 上报当前色；三处文案改「记日期、次数与颜色」。权重/排序/筛选一行不动——色只落盘不参与算法。
- 验证：专项 `_check_v3980_review_color.js` **42/0**（6 牙 + 纯函数真跑 13 + IPC 临时库真跑 9）；全量 `bash _all_checks.sh` **266/0 ALL GREEN**；smoke 243/0、theme 201/0、sync 181/0（2 组 E2E SKIP）；真机探针 `_probe_v3980_review_color.py` **13/0**（stub 回包三条色真开漫游面板：文案新口径、翻三页 pending 分别带 `g / '' / r`、卡片有真实尺寸、不横向溢出）+ paper/dark 双截图。
- APK：release `tauri-poc/Glean-Android-3.98.0-arm64.apk`（36,718,873 B，versionName 3.98.0 / versionCode 3098000 aapt 实核，CN=Glean）cargo+gradle 1m39s；release 专项 **35/0 ALL GREEN**；旧 3.97.3 包移除。
- **本轮四条教训**（见设计方案 §7）：① 门禁期望值要回到调用序列去数（C9 首跑按 3 次写、实际 4 次上报）；② 纯函数没进导出面就测不到（`mkReviewMerge` 本轮补导出）；③ 探针别假设首条是哪条（漫游是加权随机序，改成翻页收集 pending 看集合）；④ 欢迎层 `#ob-overlay` 可能晚于首屏插入，截图前要再 remove 一次。
- 设计方案：`docs/design-2026-12/设计方案-v3.98-回看账颜色位.md`。提交：`e68e159` feat / `cc15d76` test / `96d0b11` chore / 本条 docs。

## v3.99.0（2026-12-04 周五开发轮）：需求池 #19 相关度检索截断如实告知
- 真缺口：`search/index.js` `ranked()` 收尾 `out.slice(0, limit)` 直接返数组、无总数（信封纪律「不换通道、不换信封」），渲染层 120 条上限悄悄截断无感知；Tauri 侧 `search_ranked.rs` 同源 `DEFAULT_LIMIT=120`。
- 落地＝渲染层纯入口 `rankedLabelText(n, terms)`（标签行文案唯一真源）+ `RANKED_LIMIT_HINT=120`（与 Electron/Tauri 两端 DEFAULT_LIMIT 三处对表，任一端改上限三处同步，门禁有对表牙）+ `renderRankedHits` 接线；`n>=120` 追加「可能还有更多（已达 120 条上限，缩小关键词更准）」（数字引常量）。方案 1 渲染层启发式：恰好 120 篇误报一句属可接受误差（登记默认值），不换信封不加 total。
- 红线三条：`excerpts:search` 通道与信封零改动（handler 分支行原样）；提示只在相关度模式，字面/正则「正文命中/文档名命中 N 篇」与气泡「文档 N 篇」一字不动；零新色值/零依赖/零主进程改动。
- 验证：专项 `_check_v3990_ranked_limit_hint.js` 25/0（6 牙：阈值翻转/三元被砍/接线/双端对表/信封行 + F 段版本双源）；全量 `bash _all_checks.sh` **268/0 ALL GREEN**（13 门禁版本钉 3.98.0→3.99.0 Python 二进制滚动、残留 0；五门禁 v3.98.0 历史注释不滚）；smoke 243/0、theme 201/0、sync 181/0（2 组 SKIP）；真机探针 `_probe_v3990_ranked_hint.py` **10/0**（真实 `#search-pane-results` 直调生产 `renderRankedHits`：n=80 逐字不变 / n=120 整句 / n=121 单词不拼词项段 / 标签实高 / 容器不溢出 / 120 条真渲染）+ paper/dark 双截图肉眼复核。
- **流程坑复刻**：改主工程 renderer.js 后忘跑 `copy-frontend.js`，镜像 md5 门禁一波 11 红——修复动作先于新门禁写完，老规矩「改主工程必同步副本」再次自证。
- APK：release `Glean-Android-3.99.0-arm64.apk`（见台账 v3.99.0 节）；release 专项 35/0。
- 设计方案：`docs/design-2026-12/设计方案-v3.99-相关度截断提示.md`。

## v3.99.1（2026-12-04 周五开发轮）：需求池 #18 检索归一化第一小步（全角折半 + 音标折叠接 Ctrl+K）
- 取件理由：#18 登记方案 1（四入口 + Rust 双端）改动量中，按「一轮最小单元」拆两步；第一步只做纯函数 + Ctrl+K 单入口，可独立验收。其余候选 #37 第二轮（等攒数据）、#8（双击执行红线 + 字数 KPI 卡点）、#27（P2 改动大）均不满足最小完整交付。
- 落地＝`V351_CMDK_CONTENT` 块内新增 `MATCH_FOLD_MAP`（10 特殊字母查表，照 Obsidian 口径）+ `normForMatch(s)` 纯函数：NFKC 折全角 → NFD 去组合音标 → NFC 回拼 → toLowerCase → 查表；`cmdFuzzyScore` 的 Q/S 由 `String(x).toLowerCase()` 改走该纯函数，打分算法一字不动。红线：只作用于匹配键（回显 label/alias 走原文）、正则入口不动、双端 `search/index.js` 与 `search_ranked.rs` 零改动、零新色值零依赖零主进程。
- 验证：专项 `_check_v3991_norm_match.js` **34/0**（A 静态 6 + B 纯函数真跑 11 + C 接线行为 5 + D 红线 5 + E 4 牙变异 + F 版本双源 3）；全量 `bash _all_checks.sh` **269/0 ALL GREEN**（14 门禁版本钉 3.99.0→3.99.1 滚动）；smoke 243/0、theme 201/0、sync 181/0（2 组 SKIP）；真机探针 `_probe_v3991_norm_match.py` **15/0**（真实浏览器 String.normalize + Ctrl+K 面板真展开 + paper/dark 双截图，欢迎层叠字属美观不影响断言）。
- APK：release `Glean-Android-3.99.1-arm64.apk`（36,718,861 B，versionName 3.99.1 / versionCode 3099001 aapt 实核，CN=Glean 签名校验过，cargo + gradle 1m48s），release 专项 **35/0**；旧 3.99.0 包移除。
- **本轮三条教训**：① 版本钉滚动「先滚转义点 → 保护 v 前缀历史锚 → 滚裸值」Python 二进制脚本，14 文件一次到位、残留仅 v3.99.0 注释锚；② 改主工程 renderer.js 后必跑 `copy-frontend.js`（镜像 md5 对表一致）；③ 欢迎层 `#ob-overlay` 由定时器反复插回，截图前 remove 仍叠字——功能断言不受影响。
- 设计方案：`docs/design-2026-12/设计方案-v3.99.1-检索归一化全角音标.md`。

## v3.99.2（2026-12-04 周五开发轮）：需求池 #18 第二小步——相关度检索双端同表
- 续接 v3.99.1：同一归一化表接到相关度检索 JS 侧（`search/index.js`）与 Rust 侧（`search_ranked.rs`）。JS：新增 `MATCH_FOLD_MAP` + `normForMatch` Node 侧副本（与 renderer.js 真源同表，门禁抽双源 9 向量真跑对表钉一致），`tokenize` 词项、`readDoc` 匹配键（缓存 `lower`→`norm`）、标题/路径匹配键、近义扩展命中长度全部归一化。Rust：新依赖 `unicode-normalization = "0.1"`（rust-lang 官方纯 Rust 零 C 依赖），`norm_for_match` 用 `nfkd()`（≡ JS NFKC→NFD 规范等价）+ 去 U+0300..036F + `nfc()` + 小写 + 10 键 match，附 `#[cfg(test)]` 行为测试 2 条。
- 红线全保：匹配键归一化、snippet/行号/回显走原文（raw/norm 长度等切原文、不等退归一化串）；正则入口与 CLI/MCP `glean-tools.js` 留第三小步；信封字段全集零改动（门禁逐字段断言）。
- **本轮抓到的双端分叉**：Rust 片段切片长度比较按字节会让全角文档永远退回归一化串（字节差 3 倍）而 JS 切原文——改 `chars().count()`（= JS UTF-16 码元口径，BMP 内一致），门禁负向断言 + 牙双钉。
- 验证：专项 `_check_v3992_search_norm.js` **51/0**（6 牙含 3 真跑牙 + 临时库端到端 8 + 双源对表 + Rust 静态 16）；全量 `bash _all_checks.sh` **270/0 ALL GREEN**（15 门禁版本钉 3.99.1→3.99.2 二进制滚动，v3991 D3/D4「双端未接」重基线为「已接、v3992 钉」）；`cargo test --lib v3992` 2/0、既有 rank 11/0；smoke 243/0、theme 201/0、sync 181/0。渲染层零改动，不出新探针（Ctrl+K 面 v3.99.1 已覆盖）。
- APK：release `Glean-Android-3.99.2-arm64.apk`（36,842,707 B，versionName 3.99.2 / versionCode 3099002 aapt 实核，CN=Glean 签名校验过，cargo + gradle 2m45s）；release 专项 `_checks/_check_v3134_android_release.js` **35/0**；旧 3.99.1 包移除。注意：Cargo.lock 归 .gitignore（Tauri 线 lock 不进 git 的既有口径），unicode-normalization 只随 Cargo.toml 入库。
- 设计方案：`docs/design-2026-12/设计方案-v3.99.2-相关度检索双端归一化.md`。

## v3.99.3（2026-12-04 周五开发轮）：需求池 #18 第三小步——CLI/MCP 检索归一化
- 续接前两轮，`tools/glean-tools.js` 的 `searchDocs` 查询词/文件名/正文匹配键统一复用 `search/index.js::normForMatch`；不复制折叠表、不扩工具面、不改参数与 JSON 信封，纯文件名命中仍无行号。
- 长度变化样本（全角、`ß→ss`、`ﬃ→ffi`）不能拿 norm 下标直切 raw：新增 `normRawOffsets` 逐码点建原文边界表；整串对表失败退回归栏原文，不回显归一化串。snippet/lineText/rel 均保原文。
- 验证：新门禁 `_check_v3993_cli_search_norm.js` **27/0（3 真跑牙）**；既有 CLI 36/0、相关度双端 51/0、Ctrl+K 34/0、截断提示 25/0；全量 `bash _all_checks.sh` **271/0 ALL GREEN**；`node --check tools/glean-tools.js` 通过。
- APK：本轮仅 Node 工具层，不涉及前端 UI/渲染层/Android 工程，按规则不出包、不跑 release 专项。
- 遗留：#18 只剩名称搜索 `compileQuery`，正则模式不得直接归一化，留待入口分流评估。
- 设计方案：`docs/design-2026-12/设计方案-v3.99.3-CLI检索归一化.md`。实现与门禁提交：`57b37cd`。

## v3.99.4（2026-12-04 周五开发轮）：需求池 #18 第四小步——名称搜索字面模式归一化（#18 全闭环）
- 续接前三小步（Ctrl+K / 相关度双端 / CLI/MCP），接 GUI 搜索面板「文档名/路径查询」最后一个入口。`renderer.js` 新增纯入口 `nameSearchFilter(q, kw, useRe, files)`：字面模式双侧 `normForMatch` 后 `includes`（与 CLI `searchDocs` 同表同口径；normForMatch 已含 toLowerCase，字面子串语义 ≡ 原 `'i'` 正则），**空归一化查询守卫**（纯组合音标 U+0301 去记号后为空串，不守卫会全命中——对齐 CLI `if (!k) return []`）。
- **正则模式裁决不接**：归一化会改写正则源文本（字符类/量词意图被破坏），红线②，不可分流补救——登记表中「compileQuery 正则语义需先评估」至此关闭，#18 全闭环。
- 高亮诚实边界：`appendHl` 仍走原文正则——归一化命中但原文不命中时无 mark 色块、列表照常显示；标题原文含全角串时照常高亮。标题/rel 回显原文，结果形状逐字段原样，IPC 与信封零改动。
- 验证：专项 `_check_v3994_name_norm.js` **32/0**（4 牙：空守卫/归一化接线/正则分支/查表真源）；全量 **272/0 ALL GREEN**；smoke/theme/sync/EOL 全绿；真机探针 `_probe_v3994_name_norm.py` **20/0** + paper/dark 双截图（探针直调生产 nameSearchFilter + renderSearchHits）。
- APK：release `Glean-Android-3.99.4-arm64.apk`（36,846,800 B，versionName 3.99.4 / versionCode 3099004 aapt 实核，CN=Glean 签名校验过，cargo + gradle 2m27s）；release 专项 **35/0 ALL GREEN**；旧 3.99.2 实包移除。
- **本轮三条教训**：① 门禁 fixture 要防「rel 原文恰好含归一化结果」兜底——首版两颗牙死（alpha-report.md 含 'alpha'、strasse-plan.md 含 'strasse'，变异后 rel 侧原文 includes 仍命中），改全角标题 fixture（'Ｒｅｐｏｒｔ 卡' + rel 'rep-card.md' + rel 'straße-plan.md'）后咬死；② 探针高亮断言先推演正则语义——标题原文含全角串时原文正则本来就命中，「无 mark」只在标题半角 + rel 归一化命中组合出现，首版断言方向反了；③ **版本滚动后必须重跑 copy-frontend.js**——bridge.js 版本占位是滚动前注入的 3.99.3，首轮全量 10 红全是「bridge.js 版本 3.99.4」断言（G3/C3），重跑镜像同步即回绿。
- 设计方案：`docs/design-2026-12/设计方案-v3.99.4-名称搜索归一化.md`。提交：`068fe8a` feat / `9880cdc` test / `a9e3f5d` chore / 本条 docs。
