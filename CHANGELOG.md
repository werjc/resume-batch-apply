## v4.7.6 (2026-11-07 18:55)

修复真实网申页测试中发现的 2 个 bug：

1. **「至今」复选框识别**（`phoenix.js`）
   - 该复选框在「结束时间」`.form-item` **之外**（同一行的右侧），`item.querySelector` 永远找不到。
   - 新增 `rowOf()` / `ongoingBoxOf()` / `isOngoing()`；`readValue` 的 month 分支改为返回「YYYY-MM」或「至今」或空。
   - `writeMonth(item, '至今')` → 返回 `needTrusted:true, action:'ongoing'`，由可信点击勾选；`writeMonth(item,'')` → 取消勾选；已勾「至今」时填具体月份 → 先请求取消。
   - `jobRect` 支持 `action:'ongoing'`；`fill-engine.flushTrusted` 增加 ongoing 分支（点击后回读确认）。

2. **区块/记录锚点定位**（不用「第 N 个开始时间」）
   - 本页 5 个区块（教育/实习/在校实践/项目/获奖）都有「开始时间」，全局序号一漂就把日期写到别的区块 —— 2026-11-07 实际把项目开始时间写成了 2024-03。
   - 新增 `RECORD_ANCHOR`（学校名称/单位名称/实践名称/项目名称/获奖项/技能名称）、`partItems()`、`recIndexOf()`、`ordInRecord()`。
   - `jobOf()` 现在带 `{pi, rec, label, ord}`；`resolveJob()` 先按 `pi+rec` 圈定记录，再按 `label+ord` 定位。

> 公开版说明：本仓库仅包含通用实现；账号、档案、附件、API Key 均由使用者在本机配置，默认不含任何真实个人信息。

回归（`tests/mock-phoenix-month.html`，已补「至今」复选框）：
- `writeMonth('至今')` → needTrusted + action=ongoing ✅
- 勾选后 `readValue` = 「至今」✅
- 已勾「至今」再填 `2025-09` → 返回 needTrusted（提示先取消）✅
- 取消勾选后 `readValue` = 空 ✅

# 版本更新日志

## v4.7.4 (2026-11-07)

- fix(engine): **致命** —— 导出对象里引用了从未定义的 `attachAll`，整份 fill-engine.js 在最后一行抛 ReferenceError，导致 `window.RBA_FILL` 永远不存在（面板报“未找到填表引擎”）
- feat(engine): 补上 `attachAll(files)` 实现 —— 按 `.form-item` 标签正则（证件照/简历/成绩单/外语证书）匹配 `input[type=file]`，用 DataTransfer 写入并等待上传

## v4.7.3 (2026-11-07)

- fix(phoenix): 写值后呼叫 wakeControl（focus→input→change→blur）——此前值写进去了但北森校验仍判空，必须人工点一下才算数
- fix(engine): 捕获未捕获异常到 `window.RBA_FILL_ERR`，并把 `RBA_FILL_VERSION` 暴露出来，避免“静默不生效”
- fix(ui): 引擎缺失时显示诊断（RBA/PHX/ERR）并 3 秒自动重试，不再只说“未找到填表引擎”

## v4.7.2 (2026-11-07)

- fix(phoenix): 地区级联「能填几级填几级」——树比档案路径浅时（如现居住地只到市级）停在已选层级并 partial 返回，不再报「树节点未找到」
- fix(phoenix): 当前节点无 chevron 但路径还有下一级时，按叶子选中后停止
- fix(region): 地区浮层/确定按钮必须可信点击；下钻点 chevron、末级点单选圈、回读只认末级
- fix(ui): 可信批次期间自动隐藏自己注入的面板（`setOwnUiHidden`），此前它正好盖住浮层「确定」导致点击落空
- feat(ui): 新增 `content/form/fill-ui.js` —— 独立的「一键填写 v2」按钮 + 绿/黄/红核对清单（走 `RBA_FILL.runAll`，不点提交）

## v4.7.1 — 2026-11-07

### 修复
- **北森「开始时间/结束时间」是年月下拉不是日历**：新增 `month` 控件类型、
  `PHX.writeMonth()` / `PHX.commitMonth()` / `PHX.commitMonthPanel()`；
  `case 'date'` 按控件实际形态分派（`isMonthBox`）
