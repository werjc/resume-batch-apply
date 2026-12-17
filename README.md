# 一键批量投递简历 — Chrome 浏览器扩展

[![Version](https://img.shields.io/badge/version-4.7.6-blue)](manifest.json)
[![Manifest](https://img.shields.io/badge/manifest-v3-green)](manifest.json)

一个 Chrome 浏览器扩展，帮助求职者在多个招聘网站上一键批量投递简历。基于 Ardot（腾讯设计工具）生成 iOS/HarmonyOS 设计规范的 UI，支持 AI 风险分析、简历匹配评分、条件筛选、瀑布流实时同步、定时投递等功能。**v4.7.6** 在列表页批量投递之外，新增了北森 / 大易校招网申表单的实验性自动填充（`content/form/`，一键填写、核对清单、可信点击兜底，不自动点提交）。

## ✨ 功能

| 功能 | 说明 |
|------|------|
| **一键批量投递** | 勾选多个岗位后一键自动投递，CDP 反爬虫模拟真人操作 |
| **AI 分析模块** | 接入 DeepSeek/OpenAI，分析岗位风险 + 公司类型 + 简历匹配度评分 |
| **📄 多格式简历** | 支持 PDF/SVG 直接提取文本 + PNG/JPG 图片通过 AI Vision OCR 识别 |
| **⚙️ 设置页 5 模块** | AI 配置 / 投递设置 / 数据管理 / 隐私安全 / 版本信息（齿轮图标打开） |
| **瀑布流实时同步** | MutationObserver 监听页面 DOM，网站滚动加载新岗位自动同步到面板 |
| **条件筛选** | 按发布日期、公司类型、岗位类型、学历要求过滤，chip pill 标签式 |
| **岗位风险预警** | 15 条本地规则 + AI 增强分析，高风险/中风险/低风险三色标记 |
| **投递统计仪表盘** | 侧边栏内切换统计 tab，总投递/成功/失败/成功率/站点分布 |
| **📥 CSV 导出** | 一键导出投递历史为 CSV 文件（BOM 头，Excel 直接打开） |
| **CDP 反爬虫** | Chrome DevTools Protocol 模拟真人鼠标点击和键盘输入 |
| **React 感知输入** | 直接操纵 React Fiber 内部状态，绕过反爬拦截 |
| **断点续投** | 投递导致页面跳转后自动返回继续剩余岗位 |
| **SPA 路由感知** | 拦截 pushState/replaceState/popstate/hashchange + 面板开启时轮询 |
| **定时投递** | 设定时间自动执行投递任务 |
| **北森 / 大易网申表单填充** | v4.7.0–v4.7.6 新增：`*.zhiye.com` / `*.hotjob.cn` 表单页注入「一键填写」面板，按标签正则匹配字段；档案与附件只存本地，默认空白模板 |
| **可信点击 / 输入兜底** | `background/trusted-runner.js` + `cdp-utils.js`：对受保护的日期、地区、单选、复选等控件，通过 `chrome.debugger` 发送 CDP 事件 |

## 🌐 支持的招聘网站

| 网站 | 域名 | 状态 |
|------|------|------|
| BOSS直聘 | zhipin.com | ✅ |
| 智联招聘 | zhaopin.com | ✅ |
| 前程无忧 | 51job.com | ✅ |
| 猎聘 | liepin.com | ✅ |
| 国聘 | iguopin.com | ✅ |
| 大学生就业服务平台 | ncss.cn | ✅ |
| 实习僧 | shixiseng.com | ✅ |
| 校友邦 | xiaoyoubang.com | ✅ |
| 北森校招门户（表单填充） | *.zhiye.com | 🧪 实验 |
| 大易校招门户（表单填充） | *.hotjob.cn | 🧪 实验 |

## 🛠 技术栈

- **平台**：Chrome Extension (Manifest V3)
- **架构**：Content Script + Service Worker + 适配器模式
- **UI 设计**：Ardot（腾讯设计工具）生成 iOS/HarmonyOS 设计规范 HTML/CSS
- **核心技术**：
  - JavaScript (ES6+) 无框架依赖
  - CDP（Chrome DevTools Protocol）— 模拟真人操作，绕过反爬检测
  - React Fiber 感知输入 — 直接操纵 React 内部状态
  - 适配器模式 — 8 个网站独立适配器，基类复用心跳
  - 混合点击策略 — CDP 优先 → DOM 兜底
  - MutationObserver 瀑布流 — 实时发现页面新增岗位卡片
  - DOM 解析 + `getComputedStyle` 视觉属性分析
  - SPA 路由拦截（`history.pushState` / `popstate` / 面板开启轮询）
  - `chrome.storage` / `chrome.alarms` / `chrome.notifications` / `chrome.debugger`
  - LLM API 集成（OpenAI 兼容格式，DeepSeek/OpenAI/自定义）
  - AI Vision API — 图片简历 OCR（多模态端点）
  - PDF 文本提取（pdf.js，正确识别中文 CID + ToUnicode 编码）

## 📁 项目结构

```
resume-batch-apply/
├── manifest.json                # Chrome 扩展配置 (Manifest V3)
├── background/
│   ├── service-worker.js        # 后台：定时任务、通知、消息路由、LLM API
│   ├── cdp-utils.js             # CDP 工具：鼠标点击、键盘输入、MAIN 世界注入
│   └── trusted-runner.js        # v4.7.0+：RBA_TRUSTED_RUN 可信任务执行器（窗口隐藏时的生命周期唤醒）
├── content/
│   ├── content.js               # 内容脚本：Ardot 侧边栏UI + 设置页 + 瀑布流 + AI
│   ├── adapters/                # 列表页站点适配器
│   │   ├── base.js              # 基类：DOM探测、字段提取、CDP交互、React输入
│   │   ├── zhipin.js            # BOSS直聘（混合点击）
│   │   ├── zhaopin.js           # 智联招聘（6子站）
│   │   ├── 51job.js             # 前程无忧
│   │   ├── liepin.js            # 猎聘
│   │   ├── iguopin.js           # 国聘
│   │   ├── ncss.js              # 大学生就业服务平台
│   │   ├── shixiseng.js         # 实习僧
│   │   └── xiaoyoubang.js       # 校友邦
│   └── form/                    # v4.7.0+ 校招网申表单填充（实验）
│       ├── form-core.js         # window.RBA：事件/输入/下拉/日期/树形/文件/本地存储
│       ├── phoenix.js           # window.PHX：北森 phoenix 表单控件适配
│       ├── fill-engine.js       # 实验性 v2 引擎：平铺 .form-item、可信任务队列
│       ├── beisen-fill.js       # v1：标签正则字段计划、vxe-table、档案面板（默认空白）
│       ├── fill-ui.js           # v2 按钮与黄绿红核对清单
│       └── README.md            # 档案填写、已知边界与隐私说明
├── tests/
│   └── mock-phoenix-month.html  # 无登录的本地控件 mock，供开发/回归使用
├── utils/
│   └── storage.js               # chrome.storage 封装 + 常量 + 错误日志
├── vendor/
│   ├── pdf.min.js               # pdf.js 主库（UMD，简历 PDF 文本提取）
│   └── pdf.worker.min.js        # pdf.js worker（主线程假 worker 模式）
├── icons/                       # 扩展图标 (16/48/128px)
├── CHANGELOG.md                 # 版本更新日志（含踩坑笔记）
├── PRIVACY.md                   # 隐私政策
├── README.md                    # 项目说明
└── TEST_CHECKLIST.md            # 8站点烟雾测试清单
```

## 🚀 安装使用

1. 下载本项目或克隆仓库（**v4.7.6 是当前源码版本**；请以本仓库 `manifest.json` 的版本号为准）
2. 打开 Chrome → `chrome://extensions/` → 开启「开发者模式」
3. 点击「加载已解压的扩展程序」→ 选择本项目文件夹
4. 列表页批量投递：打开支持的招聘网站搜索结果页，点击工具栏扩展图标打开/关闭侧边栏
5. 校招网申表单：打开支持域的网申页，页面右下角会出现「一键填写」（v1 面板）与「一键填写 v2」（实验引擎）。先填写自己的档案（默认完全空白），逐项核对后再自行提交

> 本仓库不包含任何人的简历、账号、密钥或真实档案；AI API Key、账号登录态、网申档案与附件都需使用者自己在本机配置。

## 📝 v4.7.6 校招网申表单（实验能力说明）

- `v4.7.0` 起加入 `content/form/`，面向列表页之外的「详情页 → 投递表单 → 多个 .form-item 控件」场景。`manifest.json` 的 `content_scripts` 会在 `*.zhiye.com`、`*.hotjob.cn` 注入 5 个脚本。
- **一键填写 v1**（`beisen-fill.js`）：右下角「一键填写」→ 填档案 JSON → 保存档案 → 一键填写 / 上传附件。档案模式含个人基础信息、教育、求职意向、经历列表等，全部默认留空；保存位置为本机 `chrome.storage.local`（键 `rbaProfile` / `rbaResumeFiles`）。
- **一键填写 v2**（`fill-engine.js` + `fill-ui.js`）：面向新版北森 phoenix 扁平表单，扫描 `.form-item` 并生成绿/黄/红核对清单；日历、级联地区、单选等需真实点击的控件通过 `background/trusted-runner.js` 发给后台的 `chrome.debugger` 兜底。**v2 仍是实验实现**：其档案字段名与 v1 尚未完全统一，不同租户站点的表单结构也有差异；不保证每个字段都能自动写入，请把它当作「填写助手 + 核对清单」，提交前人工逐项检查。详细说明和已知边界见 `content/form/README.md`。
- **边界**：这两条表单线都不会替你完成短信/扫码登录、协议勾选或最终提交；需要人工确认时以页面提示为准。公开仓库不内置任何真实测试数据，本地 mock 页面只含虚构控件。

## 🤖 AI 分析模块

在侧边栏中点击「AI 分析」按钮，或在设置页（齿轮图标）中配置 AI：

| 配置项 | 说明 |
|--------|------|
| API 提供商 | DeepSeek / OpenAI（兼容 OpenAI API 格式即可） |
| 模型名称 | `deepseek-chat`、`gpt-4o-mini` 等 |
| API Key | 从对应平台获取（设置页输入框为密码模式，可切换显隐） |
| 我的简历 | 粘贴文本或上传 PDF/PNG/JPG/SVG（PDF 直接提取文本，图片通过 AI Vision OCR） |

AI 同时完成三项分析：**岗位风险**（诈骗识别） + **公司类型**（上市/国企/外企/民营/创业） + **简历匹配度**（0-100 分）。

## 🛡️ CDP 反爬虫机制（白话版）

招聘网站会检测你的操作是不是机器人。普通 `element.click()` 和 `element.value = 'xxx'` 会被识别为脚本操作。

**CDP（Chrome 调试协议）**让扩展能以「真人操作」的方式点击按钮和输入文字：
- 鼠标移动 + 按下 + 释放（不是瞬间点击，是三步事件流）
- 键盘逐字输入（keyDown + char + keyUp，不是直接赋值）
- 动画缓动坐标（鼠标从 A 点移动到 B 点有中间坐标）

**React 感知输入**：很多招聘网站用 React 框架。直接改 `input.value` 不会触发 React 的 onChange → 表单数据不更新 → 提交按钮还是灰色。我们的方案直接找到 React 组件内部的「记忆」（Fiber 状态树），在那里写入数据。

## 🏗 设计亮点

### 适配器模式
每个招聘网站独立适配器，基类提供通用 DOM 探测器、字段提取、风险分析。新增网站只需编写一个适配器。

### 通用 DOM 探测器
三级策略：专用选择器 → 55+ 通用选择器 → DOM 结构启发式（自动发现重复兄弟元素组）。

### 瀑布流实时同步
v3.0 用 MutationObserver 替代了 fetch/点击翻页方案。面板开启时监听页面 DOM，600ms 防抖自动发现新增岗位，面板关闭时停止监听。

### 字段提取基于视觉结构
标题提取通过 `getComputedStyle` 分析 `fontSize`/`fontWeight`/标签类型评分，不依赖特定 class 名。

### 公司类型识别
排除法：300+ 关键词识别国企/央企/上市公司/外企，未知标记为 unknown。AI 分析后可自动填充。

## 📄 License

MIT
