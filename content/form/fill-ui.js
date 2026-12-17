// 北森网申填写器 v2（实验）—— 一键填写 + 绿黄红核对清单（独立于旧面板）
(function () {
  'use strict';
  if (window.__RBA_FILL_UI__) return;
  window.__RBA_FILL_UI__ = true;

  const CSS = `
  #rba-v2-btn{position:fixed;right:18px;bottom:96px;z-index:2147483000;background:#1668dc;color:#fff;
    border:none;border-radius:22px;padding:10px 18px;font-size:14px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25)}
  #rba-v2-btn[disabled]{opacity:.6;cursor:default}
  #rba-v2-panel{position:fixed;right:18px;bottom:150px;z-index:2147483000;width:380px;max-height:62vh;overflow:auto;
    background:#fff;border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.22);font:13px/1.6 system-ui,-apple-system,"Microsoft YaHei";color:#222}
  #rba-v2-panel header{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;
    background:#1668dc;color:#fff;border-radius:10px 10px 0 0;font-weight:600}
  #rba-v2-panel header span.x{cursor:pointer;opacity:.9}
  #rba-v2-panel .body{padding:10px 12px}
  #rba-v2-panel .sum{margin-bottom:8px;font-weight:600}
  #rba-v2-panel ul{list-style:none;margin:0;padding:0}
  #rba-v2-panel li{display:flex;gap:6px;padding:3px 0;border-bottom:1px dashed #eee}
  #rba-v2-panel li .t{flex:0 0 14px}
  #rba-v2-panel li.ok .t{color:#18a058}
  #rba-v2-panel li.warn .t{color:#f0a020}
  #rba-v2-panel li.fail .t{color:#d03050}
  #rba-v2-panel li .q{flex:1;color:#555;word-break:break-all}
  #rba-v2-panel .hint{margin-top:8px;color:#888;font-size:12px}
  `;

  function ensureStyle() {
    if (document.getElementById('rba-v2-css')) return;
    const st = document.createElement('style');
    st.id = 'rba-v2-css'; st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function panel() {
    let el = document.getElementById('rba-v2-panel');
    if (el) return el;
    ensureStyle();
    el = document.createElement('div');
    el.id = 'rba-v2-panel';
    el.innerHTML = '<header><b>网申一键填写 v2</b><span class="x">收起</span></header>'
      + '<div class="body"><div class="sum">准备中…</div><ul></ul><div class="hint"></div></div>';
    document.body.appendChild(el);
    el.querySelector('.x').onclick = () => { el.style.display = 'none'; };
    return el;
  }

  function render(list, summary, hint) {
    const el = panel();
    el.style.display = 'block';
    el.querySelector('.sum').textContent = summary || '';
    el.querySelector('.hint').textContent = hint || '';
    const ul = el.querySelector('ul');
    ul.innerHTML = '';
    (list || []).forEach((r) => {
      const cls = r.ok === true ? 'ok' : (r.ok === 'warn' ? 'warn' : 'fail');
      const li = document.createElement('li');
      li.className = cls;
      li.innerHTML = '<span class="t">' + (cls === 'ok' ? '✓' : (cls === 'warn' ? '!' : '✗')) + '</span>'
        + '<span class="q"><b>' + (r.label || '') + '</b> · ' + (r.msg || r.reason || '') + '</span>';
      ul.appendChild(li);
    });
  }

  function profile() {
    try {
      if (typeof RBA !== 'undefined' && RBA.loadProfile) return RBA.loadProfile();
    } catch (e) {}
    try {
      if (window.RBA_FILL && window.RBA_FILL.DEFAULT_PROFILE) return window.RBA_FILL.DEFAULT_PROFILE;
    } catch (e) {}
    try {
      if (typeof DEFAULT_PROFILE !== 'undefined') return DEFAULT_PROFILE;
    } catch (e) {}
    return null;
  }

  async function runOnce(force) {
    if (!window.RBA_FILL) {
      const diag = [
        'RBA=' + (typeof window.RBA),
        'PHX=' + (typeof window.PHX),
        'ERR=' + (window.RBA_FILL_ERR ? String(window.RBA_FILL_ERR).slice(0, 220) : '无'),
      ].join(' · ');
      render([], '未找到填表引擎（fill-engine 未生效）', diag + ' ｜ 3 秒后自动重试');
      setTimeout(() => { runOnce(force); }, 3000);
      return null;
    }
    const p = profile();
    if (!p) { render([], '未找到档案', '请先在旧面板里保存档案 JSON'); return null; }
    const res = await window.RBA_FILL.runAll(p, { force: force, maxRounds: 3 });
    return res;
  }

  function summarize(res) {
    const rows = (res && res.results) || [];
    const ok = rows.filter((r) => r.ok === true).length;
    const warn = rows.filter((r) => r.ok === 'warn').length;
    const fail = rows.length - ok - warn;
    const sum = '已完成 ' + ok + ' 项' + (warn ? ' · 待确认 ' + warn : '') + (fail ? ' · 失败 ' + fail : '');
    let hint = '附件与验证码仍需人工；带 * 的必填项请过一遍';
    const pend = (res && res.pending) || window.RBA_FILL_PENDING || [];
    if (pend.length) {
      hint = '需你手动点一下（' + pend.length + ' 项）：' + pend.slice(0, 12).map((j) => j && (j.label || j)).join('、');
    }
    return { sum, hint, rows: rows.map((r) => ({ ok: r.ok, label: r.label, msg: r.msg || r.reason || '' })) };
  }

  function mount() {
    if (!document.querySelector('.form-item')) return;
    ensureStyle();
    if (document.getElementById('rba-v2-btn')) return;
    const btn = document.createElement('button');
    btn.id = 'rba-v2-btn';
    btn.textContent = '一键填写 v2';
    btn.onclick = async () => {
      btn.disabled = true; btn.textContent = '填写中…';
      try {
        const res = await runOnce(false);
        if (res) { const s = summarize(res); render(s.rows, s.sum, s.hint); }
      } catch (e) {
        render([], '出错了', String(e && e.message || e));
      } finally {
        btn.disabled = false; btn.textContent = '一键填写 v2';
      }
    };
    document.body.appendChild(btn);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
  // SPA 路由切换后再挂一次
  setInterval(mount, 2000);
})();