- **可信任务坐标复用导致写错字段**：可信任务改为携带 `{pi,label,ord,action,value}`，
  `flushTrusted()` 逐个 job 现测坐标（`PHX.jobRect()`）后立即执行；
  打开浮层失败时调用 `PHX.closePopups()` 复位

### 测试
- 新增 `tests/mock-phoenix-month.html`（仿 phoenix 月份下拉）+ CDP 注入回归：
  写入 `2023-09` 并回读一致，其它字段未被污染

## v4.7.0 (2026-11-06)

### 新增 — 北森系网申表单填充器（`content/form/`）

原 v4.x 只有「列表页批量点投递」适配器，遇到北森（`zhiye.com`）、大易 hotjob 这类「详情页 → 投递弹窗 → 多步骤表单」的校招门户完全无能为力。本版新增一条独立的表单填充线：

- `content/form/form-core.js`（挂 `window.RBA`）：事件派发（完整鼠标序列）、受控输入（`_valueTracker` + `__reactFiber.onChange` + `__vueParentComponent.onUpdate:modelValue`）、ant/Element 下拉与树形选择（三级籍贯）、只读日期框（键入失败回落日历）、**文件注入**（base64 → `File` → `DataTransfer`）、档案与附件本地存储。
- `content/form/beisen-fill.js`：结构化默认档案 `DEFAULT_PROFILE`、字段计划 `FIELD_PLAN`（约 40 条正则 → 取值）、`vxe-table` 教育/实习/项目三表自动加行与填列、附件三槽自动匹配、右下角「一键填写」按钮与档案面板。
- `manifest.json`：`host_permissions` 增加 `https://*.zhiye.com/*`、`https://*.hotjob.cn/*`；`content_scripts` 增加对应条目（取代旧的 `content/adapters/zhiye.js` 单文件方案）。
- 存储键：`rbaProfile`（档案 JSON）、`rbaResumeFiles`（简历/成绩单/证书 base64，只导入一次，跨公司复用）。

**不做的事**：登录、注册、短信验证码、勾选协议、提交 —— 这些始终留给用户。

**实测**：内置 mock 页面（仿北森 phoenix 表单 + ant 下拉/树/日期 + vxe-table 三表 + 三个 file input）**39/39 字段全部写入正确**，耗时约 16 秒。

## v4.6.0 (2026-09-09)

### 修复 — 用户反馈的两个关键问题

**API Key 无法保存 / 无法调用** — `saveSettingsData()` 构造对象时提前引用了尚未声明的 `greetings` 变量（JavaScript 暂时性死区 TDZ），导致保存函数每次执行即抛 `ReferenceError`，`chrome.storage.local.set` 从未执行：
- API Key、供应商、模型等所有设置都无法持久化，每次重进设置页都显示为空
- AI 分析 / 简历匹配 / 图片 OCR 因读不到 key 而无法调用
- 修复：将 `greetings` 计算移到对象构造之前

**简历识别文字过少** — 原手写迷你 PDF 解析器只支持英文/拉丁字母编码，无法解码中文简历（Word/WPS 导出的 PDF 使用 CID + ToUnicode 映射表编码）：
- 引入 Mozilla pdf.js v3.11.174（`vendor/pdf.min.js` + `vendor/pdf.worker.min.js`）
- 重写 `extractPdfText` 使用 pdf.js 的 `getTextContent`，正确识别中文及各种字体编码
- pdf.js 走主线程假 worker 解析，规避 MV3 内容脚本的 worker 限制
- 扫描件（图片型 PDF）仍提示导出为图片走 OCR

## v4.4.0 (2026-07-29)

### 设置页功能全面接通
- **存储重构**：删除旧 rba-modal 中转层，AI 配置统一走 `chrome.storage.local`，设置页 ↔ storage ↔ AI 分析一条链路
- **事件委托**：所有按钮改用 `data-action` + 统一 click 监听，不再逐个 `addEventListener`
- **输入框**：供应商/模型改为 input 文本框（同 API Key），自动补全 + 持久化
- **四个开关接通**：AI 分析/断点续投/瀑布流/定时投递，toggle 状态真正控制对应功能
- **返回按钮**：事件委托 + closeSettings 恢复侧边栏可见性

