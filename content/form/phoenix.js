/**
 * phoenix.js —— 北森 phoenix 组件库驱动层（v1）
 * 职责：只做「读一个字段 / 写一个字段 / 回读校验」，不关心填什么。
 * 依赖：form-core.js（RBA.wait / RBA.fireClick / RBA.setNative / RBA.norm / RBA.visible）
 *
 * 支持的控件类型：
 *   text / textarea / select / radio / multi / date / region / upload / unknown
 *
 * 设计原则：
 *   1. 读：一律读「显示元素」而不是 input.value（phoenix 下拉真值在 __calcEle）
 *   2. 写：每个动作后立刻回读，读回不一致即判失败（杜绝假成功）
 *   3. 未知：不猜，返回 kind=unknown 交给上层列入「需人工」
 */
(function () {
  'use strict';
  const RBA = window.RBA || {};
  const norm = RBA.norm || ((s) => (s || '').replace(/\s+/g, ' ').trim());
  const wait = RBA.wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const vis =
    RBA.visible ||
    function (el) {
      return !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
    };

  // ---------- 选择器 ----------
  const SEL = {
    item: '.form-item',
    title: '.form-item__text',
    required: '.form-item__required',
    control: '.form-item__control',
    input: '.phoenix-input__input',
    textarea: 'textarea.phoenix-textarea__textarea, textarea',
    select: '.phoenix-select',
    selectCalc: '.phoenix-select__calcEle',
    selectPlaceHolder: '.phoenix-select__placeHolder',
    selectInput: '.phoenix-select__input',
    radioGroup: '.phoenix-radio-group',
    radio: '.phoenix-radio',
    radioText: '.phoenix-radio__radio-text',
    radioChecked: '.phoenix-radio--checked',
    upload: '.file-uploader__wrapper',
    uploadInput: 'input[type=file]',
    uploadImg: '.file-uploader__list-view img',
    // 下拉浮层
    option: 'li.phoenix-selectList__listItem',
    optionLabel: '.phoenix-selectList__singleLabel',
    // 日历浮层
    calendar: '.phoenix-calendar, .phoenix-date-picker, [class*=calendar]',
    // 地区级联浮层
    cascade: '[class*=cascader], [class*=region], [class*=area], [class*=city]',
  };

  const DATE_LABEL = /(日期|时间|年月|起止)/;
  const REGION_LABEL = /(籍贯|户口|户籍|现居住地|生源地|出生地)/;
  const MULTI_HINT = /(行业|城市|意向|方向|类别)/;

  // ---------- 可信输入队列 ----------
  // 合成事件对 phoenix 日期控件无效，需由上层用 CDP Input.insertText 兜底。
  // 这里只记录「该往哪写什么」，读取方：PHX.takeTrusted()
  const TRUSTED_QUEUE = [];

  // ---------- 基础 ----------
  function allItems() {
    return Array.from(document.querySelectorAll(SEL.item)).filter(vis);
  }

  function labelOf(item) {
    const t = item.querySelector(SEL.title);
    return t ? norm(t.textContent).replace(/^\*+/, '') : '';
  }

  function isRequired(item) {
    if (item.querySelector(SEL.required)) return true;
    const t = item.querySelector(SEL.title);
    return !!(t && /^\s*\*/.test(t.textContent || ''));
  }

  function ctrlOf(item) {
    return item.querySelector(SEL.control) || item;
  }

  // ---------- 字段定位（可信执行前现测坐标用） ----------
  // 说明：可信动作必须在「执行那一刻」重新定位元素并量坐标。
  //      批量扫描期量的坐标会因 scrollIntoView 全部落到视口中央 → 同一个字段被反复覆盖。
  function partIndexOf(item) {
    const parts = Array.from(document.querySelectorAll('.form-part')).filter(vis);
    return parts.indexOf(item.closest('.form-part'));
  }

  function ordInPart(item, label) {
    const p = item.closest('.form-part');
    if (!p) return 0;
    const same = Array.from(p.querySelectorAll(SEL.item)).filter((x) => vis(x) && labelOf(x) === label);
    return Math.max(0, same.indexOf(item));
  }

  // 记录锚点：一个 .form-part 里可能有 N 条记录（教育×N / 项目×N），
  // 每条记录以「记录名」字段作为锚点。绝不能用「第 N 个开始时间」定位 ——
  // 本页 5 个区块都有「开始时间」，序号一漂日期就写串（2026-11-07 实际踩过）。
  var RECORD_ANCHOR = /^(学校名称|单位名称|实践名称|项目名称|获奖项|技能名称)$/;

  function partItems(item) {
    const p = item.closest ? item.closest('.form-part') : null;
    if (!p) return [];
    return Array.from(p.querySelectorAll(SEL.item)).filter(vis);
  }

  function recIndexOf(item) {
    const its = partItems(item);
    const i = its.indexOf(item);
    if (i < 0) return -1;
    let rec = -1;
    for (let k = 0; k <= i; k++) if (RECORD_ANCHOR.test(labelOf(its[k]))) rec++;
    return rec;
  }

  function ordInRecord(item) {
    const its = partItems(item);
    const label = labelOf(item);
    const rec = recIndexOf(item);
    let n = 0;
    for (const x of its) {
      if (recIndexOf(x) !== rec || labelOf(x) !== label) continue;
      if (x === item) return n;
      n++;
    }
    return 0;
  }

  function jobOf(item, extra) {
    const label = labelOf(item);
    return Object.assign(
      { pi: partIndexOf(item), rec: recIndexOf(item), label, ord: ordInRecord(item) },
      extra || {}
    );
  }

  function resolveJob(job) {
    const parts = Array.from(document.querySelectorAll('.form-part')).filter(vis);
    const p = parts[job.pi];
    if (!p) return null;
    const its = Array.from(p.querySelectorAll(SEL.item)).filter(vis);
    const hasRec = typeof job.rec === 'number';
    const cands = its.filter((x) => labelOf(x) === job.label && (!hasRec || recIndexOf(x) === job.rec));
    return cands[job.ord] || cands[0] || null;
  }

  // phoenix 的「年月」控件：外观是 .phoenix-select，浮层却是 .phoenix-calendar-month-calendar（年/月两列）。
  // 与「日期」控件的区别：输入框带 --unText，且标签是「开始时间/结束时间」这类，不是「出生日期」。
  function isMonthBox(item) {
    if (/日期|生日/.test(labelOf(item))) return false;
    return !!item.querySelector('.phoenix-select__input--unText');
  }

  // 「至今」复选框：位于「结束时间」这一行的右侧，**不在 .form-item 内部**，
  // 所以 item.querySelector 永远找不到 —— 必须往上找到行/父容器再找 checkbox。
  function rowOf(item) {
    return item.closest('.form-row, .form-item-row') || item.parentElement || item;
  }

  function ongoingBoxOf(item) {
    const scopes = [rowOf(item), item.parentElement, item.closest('.form-part')];
    for (let i = 0; i < scopes.length; i++) {
      const s = scopes[i];
      if (!s) continue;
      const boxes = Array.from(s.querySelectorAll('input[type=checkbox]')).filter(vis);
      for (const b of boxes) {
        const t = norm(((b.closest('label') || b.parentElement || {}).textContent) || '');
        if (/至今/.test(t)) return b;
      }
      if (i === 0 && boxes.length === 1) return boxes[0];
    }
    return null;
  }

  function isOngoing(item) {
    const b = ongoingBoxOf(item);
    return !!(b && b.checked);
  }

  function monthPanel() {
    return Array.from(document.querySelectorAll('.phoenix-calendar-month-calendar')).filter(vis)[0] || null;
  }

  function monthInputOf(item) {
    return item.querySelector('.phoenix-select__input') || item.querySelector('input');
  }

  function fire(el) {
    if (!el) return;
    if (RBA.fireClick) RBA.fireClick(el);
    else el.click();
  }

  // ---------- 判型 ----------
  function kindOf(item) {
    const c = ctrlOf(item);
    const label = labelOf(item);
    if (c.querySelector(SEL.upload)) return 'upload';
    if (c.querySelector(SEL.radioGroup)) return 'radio';
    if (c.querySelector(SEL.select)) {
      const sel = c.querySelector(SEL.select);
      if (sel.classList.contains('phoenix-select--multi')) return 'multi';
      if (isMonthBox(item)) return 'month';
      if (MULTI_HINT.test(label) && item.querySelector('[class*=tag]')) return 'multi';
      if (DATE_LABEL.test(label)) return 'date';
      if (REGION_LABEL.test(label)) return 'region';
      return 'select';
    }
    if (c.querySelector(SEL.textarea)) return 'textarea';
    if (c.querySelector(SEL.input)) return 'text';
    return 'unknown';
  }

  // ---------- 读值 ----------
  function readCalc(item) {
    const el = item.querySelector(SEL.selectCalc);
    return el ? norm(el.textContent) : '';
  }

  function readValue(item, kind) {
    const c = ctrlOf(item);
    switch (kind) {
      case 'text':
      case 'textarea': {
        const el = c.querySelector(SEL.input) || c.querySelector(SEL.textarea);
        return el ? String(el.value || '').trim() : '';
      }
      case 'month': {
        if (isOngoing(item)) return '至今';
        const mv = readCalc(item) || String(((monthInputOf(item) || {}).value) || '').trim();
        if (!mv || /^请选择$/.test(mv)) return '';
        return mv;
      }
      case 'select':
      case 'date':
      case 'region':
      case 'multi': {
        const v = readCalc(item);
        // 「请选择」占位不算值
        if (/^请选择$/.test(v)) return '';
        return v;
      }
      case 'radio': {
        const checked = c.querySelector(SEL.radioChecked);
        if (!checked) return '';
        const t = checked.querySelector(SEL.radioText);
        return t ? norm(t.textContent) : '';
      }
      case 'upload': {
        const imgs = c.querySelectorAll(SEL.uploadImg);
        const list = c.querySelectorAll('.file-uploader__list-view > *');
        return imgs.length || list.length ? '已上传' : '';
      }
      default:
        return '';
    }
  }

  // ---------- 浮层 ----------
  function visibleOptions() {
    return Array.from(document.querySelectorAll(SEL.option)).filter(vis);
  }
  function optionText(li) {
    const l = li.querySelector(SEL.optionLabel);
    return norm(l ? l.textContent : li.textContent);
  }
  async function waitOptions(timeout = 3000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const os = visibleOptions();
      if (os.length) return os;
      await wait(80);
    }
    return [];
  }
  async function closePopups() {
    // phoenix 对 Escape 无响应，用「点击同一控件外侧空白」的 mousedown 关闭
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 2, clientY: 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 2, clientY: 2 }));
    document.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 2, clientY: 2 }));
    await wait(150);
  }

  function openSelect(item) {
    const sel = item.querySelector(SEL.select);
    if (!sel) return false;
    const target = sel.querySelector('.phoenix-select__switchArrow') || sel;
    if (RBA.fireClick) RBA.fireClick(target);
    else target.click();
    return true;
  }

  // 从候选项中挑出「值最接近」的一项
  // 表单选项与档案用词经常不一致（大学→本科、四级→CET-4 等），先过同义词表
  const ALIAS = {
    大学: ["本科", "大学本科"],
    本科: ["大学", "大学本科"],
    学士: ["学士学位"],
    四级: ["CET-4", "英语四级", "大学英语四级"],
    六级: ["CET-6", "英语六级"],
    英语四级: ["CET-4", "四级"],
    英语六级: ["CET-6", "六级"],
    CET4: ["CET-4", "四级"],
    男: ["男性", "男"],
    女: ["女性", "女"],
  };

  function bestMatch(list, want) {
    const w = norm(want);
    if (!w) return null;
    // 先试同义词
    const alts = ALIAS[w] || ALIAS[w.toUpperCase()] || [];
    for (const alt of alts) {
      const hit = bestMatchRaw(list, alt);
      if (hit) return hit;
    }
    return bestMatchRaw(list, w);
  }

  function bestMatchRaw(list, want) {
    const w = norm(want);
    if (!w) return null;
    let exact = null;
    let partial = null;
    for (const x of list) {
      const t = norm(typeof x === 'string' ? x : x.text);
      if (t === w) {
        exact = x;
        break;
      }
      if (!partial && (t.includes(w) || w.includes(t))) partial = x;
    }
    return exact || partial;
  }

  // ---------- 写值 ----------
  async function writeText(item, value) {
    const c = ctrlOf(item);
    const el = c.querySelector(SEL.input) || c.querySelector(SEL.textarea);
    if (!el) return { ok: false, reason: '找不到输入框' };
    if (RBA.setNative) RBA.setNative(el, value);
    else {
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await wait(80);
    const got = String(el.value || '').trim();
    return got === String(value).trim()
      ? { ok: true, got }
      : { ok: false, got, reason: `写入后被还原/${got}` };
  }

  async function writeSelect(item, value) {
    if (!visibleOptions().length) {
      openSelect(item);
    }
    let opts = await waitOptions(2500);
    if (!opts.length) {
      await closePopups();
      return { ok: false, reason: '下拉未展开（无选项）' };
    }
    const hit = bestMatch(
      opts.map((li) => ({ text: optionText(li), li })),
      value
    );
    if (!hit) {
      const sample = opts.slice(0, 6).map(optionText).join(' / ');
      await closePopups();
      return { ok: false, reason: `无匹配选项（现有: ${sample}…）` };
    }
    if (RBA.fireClick) RBA.fireClick(hit.li);
    else hit.li.click();
    await wait(300);
    const got = readCalc(item).replace(/^请选择$/, '');
    if (norm(got).includes(norm(value)) || norm(value).includes(norm(got).slice(0, 4)))
      return { ok: true, got };
    return { ok: false, got, reason: `回读不一致（${got || '空'}）` };
  }

  async function writeRadio(item, value) {
    const c = ctrlOf(item);
    const radios = Array.from(c.querySelectorAll(SEL.radio)).filter(vis);
    const list = radios.map((r) => {
      const t = r.querySelector(SEL.radioText);
      return { text: norm(t ? t.textContent : r.textContent), el: r };
    });
    const hit = bestMatch(list, value);
    if (!hit) {
      return { ok: false, reason: `无匹配单选（现有: ${list.map((x) => x.text).join('/')}）` };
    }
    if (RBA.fireClick) RBA.fireClick(hit.el);
    else hit.el.click();
    await wait(200);
    const got = readValue(item, 'radio');
    return norm(got) === norm(hit.text)
      ? { ok: true, got }
      : { ok: false, got, reason: `回读不一致（${got || '空'}）` };
  }

  // ---------- 日期（phoenix 日历 = rc-calendar 风格） ----------
  // 每次操作都重新取面板：phoenix 在切年/切月时会重建整个 panel 节点，
  // 缓存引用会变成游离节点（这是 v3 报「找不到格子」的真正原因）。
  async function writeDate(item, value) {
    const m = String(value).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
    if (!m) return { ok: false, reason: `日期格式无法解析: ${value}` };
    const iso = `${m[1]}-${String(parseInt(m[2], 10)).padStart(2, "0")}-${String(parseInt(m[3], 10)).padStart(2, "0")}`;

    // phoenix 日期：合成事件既开不了日历、也会把值写错（2004-10-01 → 2004-01-10）。
    // 做法：把「可见输入框」的坐标交给可信执行器 —— 点一下（面板自己会开）→ 全选清空 → 键入 → 回车。
    const box = item.querySelector(".phoenix-select__input") || item.querySelector(".phoenix-calendar-input") || item.querySelector("input");
    if (!box) return { ok: false, reason: "找不到日期输入框" };
    const r = await rectOf(box);
    if (!r) return { ok: false, reason: "日期输入框不可见" };
    return {
      ok: false,
      needTrusted: true,
      action: "type",
      enter: true,
      text: iso,
      xy: r,
      job: jobOf(item, { action: "type", value: iso }),
      reason: "phoenix 日期需要可信键入",
    };
  }

  // ---------- 月份（phoenix 年月下拉） ----------
  // 浮层打开必须可信点击；浮层内「选年 → 选月」合成点击有效（实测可写入 2023-09）。
  async function commitMonthPanel(panel, Y, M) {
    const ySel = Array.from(panel.querySelectorAll('.phoenix-calendar-year-select')).filter(vis)[0];
    const curYear = ySel ? norm(ySel.textContent) : '';
    if (curYear !== Y + '年') {
      if (ySel) {
        fire(ySel);
        await wait(450);
      }
      const yc = Array.from(panel.querySelectorAll('*')).filter(
        (e) => vis(e) && e.children.length === 0 && norm(e.textContent) === String(Y)
      );
      if (!yc.length) return '年份格子未找到(' + curYear + ')';
      fire(yc[0]);
      await wait(500);
    }
    const mSel = Array.from(panel.querySelectorAll('.phoenix-calendar-month-select')).filter(vis)[0];
    if (mSel) {
      fire(mSel);
      await wait(450);
    }
    const mc = Array.from(panel.querySelectorAll('*')).filter(
      (e) => vis(e) && e.children.length === 0 && /^\d{1,2}月$/.test(norm(e.textContent))
    );
    const t = mc.find((e) => norm(e.textContent) === M + '月');
    if (!t) return '月份格子未找到';
    fire(t);
    await wait(600);
    return 'ok';
  }

  async function writeMonth(item, value) {
    const raw = String(value == null ? '' : value).trim();
    // ① 「至今」→ 勾上复选框（复选框不在 form-item 内，需可信点击）
    if (/^(至今|现在|今|present|now)$/i.test(raw)) {
      const box = ongoingBoxOf(item);
      if (!box) return { ok: false, reason: '未找到「至今」复选框' };
      if (box.checked) return { ok: true, got: '至今', how: '已是至今' };
      const r = await rectOf(box.closest('label') || box);
      if (!r) return { ok: false, reason: '「至今」不可见' };
      return {
        ok: false, needTrusted: true, action: 'ongoing', value: '至今', xy: r,
        job: jobOf(item, { action: 'ongoing', value: '至今', kind: 'click', text: '' }),
        reason: '「至今」复选框需要可信点击',
      };
    }
    // ② 空值 → 取消「至今」（若勾着）
    if (!raw) {
      const box0 = ongoingBoxOf(item);
      if (box0 && box0.checked) {
        const r0 = await rectOf(box0.closest('label') || box0);
        if (r0) return {
          ok: false, needTrusted: true, action: 'ongoing', value: '', xy: r0,
          job: jobOf(item, { action: 'ongoing', value: '', kind: 'click', text: '' }),
          reason: '取消「至今」需要可信点击',
        };
      }
      return { ok: true, got: '', how: '空值无需处理' };
    }
    // ③ 已勾「至今」但要填具体月份 → 先取消勾选
    if (isOngoing(item)) {
      const box1 = ongoingBoxOf(item);
      const r1 = box1 ? await rectOf(box1.closest('label') || box1) : null;
      if (r1) return {
        ok: false, needTrusted: true, action: 'ongoing', value: '', xy: r1,
        job: jobOf(item, { action: 'ongoing', value: '', kind: 'click', text: '' }),
        reason: '需先取消「至今」再填月份',
      };
    }
    const m = String(raw).match(/(\d{4})\D+(\d{1,2})/);
    if (!m) return { ok: false, reason: '月份格式无法解析: ' + value };
    const Y = parseInt(m[1], 10);
    const M = parseInt(m[2], 10);
    const want = Y + '-' + String(M).padStart(2, '0');
    const inp = monthInputOf(item);
    if (inp && String(inp.value || '').trim() === want) return { ok: true, got: want, how: '已是目标值' };
    const panel = monthPanel();
    if (panel) {
      await commitMonthPanel(panel, Y, M);
      const got = String((monthInputOf(item) || {}).value || '').trim();
      if (got === want) return { ok: true, got, how: '面板' };
      return { ok: false, got, reason: '面板选择后回读 ' + (got || '空') };
    }
    const r = await rectOf(item.querySelector(SEL.select) || inp || item);
    if (!r) return { ok: false, reason: '月份控件不可见' };
    return {
      ok: false,
      needTrusted: true,
      action: 'openMonth',
      value: want,
      xy: r,
      job: jobOf(item, { action: 'openMonth', value: want, kind: 'click', text: '' }),
      reason: '月份浮层需要可信点击展开',
    };
  }

  // 可信点击「展开」之后，由上层回调用它完成「选年 → 选月」
  async function commitMonth(job, value) {
    const item = resolveJob(job);
    const m = String(value || (job && job.value) || '').match(/(\d{4})\D+(\d{1,2})/);
    if (!item || !m) return { ok: false, reason: 'commitMonth 参数不足' };
    const Y = parseInt(m[1], 10);
    const M = parseInt(m[2], 10);
    const want = Y + '-' + String(M).padStart(2, '0');
    const panel = monthPanel();
    if (!panel) return { ok: false, reason: '月份浮层未出现' };
    const why = await commitMonthPanel(panel, Y, M);
    await wait(200);
    const got = String((monthInputOf(item) || {}).value || '').trim();
    if (got === want) return { ok: true, got };
    return { ok: false, got, reason: why + '，回读 ' + (got || '空') };
  }

  // 可信动作执行前调用：按 job 重新定位 + 滚动 + 量坐标
  async function jobRect(job) {
    const item = resolveJob(job);
    if (!item) return null;
    if (job.action === 'ongoing') {
      const box = ongoingBoxOf(item);
      if (!box) return null;
      return await rectOf(box.closest('label') || box);
    }
    if (job.action === 'regionConfirm') {
      const btn = panelButton(areaPanelRoot(), '确定');
      return btn ? await rectOf(btn) : null;
    }
    if (job.action === 'regionOpen') {
      const sel = item.querySelector(SEL.select) || item;
      return await rectOf(sel.querySelector('.phoenix-select__switchArrow') || sel);
    }
    if (job.action === 'openMonth') {
      const sel = item.querySelector(SEL.select) || monthInputOf(item) || item;
      return await rectOf(sel);
    }
    if (job.action === 'type') {
      const el = item.querySelector('.phoenix-calendar-input') || monthInputOf(item) || item;
      return await rectOf(el);
    }
    const sel = item.querySelector(SEL.select) || item;
    return await rectOf(sel.querySelector('.phoenix-select__switchArrow') || sel);
  }

  // 可信操作要坐标：先把元素滚进视口再量（批量填表时页面会因聚焦反复滚动）
  async function rectOf(el) {
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    await new Promise((r) => setTimeout(r, 260));
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height) return null;
    return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
  }

  function areaPanelRoot() {
    const a = Array.from(document.querySelectorAll('.area-selector-container')).filter(vis)[0];
    if (!a) return null;
    return a.closest('.common-unmodeled-layer') || a.closest('[class*=layer]') || a.parentElement;
  }
  function panelButton(root, text) {
    if (!root) return null;
    const btns = Array.from(root.querySelectorAll('button, .phoenix-button, [class*=btn]')).filter(
      (b) => vis(b) && b.textContent.trim() === text
    );
    return btns[btns.length - 1] || null;
  }
  // 结构：.area-data-container > .left-container > .area-item-container > .area-item-name
  //         > span.area-text-label + span.icon-container(svg.area-icon-RadioChecked/Unchecked)
  // ---------- 地区级联（籍贯 / 户口所在地 / 现居住地 / 生源地） ----------
  // 真实交互（公开实现基于通用表单结构验证）：
  //   展开   → 必须「可信点击」（合成点击打不开浮层）
  //   下钻   → 必须点 chevron（svg.area-icon-right），点名称只选中不下钻
  //   末级   → 点 .icon-container svg 单选圈才算选中（「已选地区 1/1」）
  //   确定   → 是 div，必须「可信点击」
  //   回读   → 一般只回填末级节点名称（不是全路径）
  const REGION_SUFFIX = /(维吾尔自治区|壮族自治区|回族自治区|特别行政区|自治区|自治州|自治县|地区|省|市|盟|县|区)$/;

  // phoenix 的校验/floating 状态要「有人碰过」才算数：填完值后补一次 focus→input→change→blur，
  // 否则页面看着有值、必填校验仍判空（实测：把值写进去但红字还在）。
  function wakeControl(item) {
    try {
      const el = item.querySelector('input:not([type=file]), textarea, .phoenix-input__input, .phoenix-select__input');
      const box = item.querySelector('.phoenix-select, .phoenix-input, .phoenix-radio-group') || (el && el.parentElement);
      if (!el && !box) return;
      const fire = (node, type, opts) => {
        if (!node) return;
        try { node.dispatchEvent(new MouseEvent(type, Object.assign({ bubbles: true, cancelable: true, view: window }, opts || {}))); } catch (e) {}
      };
      if (box) { fire(box, 'mouseenter'); fire(box, 'mouseover'); }
      if (el) {
        try { el.focus(); } catch (e) {}
        fire(el, 'pointerdown'); fire(el, 'mousedown'); fire(el, 'pointerup'); fire(el, 'mouseup');
        fire(el, 'click');
      }
      if (box) fire(box, 'click');
      if (el) {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        // phoenix 的 model 有时要再走一遍 Vue 的 update 钩子
        try {
          let inst = el.__vueParentComponent;
          for (let k = 0; k < 4 && inst; k++, inst = inst.parent) {
            const p = inst.props || {};
            if (typeof p['onUpdate:modelValue'] === 'function') { p['onUpdate:modelValue'](el.value); break; }
            if (typeof p.onChange === 'function') { p.onChange(el.value); break; }
          }
        } catch (e) {}
        el.dispatchEvent(new Event('blur', { bubbles: true }));
        el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        try { el.blur(); } catch (e) {}
      }
    } catch (e) {}
  }

  function bareRegion(v) {
    return norm(v).replace(REGION_SUFFIX, '');
  }

  function regionNames() {
    return Array.from(document.querySelectorAll('.area-item-name')).filter(vis);
  }

  function regionText(n) {
    const t = n.querySelector('.area-text-label');
    return norm(t ? t.textContent : n.textContent);
  }

  function regionSelected() {
    const m = norm(document.body.innerText).match(/已选地区\s*(\d+)\s*\/\s*(\d+)/);
    return m ? { picked: parseInt(m[1], 10), total: parseInt(m[2], 10) } : null;
  }

  function findRegionLevel(want) {
    const list = regionNames();
    const w = norm(want);
    const b = bareRegion(w);
    let hit = list.find((n) => regionText(n) === w);
    if (!hit) hit = list.find((n) => bareRegion(regionText(n)) === b);
    if (!hit) hit = list.find((n) => b && regionText(n).includes(b));
    if (!hit) hit = list.find((n) => b && b.includes(bareRegion(regionText(n))) && bareRegion(regionText(n)).length >= 2);
    return { hit, list };
  }

  function segsOf(v) {
    return (Array.isArray(v) ? v : String(v || '').split(/[\s,/、]+/)).filter(Boolean).map((x) => String(x).trim());
  }

  // 逐级下钻 + 末级选中（浮层内部合成点击有效）
  async function drillRegion(segments) {
    const segs = segsOf(segments);
    if (!segs.length) return { ok: false, reason: '地区路径为空' };
    for (let i = 0; i < segs.length; i++) {
      let { hit, list } = findRegionLevel(segs[i]);
      if (!hit) {
        await wait(400); // phoenix 展开后列表是异步填的
        ({ hit, list } = findRegionLevel(segs[i]));
      }
      if (!hit) {
        // 树比传进来的路径浅：已经选过的层级算数，能填几级填几级
        if (i > 0) {
          const sel = regionSelected();
          return { ok: true, picked: sel ? sel.picked : null, partial: true, stoppedAt: i };
        }
        const sample = list.slice(0, 10).map(regionText).join(' / ');
        return { ok: false, reason: `第${i + 1}级未找到「${segs[i]}」（现有 ${sample || '空'}）` };
      }
      const isLast = i === segs.length - 1;
      const chev = hit.querySelector('svg.area-icon-right');
      if (!chev && !isLast) {
        // 当前已是叶子，后面的层级不存在：选中它并停止
        const circle = hit.querySelector('.icon-container svg') || hit.querySelector('svg');
        fire(circle || hit);
        await wait(400);
        const sel = regionSelected();
        return { ok: true, picked: sel ? sel.picked : null, partial: true, stoppedAt: i };
      }
      if (chev && !isLast) {
        fire(chev);
        await wait(500);
      } else {
        const circle = hit.querySelector('.icon-container svg') || hit.querySelector('svg');
        fire(circle || hit);
        await wait(400);
        const cnt = regionSelected();
        if (cnt && cnt.picked < 1) {
          fire(hit.querySelector('.area-text-label') || hit);
          await wait(300);
        }
      }
    }
    const cnt = regionSelected();
    return { ok: true, picked: cnt ? cnt.picked : null };
  }

  async function writeRegion(item, segments) {
    const segs = segsOf(segments);
    const leaf = segs[segs.length - 1] || '';
    const sel = item.querySelector(SEL.select) || item;
    const inp = item.querySelector('.phoenix-select__input');

    const cur = norm(inp ? inp.value : '') || readCalc(item);
    if (leaf && cur && (norm(cur) === norm(leaf) || cur.includes(bareRegion(leaf)))) {
      return { ok: true, got: cur, how: '已是目标值' };
    }

    // 浮层如果停在上一次的状态 → 先「取消」重开
    if (regionNames().length) {
      const cancel = panelButton(areaPanelRoot(), '取消');
      if (cancel) {
        fire(cancel);
        await wait(450);
      }
    }

    if (!regionNames().length) {
      const r = await rectOf(sel.querySelector('.phoenix-select__switchArrow') || sel);
      if (!r) return { ok: false, reason: '地区控件不可见' };
      return {
        ok: false,
        needTrusted: true,
        action: 'regionOpen',
        value: segs,
        xy: r,
        job: jobOf(item, { action: 'regionOpen', value: segs, kind: 'click', text: '' }),
        reason: '地区浮层需要可信点击展开',
      };
    }
    // 已经开着（例如上一字段留下的）→ 直接下钻
    return await finishRegion({ pi: partIndexOf(item), label: labelOf(item), ord: ordInPart(item, labelOf(item)), value: segs });
  }

  // 展开之后调用：下钻 → 请求可信点击「确定」
  async function finishRegion(job) {
    const segs = segsOf(job.value);
    const d = await drillRegion(segs);
    if (!d.ok) return d;
    const btn = panelButton(areaPanelRoot(), '确定');
    if (!btn) return { ok: false, reason: '浮层内找不到「确定」' };
    const r = await rectOf(btn);
    if (!r) return { ok: false, reason: '「确定」不可见' };
    const item = resolveJob(job);
    const base = item ? jobOf(item, {}) : { pi: job.pi, label: job.label, ord: job.ord };
    return {
      ok: false,
      needTrusted: true,
      action: 'regionConfirm',
      value: segs,
      xy: r,
      job: Object.assign(base, { action: 'regionConfirm', value: segs, kind: 'click', text: '' }),
      reason: '地区「确定」需要可信点击',
    };
  }

  // 点完「确定」后回读（只回填末级）
  async function commitRegion(job) {
    const item = resolveJob(job);
    if (!item) return { ok: false, reason: 'commitRegion 找不到字段' };
    const segs = segsOf(job.value);
    const leaf = segs[segs.length - 1] || '';
    await wait(250);
    const inp = item.querySelector('.phoenix-select__input');
    const got = norm(inp ? inp.value : '') || readCalc(item);
    if (got && (got === norm(leaf) || got.includes(bareRegion(leaf)) || bareRegion(got) === bareRegion(leaf))) {
      return { ok: true, got };
    }
    return { ok: false, got, reason: '回读 ' + (got || '空') };
  }

  // ---------- 多选 ----------
  async function writeMulti(item, values) {
    const want = Array.isArray(values) ? values : String(values).split(/[,，、;；/]/).map((s) => s.trim()).filter(Boolean);
    if (!want.length) return { ok: false, reason: '多选值为空' };
    openSelect(item);
    let opts = await waitOptions(2500);
    if (!opts.length) {
      await closePopups();
      return { ok: false, reason: '多选浮层未展开' };
    }
    const picked = [];
    for (const v of want) {
      const list = visibleOptions();
      const hit = bestMatch(
        list.map((li) => ({ text: optionText(li), li })),
        v
      );
      if (hit) {
        if (RBA.fireClick) RBA.fireClick(hit.li);
        else hit.li.click();
        picked.push(v);
        await wait(200);
      }
    }
    const confirm = Array.from(document.querySelectorAll('button, .phoenix-button')).filter(
      (b) => vis(b) && /^(确定|确认|完成)$/.test(norm(b.textContent))
    )[0];
    if (confirm) {
      if (RBA.fireClick) RBA.fireClick(confirm);
      else confirm.click();
      await wait(250);
    }
    const got = readCalc(item);
    return { ok: picked.length > 0, got, reason: picked.length < want.length ? `只选中 ${picked.length}/${want.length}` : '' };
  }

  // ---------- 附件 ----------
  async function writeUpload(item, file) {
    const inp = item.querySelector(SEL.uploadInput);
    if (!inp) return { ok: false, reason: '找不到文件输入框' };
    if (!file) return { ok: false, reason: '没有可用文件' };
    if (RBA.attachFile) RBA.attachFile(inp, file);
    else {
      const dt = new DataTransfer();
      dt.items.add(file);
      inp.files = dt.files;
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    }
    // 等待异步上传（loading 消失 + 出现缩略图/文件名）
    const t0 = Date.now();
    while (Date.now() - t0 < 20000) {
      await wait(400);
      const imgs = item.querySelectorAll(SEL.uploadImg);
      const names = Array.from(item.querySelectorAll('.file-uploader__list-view *')).filter(
        (e) => vis(e) && norm(e.textContent).length > 3
      );
      if (imgs.length || names.length) return { ok: true, got: '已上传' };
    }
    return { ok: false, reason: '上传超时（20s 未出现文件）' };
  }

  // ---------- 统一写 ----------
  async function write(item, value, kind) {
    const r = await writeNoWake(item, value, kind);
    if (r && r.ok) wakeControl(item);
    return r;
  }

  async function writeNoWake(item, value, kind) {
    const k = kind || kindOf(item);
    const res = await writeInner(item, value, k);
    if (res && res.needTrusted) {
      if (res.job) {
        // 新路径：job 只记「哪个字段、要做什么」，坐标等到执行前再量（见 jobRect）
        TRUSTED_QUEUE.push(Object.assign({ label: labelOf(item), kind: k, text: String(value) }, res.job));
      } else {
        const cal = Array.from(document.querySelectorAll('.phoenix-calendar-input')).filter(vis)[0];
        const anchor = cal || item.querySelector(SEL.select);
        if (anchor) {
          const r = anchor.getBoundingClientRect();
          const job = {
            x: Math.round(r.left + r.width / 2),
            y: Math.round(r.top + r.height / 2),
            text: String(value),
            label: labelOf(item),
            kind: k,
          };
          res.xy = { x: job.x, y: job.y };
          TRUSTED_QUEUE.push(job);
        }
      }
    }
    return res;
  }

  async function writeInner(item, value, k) {
    try {
      switch (k) {
        case 'text':
        case 'textarea':
          return await writeText(item, value);
        case 'select':
          return await writeSelect(item, value);
        case 'radio':
          return await writeRadio(item, value);
        case 'date':
          // 同一份档案里「出生日期」是日历，「开始时间/结束时间」是年月下拉 → 按控件实际形态分派
          return isMonthBox(item) ? await writeMonth(item, value) : await writeDate(item, value);
        case 'month':
          return await writeMonth(item, value);
        case 'region':
          return await writeRegion(item, value);
        case 'multi':
          return await writeMulti(item, value);
        case 'upload':
          return await writeUpload(item, value);
        default:
          return { ok: false, reason: '未知控件类型' };
      }
    } catch (e) {
      try {
        await closePopups();
      } catch (_) {}
      return { ok: false, reason: '写入异常: ' + ((e && e.message) || e) };
    }
  }

  // ---------- 暴露 ----------
  window.PHX = {
    SEL,
    allItems,
    labelOf,
    isRequired,
    kindOf,
    readValue,
    write,
    writeText,
    writeSelect,
    writeRadio,
    writeDate,
    writeMonth,
    writeRegion,
    drillRegion,
    finishRegion,
    commitRegion,
    commitMonth,
    commitMonthPanel,
    monthPanel,
    jobOf,
    resolveJob,
    jobRect,
    isMonthBox,
    ongoingBoxOf,
    isOngoing,
    resolveJob,
    jobOf,
    labelOf,
    writeMulti,
    writeUpload,
    openSelect,
    closePopups,
    visibleOptions,
    optionText,
    bestMatch,
    /** 取出并清空「需要 CDP 可信输入」的队列 */
    takeTrusted() {
      const q = TRUSTED_QUEUE.splice(0, TRUSTED_QUEUE.length);
      return q;
    },
    restoreTrusted(jobs) {
      (jobs || []).forEach((j) => TRUSTED_QUEUE.push(j));
    },
    peekTrusted() {
      return TRUSTED_QUEUE.slice();
    },
    /** 扫描整页：返回字段清单 */
    scan() {
      return allItems().map((item, idx) => {
        const kind = kindOf(item);
        return {
          idx,
          label: labelOf(item),
          required: isRequired(item),
          kind,
          value: readValue(item, kind),
          el: item,
        };
      });
    },
  };
  if (RBA.log) RBA.log('phoenix.js loaded');
})();
