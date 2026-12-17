# 北森 / 大易校招网申表单填充（实验）

本目录是扩展的校招表单线（v4.7.0–v4.7.6）。目标是减少在 `*.zhiye.com` / `*.hotjob.cn` 表单页上的重复录入，**不是全自动投递机器人**：不自动登录、不解验证码、不自动勾选协议、不自动点击提交。

## 两个入口

| 入口 | 代码 | 说明 |
|---|---|---|
| 一键填写（v1） | `beisen-fill.js` + `form-core.js` | 右下角按钮，字段靠标签正则匹配，支持文本/radio/select/日期/地区树/vxe-table；面板内可编辑档案 JSON、保存档案、导入三类附件、一键填写、上传附件 |
| 一键填写 v2（实验） | `fill-engine.js` + `phoenix.js` + `fill-ui.js` + `form-core.js` | 扫描新版 phoenix 的 `.form-item` 与记录区块，逐项写入并给出绿/黄/红核对清单；日期/地区/复选等可信动作交由后台 `trusted-runner.js` 通过 `chrome.debugger` 执行 |

> **v2 已知边界**：v2 的档案字段沿用另一套 schema（`birthday/politics/education/...`），与 v1 面板导出的 `DEFAULT_PROFILE` 并非完全同名；本版保留实验状态，公开档案默认完全空白。复杂租户页面可能只能填一部分字段，应把结果清单当成人工核对辅助。不要把它当作稳定无错的自动填表引擎。

## 快速开始（v1）

1. 在扩展管理页加载本目录所在仓库（unpacked，开发者模式）；打开任一支持的网申表单页，右下角出现「一键填写」。
2. 点开面板 → 展开「档案 JSON」→ 按下方模板填写自己的真实资料（**仅本地保存**）→ 点「保存档案」。
3. 点「一键填写」，逐项核对；下拉/日期/地区等特殊控件如未自动选中，手动补齐。
4. 简历/成绩单/英语证书等附件：在面板里选择本地文件导入（保存在本机扩展 storage），再点「上传附件」。不同站点文件槽位名不同，识别不到时手动上传。
5. 全部核对后，由你本人在页面上完成登录、验证码、协议勾选与最终提交。

## 档案 JSON 模板（全部为空，请自行填写）

```json
{
  "name": "", "gender": "", "birth": "", "phone": "", "email": "",
  "nation": "", "political": "", "marriage": "", "health": "",
  "height": "", "weight": "", "eyesight": "",
  "nativePath": [], "nativePlace": "", "hukouPath": [], "hukou": "",
  "studentOrigin": "", "cityNow": "",
  "school": "", "schoolType": "", "major": "", "majorDirection": "",
  "degree": "", "degreeLevel": "", "degreeTitle": "",
  "eduStart": "", "eduEnd": "", "eduStartDay": "", "eduEndDay": "",
  "gpa": "", "rank": "", "gpaFinal": "", "rankFinal": "", "cet": "",
  "expectedMin": "", "expectedMax": "", "selfEval": "", "adjust": "",
  "emergencyName": "", "emergencyPhone": "", "github": "", "portfolio": "",
  "highSchool": "", "highSchoolStart": "", "highSchoolEnd": "",
  "honors": [], "experiences": [], "projects": [], "certificates": [], "family": []
}
```

- `nativePath` / `hukouPath`：省 → 市 → 区/县 的名称数组，需与目标页提供的名称层级一致（例如 `["某省","某市","某区"]`）。
- `experiences` 项示例：`{"start":"YYYY-MM-DD","end":"YYYY-MM-DD","company":"","dept":"","title":"","duty":""}`；`projects` 项示例：`{"start":"YYYY-MM-DD","end":"YYYY-MM-DD","name":"","duty":"","result":""}`。
- 不需要的字段留空或保持 `[]`；不要填占位符字符串，否则可能被写入表单。
- 数据只存在 `chrome.storage.local` 的 `rbaProfile` 与 `rbaResumeFiles` 键中；卸载扩展或在浏览器清除扩展数据后消失。

## 隐私与安全

- 本仓库默认档案为全空模板，不含任何真实姓名、电话、邮箱、证件号、学校、经历、附件或个人主页。
- 账号登录、验证码、最终提交由使用者本人操作；调试/提权的 `chrome.debugger` 权限只在可信点击时作用于当前招聘网站标签页。
- 发现某站点字段写不进去时，优先核对结果清单后手动修正，不要反复点击提交。

## 文件职责

| 文件 | 职责 |
|---|---|
| `form-core.js` | `window.RBA`：事件派发、受控输入、选项/树形选择、文件注入、档案/附件存储 |
| `phoenix.js` | `window.PHX`：北森 phoenix 输入框、月份选择、地区级联、复选/单选等控件适配 |
| `fill-engine.js` | v2 `window.RBA_FILL`：扫描、扁平记录分组、字段映射、可信任务 flush |
| `beisen-fill.js` | v1 面板、字段计划、vxe-table 填写、附件槽匹配、`DEFAULT_PROFILE` 空白模板 |
| `fill-ui.js` | v2 入口按钮与核对清单 UI |

`background/trusted-runner.js` 与 `background/cdp-utils.js` 负责把可信任务转成 CDP 点击/输入；旧版列表页适配器在 `content/adapters/`，与此目录无关。
