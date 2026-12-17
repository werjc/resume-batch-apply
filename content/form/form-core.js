/**
 * 网申表单填充核心（北森 zhiye.com / ant-design / Element Plus 通吃）
 *
 * 设计原则
 *  1) 先快路径：页面内原生 setter + input/change + React fiber / Vue 实例触发，立即回读校验
 *  2) 快路径失败再慢路径：对自定义下拉/树形/日期，走「点开 → 选项文本匹配 → 点击 → 回读」
 *  3) 每个字段都返回 {ok, how, detail}，由上层汇总成核对清单；**永不点提交**
 *
 * 不依赖 content.js / content.js 的任何全局，可单独在 zhiye 页面加载。
 */
(function () {
  'use strict';
  if (window.RBA) return;

  const RBA = {};
  window.RBA = RBA;

  /* ---------------- 基础工具 ---------------- */

  RBA.wait = (ms) => new Promise((r) => setTimeout(r, ms));

  RBA.waitFor = async function (fn, timeout = 3000, interval = 80) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try {
        const v = fn();
        if (v) return v;
      } catch (e) { /* ignore */ }
      await RBA.wait(interval);
    }
    return null;
  };

  RBA.visible = function (el) {
    if (!el || !el.isConnected) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  RBA.text = (el) => (el ? (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() : '');

  RBA.norm = function (s) {
    return String(s || '')
      .replace(/[*＊:：\s\u00a0]/g, '')
      .replace(/[（(]\s*(必填|选填)\s*[)）]/g, '')
      .trim()
      .toLowerCase();
  };

  RBA.log = (...a) => console.log('[RBA-填表]', ...a);

  /* ---------------- 点击（尽量触发框架真实处理） ---------------- */

  RBA.fireClick = function (el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const base = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window };
    try {
      el.dispatchEvent(new PointerEvent('pointerdown', { ...base, pointerId: 1, isPrimary: true }));
      el.dispatchEvent(new MouseEvent('mousedown', base));
      el.dispatchEvent(new PointerEvent('pointerup', { ...base, pointerId: 1, isPrimary: true }));
      el.dispatchEvent(new MouseEvent('mouseup', base));
      el.dispatchEvent(new MouseEvent('click', base));
      return true;
    } catch (e) {
      try { el.click(); return true; } catch (e2) { return false; }
    }
  };

  /* ---------------- 文本输入（React / Vue 受控组件） ---------------- */

  RBA.setNative = function (el, value) {
    if (!el) return false;
    const tag = el.tagName;
    const proto = tag === 'TEXTAREA' ? HTMLTextAreaElement.prototype
      : tag === 'INPUT' ? HTMLInputElement.prototype : null;
    const prev = el.value;
    if (proto) {
      const setter = Object.getOwnPropertyDescriptor(proto, 'value');
      try { setter.set.call(el, value); } catch (e) { el.value = value; }
    } else {
      el.value = value;
    }
    try { el._valueTracker && el._valueTracker.setValue(prev || ''); } catch (e) {}

    el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, composed: true, inputType: 'insertText', data: String(value).slice(0, 1) }));
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, composed: true, data: String(value) }));

    // React：手工调 onChange/onInput（受控组件靠这个同步 state）
    try {
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance'));
      if (key && el[key]) {
        let fiber = el[key];
        for (let d = 0; d < 6 && fiber; d++) {
          const props = fiber.memoizedProps || fiber.pendingProps || {};
          if (typeof props.onChange === 'function') { props.onChange({ target: el, currentTarget: el }); break; }
          if (typeof props.onInput === 'function') { props.onInput({ target: el, currentTarget: el }); }
          fiber = fiber.return || fiber._owner;
        }
      }
    } catch (e) {}

    // Vue 3：直接改 setupState / ctx 上的绑定值
    try {
      const vk = Object.keys(el).find((k) => k.startsWith('__vueParentComponent') || k.startsWith('__vue__'));
      if (vk && el[vk]) {
        const vnode = el[vk];
        const props = vnode.props || {};
        if (typeof props['onUpdate:modelValue'] === 'function') props['onUpdate:modelValue'](value);
        else if (typeof props.onInput === 'function') props.onInput({ target: el });
      }
    } catch (e) {}

    return el.value === String(value) || RBA.text(el).includes(String(value));
  };

  /** 焦点 + 逐字输入（对 el-input-number / readonly 解除后有效） */
  RBA.typeInto = async function (el, value) {
    if (!el) return false;
    RBA.fireClick(el);
    try { el.focus(); } catch (e) {}
    await RBA.wait(40);
    try {
      const ro = el.getAttribute && el.getAttribute('readonly');
      if (ro !== null) el.removeAttribute('readonly');
    } catch (e) {}
    // 清空
    try {
      el.select && el.select();
      document.execCommand && document.execCommand('selectAll', false, null);
      document.execCommand && document.execCommand('delete', false, null);
    } catch (e) { RBA.setNative(el, ''); }
    RBA.setNative(el, String(value));
    await RBA.wait(50);
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
    await RBA.wait(60);
    try { el.blur(); } catch (e) {}
    try { el.setAttribute('readonly', 'readonly'); } catch (e) {}
    return true;
  };

  /* ---------------- 表单行 / 字段标签 ---------------- */

  const ROW_SEL = [
    '.form-item',                    // 北森 phoenix
    '.el-form-item',                 // Element Plus
    '.ant-form-item',                // ant-design
    '.phoenix-form-item',
    '.ant-row',                      // 兜底
    '[class*="form-item"]',
    '[class*="field"]'
  ].join(',');

  RBA.findRow = function (el) {
    let row = null;
    try { row = el.closest(ROW_SEL); } catch (e) {}
    if (!row) {
      let p = el.parentElement;
      for (let i = 0; i < 4 && p; i++, p = p.parentElement) {
        if (p.querySelectorAll('input,textarea,select').length <= 4) { row = p; break; }
      }
    }
    return row || el.parentElement;
  };

  const LABEL_SEL = [
    '.form-item__text',
    '.form-item__title',
    '.el-form-item__label',
    '.ant-form-item-label',
    'label',
    '[class*="label"]'
  ].join(',');

  RBA.rowLabel = function (el) {
    // 1) label[for]
    if (el.id) {
      try {
        const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (l && RBA.text(l)) return RBA.text(l);
      } catch (e) {}
    }
    const row = el.closest(ROW_SEL) || RBA.findRow(el);
    if (row) {
      const lab = row.querySelector(LABEL_SEL);
      let t = RBA.text(lab);
      if (!t) {
        // 有些行把标题放在第一个子 div
        const first = row.children && row.children[0];
        if (first && first !== el && !first.querySelector('input,textarea,select')) t = RBA.text(first);
      }
      if (t && t.length <= 30) return t;
    }
    if (el.getAttribute && el.getAttribute('aria-label')) return el.getAttribute('aria-label');
    if (el.placeholder && !/^(请输入|请选择|select|input)/i.test(el.placeholder)) return el.placeholder;
    if (el.name) return el.name;
    return '';
  };

  /** 该行里「可交互的控件」清单 */
  RBA.controlsIn = function (row) {
    if (!row) return { texts: [], textareas: [], nativeSelects: [], triggers: [], radios: [], checks: [], files: [] };
    const q = (s) => Array.from(row.querySelectorAll(s)).filter(RBA.visible);
    const texts = q('input:not([type=file]):not([type=radio]):not([type=checkbox]):not([type=hidden])');
    return {
      texts,
      textareas: q('textarea'),
      nativeSelects: q('select'),
      triggers: [
        ...q('.ant-select'), ...q('.el-select'), ...q('.ant-picker'), ...q('.el-date-editor'),
        ...q('.ant-tree-select'), ...q('.phoenix-select'), ...q('[class*="select"]'), ...q('[class*="picker"]'),
        ...q('[role="combobox"]')
      ],
      radios: q('input[type=radio]').concat(q('.ant-radio-wrapper, .el-radio')),
      checks: q('input[type=checkbox]').concat(q('.ant-checkbox-wrapper, .el-checkbox')),
      files: q('input[type=file]')
    };
  };

  /* ---------------- 下拉 / 树形 / 日期 ---------------- */

  RBA.popovers = function () {
    const sel = [
      '.ant-select-dropdown:not(.ant-select-dropdown-hidden)',
      '.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)',
      '.ant-cascader-dropdown:not(.ant-cascader-dropdown-hidden)',
      '.el-select-dropdown:not([style*="display: none"])',
      '.el-picker-panel',
      '.el-popper[aria-hidden="false"]',
      '.phoenix-select__content',
      '.phoenix-select-dropdown',
      '[class*="select-dropdown"]',
      '[class*="popper"]'
    ].join(',');
    return Array.from(document.querySelectorAll(sel)).filter(RBA.visible);
  };

  RBA.pickOption = async function (value, opts = {}) {
    const want = RBA.norm(value);
    const timeout = opts.timeout || 2500;
    const pop = await RBA.waitFor(() => {
      const list = RBA.popovers();
      return list.length ? list[list.length - 1] : null;
    }, timeout);
    if (!pop) return { ok: false, detail: '下拉面板未出现' };

    const nodes = Array.from(pop.querySelectorAll(
      '.ant-select-item-option, .ant-select-dropdown-menu-item, .el-select-dropdown__item, li, [role="option"]'
    )).filter(RBA.visible);
    if (!nodes.length) return { ok: false, detail: '下拉无选项' };

    const cands = nodes.map((n) => ({ node: n, t: RBA.norm(n.innerText || n.textContent) }));
    let hit = cands.find((c) => c.t === want)
      || cands.find((c) => c.t.startsWith(want) || want.startsWith(c.t))
      || cands.find((c) => c.t.includes(want) || want.includes(c.t));
    if (!hit && opts.fuzzy !== false) {
      hit = cands.find((c) => c.t && want && (c.t[0] === want[0] || c.t.slice(0, 2) === want.slice(0, 2)));
    }
    if (!hit) return { ok: false, detail: '选项未匹配: ' + cands.slice(0, 6).map((c) => c.t).join('|') };

    hit.node.scrollIntoView({ block: 'nearest' });
    RBA.fireClick(hit.node);
    await RBA.wait(180);
    return { ok: true, detail: RBA.text(hit.node) };
  };

  /** 树形选择（籍贯/民族等）：按层级路径点开 */
  RBA.pickTreePath = async function (segments, trigger) {
    const list = Array.isArray(segments) ? segments : [segments];
    const mode = list.length;
    for (let i = 0; i < mode; i++) {
      if (trigger && !RBA.popovers().length) { RBA.fireClick(trigger); await RBA.wait(260); }
      const want = RBA.norm(list[i]);
      const node = await RBA.waitFor(() => {
        const pops = RBA.popovers();
        const pop = pops[pops.length - 1];
        if (!pop) return null;
        const nodes = Array.from(pop.querySelectorAll(
          '.ant-select-tree-node-content-wrapper, .ant-select-tree-title, .el-tree-node__label, .el-tree-node__content, [role="treeitem"], li'
        )).filter(RBA.visible);
        const cands = nodes.map((n) => ({ n, t: RBA.norm(RBA.text(n)) }));
        return cands.find((c) => c.t === want)
          || cands.find((c) => c.t && c.t.includes(want))
          || null;
      }, 2500);
      if (!node) return { ok: false, detail: '树节点未找到: ' + list[i] };
      // 展开箭头（如果是父节点且需要继续）
      if (i < mode - 1) {
        const treenode = node.n.closest('.ant-select-tree-treenode, .el-tree-node, [role="treeitem"], li') || node.n.parentElement;
        const sw = treenode && treenode.querySelector('.ant-select-tree-switcher, .el-tree-node__expand-icon');
        if (sw) { RBA.fireClick(sw); await RBA.wait(260); }
        else { RBA.fireClick(node.n); await RBA.wait(260); }
      } else {
        RBA.fireClick(node.n);
        await RBA.wait(220);
        return { ok: true, detail: RBA.text(node.n) };
      }
    }
    return { ok: false, detail: '路径异常' };
  };

  /** 日期：先试「解除 readonly + 输入 + Enter」，失败走日历面板 */
  RBA.pickDate = async function (el, value) {
    // value: YYYY-MM-DD 或 YYYY-MM
    const ymd = String(value).replace(/[./年月]/g, '-').replace(/日/g, '').replace(/-+$/, '');
    const m = ymd.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/);
    if (!m) return { ok: false, detail: '日期格式: ' + value };
    const Y = m[1], M = String(+m[2]).padStart(2, '0'), D = m[3] ? String(+m[3]).padStart(2, '0') : null;

    // 快路径
    const before = el.value;
    const typed = D ? `${Y}-${M}-${D}` : `${Y}-${M}`;
    await RBA.typeInto(el, typed);
    await RBA.wait(200);
    if (el.value && el.value !== before && /\d{4}/.test(el.value) && !/^\s*$/.test(el.value)) {
      return { ok: true, detail: el.value + '（键入）' };
    }

    // 面板路径
    RBA.fireClick(el);
    const panel = await RBA.waitFor(() => {
      const pops = RBA.popovers();
      const p = pops.find((x) => x.querySelector('.ant-picker-header, .el-picker-panel, .ant-picker-panel, [class*="calendar"]'));
      return p || null;
    }, 2500);
    if (!panel) return { ok: false, detail: '日期面板未出现' };

    // 逐年回退 / 前进到目标年（最多 30 步）
    const getYear = () => {
      const t = RBA.text(panel.querySelector('.ant-picker-header-view, .el-picker-panel__content [class*="year"], .ant-picker-year-btn, .ant-calendar-year-select'))
        || RBA.text(panel);
      const mm = t.match(/(\d{4})/);
      return mm ? +mm[1] : null;
    };
    for (let step = 0; step < 30; step++) {
      const cur = getYear();
      if (cur === null) break;
      if (cur === +Y) break;
      const btn = panel.querySelector(cur > +Y
        ? '.ant-picker-header-super-prev-btn, .ant-picker-header-prev-btn, .ant-calendar-prev-year-btn, .ant-calendar-prev-month-btn'
        : '.ant-picker-header-super-next-btn, .ant-picker-header-next-btn, .ant-calendar-next-year-btn, .ant-calendar-next-month-btn');
      if (!btn) break;
      RBA.fireClick(btn);
      await RBA.wait(120);
    }
    // 选年
    const yearCell = await RBA.waitFor(() => {
      const cells = Array.from(panel.querySelectorAll('.ant-picker-cell, .ant-calendar-year-panel-year, .el-year-table td, [class*="cell"]')).filter(RBA.visible);
      return cells.find((c) => RBA.text(c) === Y || RBA.text(c) === Y + '年') || null;
    }, 1200);
    if (yearCell) { RBA.fireClick(yearCell); await RBA.wait(200); }
    // 选月
    const monthCell = await RBA.waitFor(() => {
      const cells = Array.from(panel.querySelectorAll('.ant-picker-cell, [class*="cell"]')).filter(RBA.visible);
      return cells.find((c) => {
        const t = RBA.text(c).replace(/[月]/g, '');
        return t === M || t === String(+M);
      }) || null;
    }, 1200);
    if (monthCell) { RBA.fireClick(monthCell); await RBA.wait(200); }
    // 选日
    if (D) {
      const dayCell = await RBA.waitFor(() => {
        const cells = Array.from(panel.querySelectorAll('.ant-picker-cell-inner, .ant-picker-cell, .ant-calendar-date, td')).filter(RBA.visible);
        return cells.find((c) => RBA.text(c) === D || RBA.text(c) === String(+D)) || null;
      }, 1500);
      if (dayCell) { RBA.fireClick(dayCell); await RBA.wait(250); }
    }
    await RBA.wait(200);
    const after = el.value || RBA.text(el);
    return { ok: !!after, detail: after || '未确认' };
  };

  /* ---------------- 附件上传（本地 base64 → File → input.files） ---------------- */

  RBA.b64ToFile = function (b64, name, mime) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], name, { type: mime || 'application/octet-stream' });
  };

  RBA.attachFile = function (input, file) {
    if (!input || !file) return false;
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return input.files.length > 0;
    } catch (e) {
      RBA.log('attachFile 失败', e);
      return false;
    }
  };

  /* ---------------- 存储（档案 / 附件） ---------------- */

  const KEY_PROFILE = 'rbaProfile';
  const KEY_FILES = 'rbaResumeFiles';

  RBA.loadProfile = async function () {
    try {
      const o = await chrome.storage.local.get(KEY_PROFILE);
      return o[KEY_PROFILE] || null;
    } catch (e) { return null; }
  };

  RBA.saveProfile = async function (p) {
    try { await chrome.storage.local.set({ [KEY_PROFILE]: p }); return true; } catch (e) { return false; }
  };

  RBA.loadFiles = async function () {
    try {
      const o = await chrome.storage.local.get(KEY_FILES);
      return o[KEY_FILES] || {};
    } catch (e) { return {}; }
  };

  RBA.saveFile = async function (slot, file) {
    const b64 = await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
      fr.onerror = reject;
      fr.readAsDataURL(file);
    });
    const all = await RBA.loadFiles();
    all[slot] = { name: file.name, size: file.size, mime: file.type, b64 };
    await chrome.storage.local.set({ [KEY_FILES]: all });
    return all[slot];
  };

  RBA.log('core loaded');
})();