### 筛选 chip 功能实现
- 6 维度 chip：日期/类型/风险/学历/公司/匹配，初始值均为「不限」
- 点击轮播可选值，选中高亮，applyFilters 重写接入 chip 系统
- 匹配 chip：需 API Key + 简历，缺条件 toast 提示 + 跳设置页
- 风险筛选只看 AI 确认结果，未分析岗位显示橙标「未分析」

### 修复
- 设置页输入框（供应商/模型/API Key）关闭再打开后持久化
- 简历文件名显示「已上传 · xxx.pdf」
- 旧 aiConfig provider 名称映射（deepseek→DeepSeek）
- #rba-panel 显式宽度防止面板坍缩

## v4.3.0 (2026-07-29)

### 设置页全面重做 — overlay 方案 + 滚动修复
- **架构变更**：设置页不再嵌入 PANEL_HTML 模板字符串（嵌套过深导致 HTML 解析错误），改为 JS 动态注入 SETTINGS_HTML
- **显示方案**：不隐藏 sidebar（会导致 #rba-panel 坍缩），设置页 overlay 覆盖在 sidebar 上方
- **滚动修复**：`flex-shrink:0` 防止模块收缩 + `overflow-y:scroll` 强制滚动条 + 绝对定位替代 flexbox
- **布局**：4 模块 + 单行紧凑版本号，14px 模块间距，可见滚动条样式
- **事件**：openSettings/closeSettings 集中管理注入和清理，bindSettingsEvents 延迟到 HTML 注入后执行

### BOSS直聘薪资加密检测
- 检测 PUA 字符（U+E000-F8FF）→ 尝试 data-salary/title/innerText → 兜底提示

### PDF 解析增强
- hex 文本支持 + `'` 操作符 + 全文 Tj/TJ 扫描 + toast 诊断（流数/块数）

### 文档
- DEVLOG + RESUME_GUIDE 合并删除（7→4 MD）
- 五步流程规范：需求描述→复杂度评估→方案选择→功能实现→自检回归

## v4.2.0 (2026-07-29)

### 设置页功能补全
- **定时投递开关**：投递设置新增「定时投递」toggle，存储到 settingsData.schedule
- **投递历史**：数据管理新增「投递历史」行，显示总记录数，点击查看详情
- **API Key 显隐**：密码输入框旁加眼睛图标，点击切换 password/text 类型
- 版本号 v4.0.0 → v4.2.0

### 修复 — v4.1.0 Ardot UI 重构后功能回归

**DOM 选择器失效（20 处）** — JS 引用旧 UI 的 ID/class，Ardot HTML 无对应元素，功能静默失效：
- 设置页：14 个选择器修正（开关 toggle→data-toggle、row value→.row-value、返回/导出/清空按钮 ID 对齐）
- 筛选系统：select 下拉改为 null-safe（Ardot 用 chip pill，保存/加载/应用均已保护）
- refreshPanelData：.rba-loginstatus/.rba-joblist → null-safe / #jobCardsContainer
- saveSettingsData/loadSettingsData：toggle + value span 选择器全部重写
- runAiAnalysis：#btnAiAnalyze → #btnAI
- saveFilters/loadFilters：移除废弃的 .rba-filter-toggle，统一 null-safe

**extractPdfText 缺失** — v4.1.0 构建时函数被调用但未定义，PDF 上传报错
- 从 v3.6.5 恢复经过验证的实现（DecompressionStream + BT/ET + 未压缩兜底）
- 扩展 hex 编码文本支持（`<hex> Tj`）
- FlateDecode 流匹配放宽（Filter 和 stream 之间允许跨行）
- 失败时 toast 显示诊断信息（流数/块数）

**薪资乱码** — j.salary 直接拼入 innerHTML 未做 HTML 转义，含特殊字符时渲染异常
- 统一用 esc() 包裹

---

## v4.1.0 (2026-07-29)

### UI 重设计 — Ardot 生成 iOS/HarmonyOS 设计规范
- 使用 Ardot（腾讯设计工具）生成侧边栏 HTML/CSS，替代手写 v4.0.0 UI
- 玻璃态卡片 + 靛青渐变 + `backdrop-filter: blur(30px)`，KPI 统计栏、chip pill 筛选标签、底部操作栏
- 设置页 5 模块（齿轮图标打开，替换侧边栏内容，非全屏弹窗）：AI 配置、投递设置、数据管理、隐私安全、版本信息

