/**
 * 北森 zhiye.com 网申表单填充器（v1）
 *
 * 用法：打开任意 *.zhiye.com 的网申/投递表单页 → 右下角「一键填写」→ 核对 → 自己点提交
 * 依赖：content/form/form-core.js（window.RBA）
 *
 * 特点
 *  - 字段用「标签正则」匹配，不绑死具体租户，可跨公司
 *  - 支持：普通文本 / 数字 / 单选 / 多选 / 原生 select / ant·Element 自定义下拉 / 树形（籍贯）/ 只读日期
 *  - 支持 vxe-table 多行（教育经历/实习/项目）：按表头文字定位列
 *  - 附件：从扩展本地存储读 base64 → File → input.files
 *  - 永不点「提交」
 */
(function () {
  'use strict';
  if (!window.RBA || window.RBA.__beisen) return;
  const RBA = window.RBA;
  RBA.__beisen = true;

  /* ============ 1. 档案默认值（可面板内编辑，存 chrome.storage） ============ */
  const DEFAULT_PROFILE = {
    /* 通用空白模板：不内置任何人的个人信息。
       在网申页右下角「一键填写」面板 →「档案 JSON」中填写自己的资料并保存，仅存于本机 chrome.storage.local。 */
    name: '', gender: '', birth: '', phone: '', email: '',
    nation: '', political: '', marriage: '', health: '',
    height: '', weight: '', eyesight: '',
    // 地区路径：从省到区/县的名称数组，需与目标站点提供的层级一致
    nativePath: [], nativePlace: '',
    hukouPath: [], hukou: '',
    studentOrigin: '', cityNow: '',
    // 教育背景
    school: '', schoolType: '', major: '', majorDirection: '',
    degree: '', degreeLevel: '', degreeTitle: '',
    eduStart: '', eduEnd: '', eduStartDay: '', eduEndDay: '',
    gpa: '', rank: '', gpaFinal: '', rankFinal: '', cet: '',
    // 求职意向与自我评价
    expectedMin: '', expectedMax: '', selfEval: '', adjust: '',
    // 紧急联系人及个人主页（不需要的字段留空）
    emergencyName: '', emergencyPhone: '', github: '', portfolio: '',
    // 高中信息（仅在表单要求时填写）
    highSchool: '', highSchoolStart: '', highSchoolEnd: '',
    // 列表字段按需填写，例如 honors: [{ name: '', level: '', date: '' }]
    honors: [],
    experiences: [], // [{ start, end, company, dept, title, duty }]
    projects: [],    // [{ start, end, name, duty, result }]
    certificates: [], // [{ name, level, date }]
    family: []       // [{ relation, name, birth, political, work }]
  };

  /* ============ 2. 字段计划：标签正则 → 取值 ============ */
  const P = (p) => p;

  const FIELD_PLAN = [
    // —— 基础信息 ——
    { label: /^(?!.*紧急).*姓名|真实姓名/, kind: 'text', get: (p) => p.name },
    { label: /性别/, kind: 'radio', get: (p) => p.gender },
    { label: /出生(日期|年月)|^生日/, kind: 'date', get: (p) => p.birth },
    { label: /身份证号|证件号码/, kind: 'text', get: () => '' }, // 不自动填，留给用户
    { label: /手机|移动电话|联系电话(?!.*紧急)/, kind: 'text', get: (p) => p.phone },
    { label: /邮箱|e-?mail/i, kind: 'text', get: (p) => p.email },
    { label: /民族/, kind: 'select', get: (p) => p.nation },
    { label: /政治面貌/, kind: 'select', get: (p) => p.political },
    { label: /婚姻/, kind: 'select', get: (p) => p.marriage },
    { label: /健康状况|健康情况/, kind: 'select', get: (p) => p.health },
    { label: /身高/, kind: 'text', get: (p) => p.height },
    { label: /体重/, kind: 'text', get: (p) => p.weight },
    { label: /视力/, kind: 'text', get: (p) => p.eyesight },
    { label: /籍贯/, kind: 'tree', get: (p) => p.nativePath, fallback: (p) => p.nativePlace },
    { label: /户口|户籍/, kind: 'tree', get: (p) => p.hukouPath || [], fallback: (p) => p.hukou },
    { label: /生源(地)?|高考生源/, kind: 'tree', get: (p) => p.nativePath, fallback: (p) => p.studentOrigin },
    { label: /现居住|现居地|现住址|通信地址/, kind: 'text', get: (p) => p.cityNow },
    { label: /紧急联系人.*(电话|手机)/, kind: 'text', get: (p) => p.emergencyPhone },
    { label: /紧急联系人/, kind: 'text', get: (p) => p.emergencyName },
    { label: /期望(月)?薪|薪资要求|期望薪资/, kind: 'salary', get: (p) => [p.expectedMin, p.expectedMax] },
    { label: /英语(等级|水平)|外语水平|四级|CET/i, kind: 'text', get: (p) => p.cet },
    { label: /调剂/, kind: 'radio', get: (p) => p.adjust },
    { label: /自我评价|自我介绍|个人评价/, kind: 'textarea', get: (p) => p.selfEval },
    { label: /个人网站|作品集|主页|github/i, kind: 'text', get: (p) => p.github },

    // —— 教育 ——
    { label: /毕业院校|学校名称|就读院校/, kind: 'text', get: (p) => p.school },
    { label: /所学专业|专业名称/, kind: 'text', get: (p) => p.major },
    { label: /专业方向/, kind: 'text', get: (p) => p.majorDirection },
    { label: /学历/, kind: 'select', get: (p) => p.degreeLevel },
    { label: /学位/, kind: 'select', get: (p) => p.degreeTitle },
    { label: /绩点|GPA/i, kind: 'text', get: (p) => p.gpa },
    { label: /(专业)?排名/, kind: 'text', get: (p) => p.rank },
    { label: /入学(时间|年月)/, kind: 'date', get: (p) => p.eduStart },
    { label: /(毕业|离校)(时间|年月)/, kind: 'date', get: (p) => p.eduEnd },

    // —— 实习/项目单字段（表格外） ——
    { label: /单位名称|公司名称/, kind: 'text', get: (p) => (p.experiences[0] || {}).company },
    { label: /部门/, kind: 'text', get: (p) => (p.experiences[0] || {}).dept },
    { label: /职位名称|岗位名称/, kind: 'text', get: (p) => (p.experiences[0] || {}).title },
    { label: /工作职责|职责描述|工作内容/, kind: 'textarea', get: (p) => (p.experiences[0] || {}).duty },
    { label: /项目名称/, kind: 'text', get: (p) => (p.projects[0] || {}).name },
    { label: /项目(职责|内容|描述)/, kind: 'textarea', get: (p) => (p.projects[0] || {}).duty },
    { label: /项目成果/, kind: 'text', get: (p) => (p.projects[0] || {}).result }
  ];

  /* ============ 3. 单字段填充 ============ */
  function pickControl(row) {
    const c = RBA.controlsIn(row);
    if (c.texts.length) return { kind: 'text', el: c.texts[0] };
    if (c.textareas.length) return { kind: 'textarea', el: c.textareas[0] };
    if (c.nativeSelects.length) return { kind: 'select', el: c.nativeSelects[0] };
    if (c.radios.length) return { kind: 'radio', el: c.radios[0] };
    if (c.triggers.length) return { kind: 'trigger', el: c.triggers[0] };
    return { kind: '', el: null };
  }

  async function fillOne(row, entry, profile) {
    const label = RBA.rowLabel(row) || '';
    const ctl = pickControl(row);
    const raw = entry.get(profile);
    const val = raw == null ? '' : (Array.isArray(raw) ? raw[raw.length - 1] : String(raw));
    const res = { label: label || '(无标签)', value: val, ok: false, how: '', detail: '' };
    if (!val) { res.detail = '无数据'; return res; }

    const kind = entry.kind;
    try {
      if (kind === 'text' || kind === 'textarea') {
        const el = ctl.kind === 'textarea' ? ctl.el : (ctl.el && ctl.el.tagName === 'TEXTAREA' ? ctl.el : ctl.el);
        if (!el) { res.detail = '未找到输入框'; return res; }
        const ok = RBA.setNative(el, val);
        await RBA.wait(80);
        res.ok = ok || (el.value || '').includes(val.slice(0, 6));
        res.how = '原生setter';
        res.detail = el.value || '';
        return res;
      }

      if (kind === 'salary') {
        const texts = RBA.controlsIn(row).texts.filter((t) => !t.readOnly);
        const pair = Array.isArray(raw) ? raw : [raw];
        let n = 0;
        for (let i = 0; i < Math.min(texts.length, pair.length); i++) {
          if (pair[i] == null) continue;
          RBA.setNative(texts[i], String(pair[i]));
          await RBA.wait(60);
          n++;
        }
        res.ok = n > 0;
        res.how = '区间';
        res.detail = texts.slice(0, 2).map((t) => t.value).join(' - ');
        return res;
      }

      if (kind === 'radio') {
        const all = RBA.controlsIn(row);
        const want = RBA.norm(val);
        const boxes = [...all.radios, ...all.checks];
        const hit = boxes.find((b) => {
          const t = RBA.text(b.closest('label') || b.parentElement) || b.value || '';
          return RBA.norm(t).includes(want);
        });
        if (hit) {
          RBA.fireClick(hit.closest('label') || hit);
          await RBA.wait(120);
          res.ok = true; res.how = 'input'; res.detail = val;
          return res;
        }
        // 兜底：部分站点（含 mock）用 span/div 当单选按钮，没有 input[type=radio]
        const groups = row.querySelectorAll('.radio-wrap, .ant-radio-group, [class*="radio-group"], [class*="radioGroup"]');
        for (const g of groups) {
          const items = Array.from(g.querySelectorAll('span, label, div')).filter((e) => {
            if (e.children.length > 1) return false;
            const t = RBA.norm(e.textContent);
            return t && t === want;
          });
          if (items.length) {
            RBA.fireClick(items[0]);
            await RBA.wait(120);
            res.ok = true; res.how = 'span'; res.detail = val;
            return res;
          }
        }
        res.detail = '无匹配选项';
        return res;
      }

      if (kind === 'select') {
        if (ctl.kind === 'select' && ctl.el.tagName === 'SELECT') {
          const opt = Array.from(ctl.el.options).find((o) => RBA.norm(o.text) === RBA.norm(val) || RBA.norm(o.text).includes(RBA.norm(val)));
          if (!opt) { res.detail = '无匹配 option'; return res; }
          ctl.el.value = opt.value;
          ctl.el.dispatchEvent(new Event('change', { bubbles: true }));
          res.ok = true; res.how = '原生select'; res.detail = opt.text;
          return res;
        }
        const trig = ctl.el;
        RBA.fireClick(trig);
        const r = await RBA.pickOption(val);
        res.ok = r.ok; res.how = '下拉'; res.detail = r.detail;
        return res;
      }

      if (kind === 'tree') {
        const segs = entry.get(profile);
        RBA.fireClick(ctl.el);
        await RBA.wait(250);
        const r = await RBA.pickTreePath(segs, ctl.el);
        if (r.ok) { res.ok = true; res.how = '树形'; res.detail = r.detail; return res; }
        // 兜底：把末级当地址文本塞进输入
        const inp = row.querySelector('input');
        if (inp && entry.fallback) {
          RBA.setNative(inp, entry.fallback(profile));
          await RBA.wait(150);
          if (/[\u4e00-\u9fa5]/.test(inp.value || '')) {
            res.ok = true; res.how = '文本兜底'; res.detail = inp.value; return res;
          }
        }
        res.detail = r.detail;
        return res;
      }

      if (kind === 'date') {
        const el = ctl.el || row.querySelector('input');
        const r = await RBA.pickDate(el, val);
        res.ok = r.ok; res.how = '日期'; res.detail = r.detail;
        return res;
      }
    } catch (e) {
      res.detail = '异常: ' + e.message;
    }
    return res;
  }

  /* ============ 4. 主流程 ============ */
  function collectRows() {
    const rows = Array.from(document.querySelectorAll('.form-item, .el-form-item, .ant-form-item')).filter(RBA.visible);
    return rows.filter((r) => {
      const c = RBA.controlsIn(r);
      if (c.texts.length || c.textareas.length || c.nativeSelects.length || c.radios.length || c.triggers.length) return true;
      // 兜底：部分站点的单选组是纯 span/div，不是 input[type=radio]
      return !!r.querySelector('.radio-wrap, .ant-radio-group, [class*="radio-group"], [class*="radioGroup"]');
    });
  }

  async function fillPage(profile) {
    const rows = collectRows();
    const out = [];
    const used = new Set();
    for (const row of rows) {
      const label = RBA.rowLabel(row);
      if (!label) continue;
      const n = RBA.norm(label);
      // 找第一个匹配且未被用过的 entry
      let entry = null;
      for (const e of FIELD_PLAN) {
        if (used.has(e)) continue;
        if (e.label.test(label) || e.label.test(n)) { entry = e; break; }
      }
      if (!entry) continue;
      // 已有值的跳过（避免覆盖用户手填）
      const c = RBA.controlsIn(row);
      const first = c.texts[0];
      if (first && first.value && first.value.trim() && !/请选择|请输入/.test(first.value)) {
        out.push({ label, value: '', ok: true, how: '已填过', detail: first.value });
        used.add(entry);
        continue;
      }
      const r = await fillOne(row, entry, profile);
      used.add(entry);
      out.push(r);
      await RBA.wait(120);
    }
    return out;
  }

  async function fillWrap(profile) {
    const wrap = await RBA.loadProfile() || profile;
    let p = { ...DEFAULT_PROFILE, ...wrap };
    const r1 = await fillPage(p);
    const r2 = await fillTables(p);
    return [...r1, ...r2];
  }

  /* ============ 5. vxe-table 多行表格 ============ */
  function tableByHeader(keyword) {
    return Array.from(document.querySelectorAll('.vxe-table, table')).find((t) => {
      const head = RBA.text(t.querySelector('thead, .vxe-table--header'));
      return head && head.includes(keyword);
    });
  }

  function headerIndex(tbl) {
    const ths = Array.from(tbl.querySelectorAll('.vxe-header--column, thead th'));
    return ths.map((th, i) => ({ i, text: RBA.text(th) }));
  }

  function addBtnFor(tbl) {
    const bag = [];
    let n = tbl.nextElementSibling;
    for (let i = 0; i < 3 && n; i++, n = n.nextElementSibling) bag.push(n);
    if (tbl.parentElement) bag.push(tbl.parentElement);
    for (const scope of bag) {
      if (!scope) continue;
      if (scope.matches && scope.matches('button, .vxe-button, [class*="add"]') && /增加|添加|新增/.test(RBA.text(scope))) return scope;
      if (!scope.querySelectorAll) continue;
      const hit = Array.from(scope.querySelectorAll('button, .vxe-button, [class*="add"]'))
        .filter(RBA.visible).find((b) => /增加|添加|新增/.test(RBA.text(b)));
      if (hit) return hit;
    }
    return null;
  }

  async function addRow(tbl) {
    const add = addBtnFor(tbl);
    if (add) { RBA.fireClick(add); await RBA.wait(350); return true; }
    return false;
  }

  function rowsOf(tbl) {
    return Array.from(tbl.querySelectorAll('.vxe-body--row')).filter(RBA.visible);
  }

  function cellsOf(rowEl) {
    return Array.from(rowEl.querySelectorAll('.vxe-body--column, td')).filter(RBA.visible);
  }

  async function fillTableRow(tbl, rowIdx, data) {
    const hi = headerIndex(tbl);
    const rows = rowsOf(tbl);
    const row = rows[rowIdx];
    if (!row) return [{ label: '表格行' + rowIdx, ok: false, detail: '行不存在' }];
    const cells = cellsOf(row);
    const out = [];
    for (const [headKey, val] of Object.entries(data)) {
      if (val == null || String(val).trim() === '') continue;
      const col = hi.find((h) => h.text && h.text.includes(headKey));
      if (!col) { out.push({ label: headKey, ok: false, detail: '无此列' }); continue; }
      const cell = cells[col.i];
      if (!cell) { out.push({ label: headKey, ok: false, detail: '无此单元格' }); continue; }
      const c = RBA.controlsIn(cell);
      const el = c.texts[0] || cell.querySelector('input');
      let r = { label: headKey, value: String(val), ok: false, detail: '' };
      try {
        const isDateCol = /时间|日期/.test(headKey) || (el && /picker/i.test(el.className || '')) ||
          c.triggers.some((t) => /picker/i.test(t.className || ''));
        if (isDateCol && el) {
          const dr = await RBA.pickDate(el, val);
          r.ok = dr.ok; r.detail = dr.detail;
        } else if (c.triggers.length) {
          RBA.fireClick(c.triggers[0]);
          const pr = await RBA.pickOption(String(val));
          r.ok = pr.ok; r.detail = pr.detail;
        } else if (el) {
          {
            r.ok = RBA.setNative(el, String(val));
            await RBA.wait(80);
            r.detail = el.value || '';
            r.ok = r.ok || (el.value || '').includes(String(val).slice(0, 4));
          }
        }
      } catch (e) { r.detail = e.message; }
      out.push(r);
      await RBA.wait(100);
    }
    return out;
  }

  async function fillTables(p) {
    const out = [];
    // 教育经历
    const eduT = tableByHeader('毕业院校');
    if (eduT && (p.school || p.major || p.eduStart || p.eduEnd)) {
      const rows = rowsOf(eduT);
      if (!rows.length) { if (await addRow(eduT)) await RBA.wait(400); }
      out.push(...await fillTableRow(eduT, 0, {
        '教育方式': '全日制教育', '开始时间': p.eduStart, '结束时间': p.eduEnd,
        '学校类型': p.schoolType, '毕业院校': p.school, '所学专业': p.major,
        '学历': p.degreeLevel, '学位': p.degreeTitle, '绩点': p.gpa, '综合排名': p.rank
      }));
      // 高中行（若表格要求从高中开始）
      const needHigh = /从高中/.test(RBA.text(document.body));
      if (needHigh && p.highSchool) {
        const rowsNow = rowsOf(eduT);
        if (rowsNow.length < 2) { if (await addRow(eduT)) await RBA.wait(400); }
        out.push(...await fillTableRow(eduT, 1, {
          '教育方式': '全日制教育', '开始时间': p.highSchoolStart, '结束时间': p.highSchoolEnd,
          '学校类型': '高中及以下', '毕业院校': p.highSchool, '所学专业': '理科', '学历': '高中'
        }));
      }
    }
    // 实习
    const expT = tableByHeader('单位名称');
    if (expT && p.experiences && p.experiences.length) {
      if (!rowsOf(expT).length) { if (await addRow(expT)) await RBA.wait(400); }
      for (let i = 0; i < Math.min(p.experiences.length, 3); i++) {
        const e = p.experiences[i];
        if (i > 0) { if (await addRow(expT)) await RWA_wait(400); }
        out.push(...await fillTableRow(expT, i, {
          '开始时间': e.start, '结束时间': e.end, '单位名称': e.company,
          '部门及岗位': e.title, '主要工作职责': e.duty, '是否重要': '是'
        }));
      }
    }
    // 项目
    const prjT = tableByHeader('项目名称');
    if (prjT && p.projects && p.projects.length) {
      if (!rowsOf(prjT).length) { if (await addRow(prjT)) await RBA.wait(400); }
      const pr = p.projects[0];
      out.push(...await fillTableRow(prjT, 0, {
        '开始日期': pr.start, '结束日期': pr.end || '',
        '项目名称': pr.name, '工作职责': pr.duty, '项目成果': pr.result, '是否重要': '是'
      }));
    }
    return out;
  }
  const RWA_wait = RBA.wait;

  /* ============ 6. 附件 ============ */
  const FILE_SLOTS = [
    { slot: 'resume', key: /简历|resume/i },
    { slot: 'transcript', key: /成绩单/ },
    { slot: 'cet', key: /四级|外语|英语|CET/i }
  ];

  async function attachAllFiles() {
    const stored = await RBA.loadFiles();
    const inputs = Array.from(document.querySelectorAll('input[type=file]')).filter((i) => !i.disabled);
    const out = [];
    for (const inp of inputs) {
      const row = RBA.findRow(inp) || inp.parentElement;
      const label = RBA.rowLabel(inp) || RBA.text(row).slice(0, 40);
      const slot = FILE_SLOTS.find((s) => s.key.test(label));
      if (!slot) { out.push({ label, ok: false, detail: '未识别槽位' }); continue; }
      const f = stored[slot.slot];
      if (!f) { out.push({ label, ok: false, detail: '本地未导入该文件' }); continue; }
      const file = RBA.b64ToFile(f.b64, f.name, f.mime);
      const ok = RBA.attachFile(inp, file);
      out.push({ label, ok, detail: ok ? f.name : '写入失败' });
      await RBA.wait(300);
    }
    return out;
  }

  /* ============ 7. UI ============ */
  const CSS = `
  #rba-fill-panel{position:fixed;right:16px;bottom:80px;z-index:2147483645;width:430px;max-height:70vh;display:flex;flex-direction:column;
    background:#fff;border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,.22);font:13px/1.6 -apple-system,"Microsoft YaHei",sans-serif;color:#1f2328;overflow:hidden}
  #rba-fill-panel .hd{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;background:#1f6feb;color:#fff;font-weight:600}
  #rba-fill-panel .hd button{background:rgba(255,255,255,.18);border:0;color:#fff;border-radius:6px;padding:3px 9px;cursor:pointer;font-size:12px}
  #rba-fill-panel .bd{padding:10px 12px;overflow:auto}
  #rba-fill-panel .row{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px}
  #rba-fill-panel .btn{background:#1f6feb;color:#fff;border:0;border-radius:8px;padding:7px 12px;cursor:pointer;font-size:13px}
  #rba-fill-panel .btn.gray{background:#eef1f5;color:#1f2328}
  #rba-fill-panel .btn:disabled{opacity:.55;cursor:default}
  #rba-fill-panel .list{max-height:38vh;overflow:auto;border:1px solid #eef1f5;border-radius:8px}
  #rba-fill-panel .it{display:flex;gap:6px;padding:5px 8px;border-bottom:1px solid #f4f6f8;align-items:flex-start}
  #rba-fill-panel .it:last-child{border-bottom:0}
  #rba-fill-panel .ok{color:#15803d}
  #rba-fill-panel .no{color:#b42318}
  #rba-fill-panel .lb{flex:0 0 96px;color:#57606a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #rba-fill-panel .vl{flex:1;word-break:break-all}
  #rba-fill-panel textarea{width:100%;box-sizing:border-box;height:150px;border:1px solid #d0d7de;border-radius:8px;padding:8px;font:12px/1.5 Consolas,monospace}
  #rba-fill-btn{position:fixed;right:16px;bottom:24px;z-index:2147483646;background:#1f6feb;color:#fff;border:0;border-radius:22px;
    padding:11px 18px;font-size:14px;cursor:pointer;box-shadow:0 6px 18px rgba(31,111,235,.42)}
  `;

  function ensureCss() {
    if (document.getElementById('rba-fill-css')) return;
    const s = document.createElement('style');
    s.id = 'rba-fill-css';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  let panel = null;

  function renderList(el, results) {
    el.innerHTML = results.map((r) => `
      <div class="it">
        <span class="${r.ok ? 'ok' : 'no'}">${r.ok ? '✓' : '✗'}</span>
        <span class="lb" title="${escapeAttr(r.label)}">${escapeHtml(r.label)}</span>
        <span class="vl">${escapeHtml(String(r.detail || r.value || '').slice(0, 120))}<span style="color:#8b949e"> · ${escapeHtml(r.how || '')}</span></span>
      </div>`).join('');
  }

  const escapeHtml = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const escapeAttr = (s) => escapeHtml(s).replace(/"/g, '&quot;');

  function toast(msg) {
    let t = document.getElementById('rba-fill-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'rba-fill-toast';
      t.style.cssText = 'position:fixed;top:70px;right:16px;z-index:2147483647;background:#1f2328;color:#fff;padding:9px 15px;border-radius:9px;font-size:13px;opacity:0;transition:opacity .25s';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.style.opacity = '1';
    clearTimeout(t['_timer']);
    t['_timer'] = setTimeout(() => { t.style.opacity = '0'; }, 2800);
  }

  async function openPanel() {
    ensureCss();
    if (panel) { panel.remove(); panel = null; return; }
    const profile = { ...DEFAULT_PROFILE, ...(await RBA.loadProfile() || {}) };
    const stored = await RBA.loadFiles();

    panel = document.createElement('div');
    panel.id = 'rba-fill-panel';
    panel.innerHTML = `
      <div class="hd"><span>北森网申填写器</span><button id="rba-close">收起</button></div>
      <div class="bd">
        <div class="row">
          <button class="btn" id="rba-do-fill">一键填写</button>
          <button class="btn gray" id="rba-do-files">上传附件</button>
          <button class="btn gray" id="rba-do-dump">导出档案</button>
        </div>
        <div id="rba-status" style="color:#57606a;margin-bottom:8px">检测到 ${collectRows().length} 个表单项</div>
        <div class="list" id="rba-result"></div>
        <div class="row" style="margin-top:10px">
          <span style="color:#57606a">附件：${['resume', 'transcript', 'cet'].map((k) => stored[k] ? `<b style="color:#15803d">${k}✓</b>` : `<span style="color:#b42318">${k}✗</span>`).join('　')}</span>
        </div>
        <div class="row">
          <label class="btn gray" style="display:inline-block">导入简历<input type="file" id="rba-f-resume" hidden accept=".pdf,.doc,.docx"></label>
          <label class="btn gray" style="display:inline-block">导入成绩单<input type="file" id="rba-f-transcript" hidden accept=".pdf,.jpg,.jpeg,.png"></label>
          <label class="btn gray" style="display:inline-block">导入CET<input type="file" id="rba-f-cet" hidden accept=".pdf,.jpg,.jpeg,.png"></label>
        </div>
        <details style="margin-top:6px"><summary style="cursor:pointer;color:#57606a">档案 JSON（改了要保存）</summary>
          <textarea id="rba-profile-json"></textarea>
          <div class="row" style="margin-top:6px"><button class="btn gray" id="rba-save-profile">保存档案</button></div>
        </details>
      </div>`;
    document.body.appendChild(panel);
    panel.querySelector('#rba-profile-json').value = JSON.stringify(profile, null, 2);

    panel.querySelector('#rba-close').onclick = () => { panel.remove(); panel = null; };
    panel.querySelector('#rba-do-fill').onclick = async (e) => {
      e.target.disabled = true;
      panel.querySelector('#rba-status').textContent = '填写中…';
      const res = await fillWrap(profile);
      renderList(panel.querySelector('#rba-result'), res);
      const ok = res.filter((r) => r.ok).length;
      panel.querySelector('#rba-status').textContent = `完成：成功 ${ok} / 共 ${res.length}　（请逐项核对，附件与验证码手动处理）`;
      e.target.disabled = false;
      toast(`已填 ${ok}/${res.length} 项`);
    };
    panel.querySelector('#rba-do-files').onclick = async (e) => {
      e.target.disabled = true;
      const res = await attachAllFiles();
      renderList(panel.querySelector('#rba-result'), res);
      panel.querySelector('#rba-status').textContent = `附件：成功 ${res.filter((r) => r.ok).length}/${res.length}`;
      e.target.disabled = false;
    };
    panel.querySelector('#rba-do-dump').onclick = () => {
      const ta = panel.querySelector('#rba-profile-json');
      ta.parentElement.open = true;
      ta.value = JSON.stringify(profile, null, 2);
      ta.select();
      toast('已展开档案');
    };
    panel.querySelector('#rba-save-profile').onclick = async () => {
      try {
        const p = JSON.parse(panel.querySelector('#rba-profile-json').value);
        await RBA.saveProfile(p);
        toast('档案已保存');
      } catch (e) { toast('JSON 格式错误：' + e.message); }
    };
    for (const slot of ['resume', 'transcript', 'cet']) {
      const inp = panel.querySelector('#rba-f-' + slot);
      inp.onchange = async () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        await RBA.saveFile(slot, f);
        toast(slot + ' 已保存本地：' + f.name);
      };
    }
  }

  /* ============ 8. 入口：检测到表单才注入按钮 ============ */
  function looksLikeForm() {
    const n = document.querySelectorAll('.form-item, .el-form-item, .ant-form-item').length;
    const inputs = document.querySelectorAll('input:not([type=hidden]),textarea').length;
    return n >= 3 || inputs >= 6;
  }

  function injectButton() {
    if (document.getElementById('rba-fill-btn')) return;
    ensureCss();
    const btn = document.createElement('button');
    btn.id = 'rba-fill-btn';
    btn.textContent = '一键填写';
    btn.onclick = openPanel;
    document.body.appendChild(btn);
  }

  RBA.initBeisen = function () {
    const tryInject = () => {
      if (looksLikeForm()) injectButton();
    };
    tryInject();
    // 表单可能是异步渲染 / 弹窗打开后才出现
    let n = 0;
    const t = setInterval(() => { tryInject(); if (++n > 40) clearInterval(t); }, 600);
    // 弹窗/切换页面时补一次
    document.addEventListener('click', () => setTimeout(tryInject, 500), true);
    RBA.log('beisen fill ready');
  };

  // 调试/自动化入口（也供本地 mock 测试用）
  RBA.fillWrap = fillWrap;
  RBA.fillTables = fillTables;
  RBA.attachAllFiles = attachAllFiles;
  RBA.openFillPanel = openPanel;
  RBA.collectRows = collectRows;
  RBA.DEFAULT_PROFILE = DEFAULT_PROFILE;

  RBA.initBeisen();
})();