### 修复
- **弹窗消失**：`classList.remove('hidden')` → `style.display = 'flex'`（内联样式不被网站 CSS 覆盖，也不触发 click 冒泡到 backdrop 关闭逻辑）
- 面板呼吸间距 12px、筛选标签文字裁剪、Toast 定位修复

### 功能
- 简历支持 PDF/SVG（直接提取文本）+ PNG/JPG（AI Vision API OCR）
- CSV 导出换行符修复 + Popup 移除折叠面板

### 踩坑
- **Ardot CSS 变量污染**：`:root` 变量覆盖了招聘网站样式 → 全部挪到 `#rba-panel` 作用域下
- **通配符重置破坏间距**：`#rba-panel * { margin: 0 }` 把 Ardot 设计的 gap 全清零 → 删除全局 reset
- **模板字符串 + bash 双重转义**：`node -e` 里的反引号和 `${}` 被 shell 吃掉 → 改写成独立 `.js` 构建脚本
- **面板关闭后打不开**：`display:none` 让 `togglePanel` 无法检测 → 改用 `transform: translateX` 滑出屏幕

---

## v4.0.0 (2026-07-19)

### CDP 反爬虫 + React 感知输入 + 玻璃态 UI

**三层反爬虫**（分析竞品 job-claw 后实现）：
1. CDP 真事件点击（`Input.dispatchMouseEvent` / `Input.dispatchKeyEvent`）— 模拟真人操作
2. React 感知输入（`_setInputValueReact`）— 直接操纵 React Fiber 状态，不触发 DOM 事件
3. MAIN 世界注入 — 通过 CDP 在网站沙箱外执行脚本

**新增文件**：`background/cdp-utils.js`、base.js 新增 `_hybridClick()`（CDP 优先 → DOM 兜底）

**权限**：`manifest.json` 加 `debugger`（Chrome 地址栏会显示"正在调试此浏览器"横幅，商店审核需明确说明用途）

**UI**：PANEL_HTML + PANEL_CSS 完全重写为玻璃态主题（毛玻璃 + 靛青渐变 + 卡片布局），popup 同步重写

### 踩坑
- BOSS直聘的"立即沟通"触发页面跳转（搜索页→聊天页），content script 上下文销毁 → 用 `chrome.storage.local` 做断点桥接（pendingQueue）
- `chrome.runtime.sendMessage` 从 content script 发出不回传给自身的 `onMessage` — 这是 Chrome 扩展消息机制的基本规则，不是 bug

---

## v3.7.0 (2026-07-14)

### AI 手动逐批分析
- `allJobs.filter(j => !j.risk.ai)` 找未分析岗位取前 10，不是永远取 `slice(0,10)`
- 用户否决全自动循环（烧 token），改为手动逐批：点一次分析 10 条，再点再分析，新刷新岗位自动纳入未分析池

---

## v3.6.5 (2026-07-14)

### 智联校园岗位识别（根本性修复）
- **根因**：`[class*="joblist"] > div[class]` 匹配到扩展自身面板的 `.rba-joblist > .rba-jobitem`（70 个假阳性），永不降级
- **修复**：base.js 加 `_excludeOwnPanel()` 全链路排除 `#rba-panel`；zhaopin.js 加 `position-list__item`、`position-card` 专用选择器
- 新增 `captureDomFingerprint()` 用于远程诊断未知站点 DOM

### 踩坑
- 问题反复了 3 个版本才定位到根因——因为只看 `getJobElements` 返回了 70 个结果（看似正常），没检查这 70 个是什么
- 教训：所有 DOM 查询都要排除 `#rba-panel`

---

## v3.6.4 (2026-07-14)
- 🔧 调试按钮改为始终可用，输出 DOM 指纹 + 适配器诊断 + 错误日志

## v3.6.3 (2026-07-14)
- DOM 指纹诊断：解析失败时自动捕获前 30 个高频 class 名、最可能容器结构

## v3.6.2 (2026-07-14)
- **紧急修复**：`refreshPanelData` 的 `try` 缺 `catch` → content script 语法错误 → 扩展完全不可用

## v3.6.1 (2026-07-14)
- 8 适配器统一降级：`getJobElements` 空 → `_getAllPossibleCards` 兜底
- `createPanel` 加旧面板清理，防止重复创建；瀑布流加并发写入竞态保护

## v3.6.0 (2026-07-14)

### 全域断点续投
- `executeApply` 层自动检测 URL 跳转（beforeUrl vs afterUrl），不再依赖适配器单独返回 `navigating`
- `resumePendingApply` 面板关闭保护：自动创建面板 + 重启 Observer
- 根因：v3.4.0 只对 BOSS直聘做了断点，其他 7 个适配器没写 `navigating` 字段

---

## v3.5.0 (2026-07-14)
- 智联招聘全子站：闲才/政企/校园/卓聘/海外，manifest 用 `*.zhaopin.com` 通配，zhaopin.js 加 `_detectSubSite`

## v3.4.0 (2026-07-12)

### BOSS直聘断点续投
- 投递前保存 `pendingQueue` → 跳转到聊天页后 content script 重载 → 检测 pendingQueue → 自动返回搜索页继续
- 注意：需跳过已完成的 `queue[0]`，空队列时重置 `isApplying` + UI

---

## v3.3.0 (2026-07-12)

### 工程化加固
- 全局错误边界（refreshPanelData/syncNewJobs 异常不再白屏）
- 调试日志（chrome.storage.local 存最近 50 条，上限 500 字符/条防撑爆）
- 死代码清理：`utils/scheduler.js`（100 行）、`Storage.addHistory`（数据形状冲突）
- 新增 TEST_CHECKLIST.md、PRIVACY.md

---

## v3.2.1 (2026-07-12)
- 综合审查 19 项修复：popup 初始化崩溃（btnRefresh null）、PDF OOM（50MB→10MB 限制+for 循环替代 split/map）、全选误选已投、waitForTabLoad 预检

## v3.2.0 (2026-07-11)

### 已投去重 + 跨站简历
- `appliedJobIds` 存储层（追加不覆盖，上限 500），已投岗位 checkbox 禁用、行半透明、灰色「✓ 已投」标签
- popup 和 sidebar 共用 `aiConfig` key，数据天然跨标签页共享

---

## v3.1.1 (2026-07-11)
- UI 间距统一：margin 12→16px、gap 10→14px、padding 12→20px
- 文档：README + RESUME_GUIDE 同步，新增 CHANGELOG + DEVLOG

## v3.1.0 (2026-07-11)
- 玻璃态卡片 UI：CSS 变量系统、渐变 header、圆角 pill 标记、hover 上浮动效、光泽进度条

## v3.0.1 (2026-07-11)

### 修复
- **PDF 提取重写**：`String.fromCharCode.apply` 对大数组抛 RangeError → `TextDecoder('latin1')` + `DecompressionStream('deflate-raw')` 解压 FlateDecode
- 学历标签改为「我的学历：X」；筛选加「应用筛选」按钮

---

## v3.0.0 (2026-07-11)

### 瀑布流重构
- 删除整个深度爬取系统（fetch/点击翻页/分页推断），换 MutationObserver 监听 DOM
- 修复：公司类型默认 `'private'` → `'unknown'`（95% 公司被误判）、学历默认 `'bachelor'` → `'none'`
- 修复：AI 分析超 10 条卡死——全部标记 analyzing 但只更新前 10 → 改为只标记前 10

### 踩坑
- 原爬取方案 `sendMessage({type:'crawlComplete'})` 从 content script 发出不会回传给自身 → `freezeUI(false)` 永不执行 → 页面卡死

---

## v2.7.0 (2026-07-11)
- AI 简历匹配度评分 + 投递统计仪表盘（popup tab）+ CSV 导出（Blob URL + BOM 头）

## v2.6.0 (2026-07-11)

### Code Review 8 项修复
- P0: 删 `https://*/*` 宽泛权限（商店审核拒绝）、补回学历不限选项
- P1: 高薪正则仅匹配 title（避免公司名含"万"误报如万科万达）、AI 超 10 条 toast 通知、正面信号分离
- P2: `unescape()` 废弃 → 8 适配器换 `TextEncoder`

---

## v2.5.0 (2026-07-09)
- AI 自动分析 + 风险筛选 + BOSS 首页识别 + UI 粘性布局

## v1.6.0
- 初始版本
