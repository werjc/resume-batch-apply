/**
 * fill-engine.js —— 北森 phoenix 表单「平铺结构」实验填充引擎（v2）
 *
 * 依赖：form-core.js（window.RBA）、phoenix.js（window.PHX）
 *
 * 为什么单独一个文件：
 *   beisen-fill.js 是照着「.form-item 行 + vxe-table」写的，只适用于旧式表格表单或本地 mock。
 *   真实北森（2026-11 实测）是 45~146 个**扁平** .form-item，没有任何表格容器：
 *     个人信息(14) → 求职意向(4) → 教育经历(5) → 实习经历(5) → 在校实践(4)
 *     → 项目经历(5) → 获奖情况(4) → 技能(2)
 *   每个「记录」以「开始时间」开头，靠特征字段判类型（学校名称=教育 / 单位名称=实习 …）。
 */
(function () {
  'use strict';
  const RBA = window.RBA;
  const PHX = window.PHX;
  if (!RBA || !PHX) {
    console.warn('[rba] fill-engine: 缺少 form-core.js 或 phoenix.js');
    return;
  }
  const { wait, norm, visible } = RBA;

  // 让“什么都没发生”变成可诊断：任何未捕获异常都记录到 window.RBA_FILL_ERR
  window.addEventListener('error', (e) => {
    try { window.RBA_FILL_ERR = String((e && e.error && e.error.stack) || (e && e.message) || e); } catch (x) {}
  });

  // ── 记录类型识别：特征字段 → 类型 ─────────────────────────────
  const RECORD_KINDS = [
    { kind: 'edu', sig: /学校名称|毕业院校|院校名称/ },
    { kind: 'intern', sig: /单位名称|公司名称|实习单位/ },
    { kind: 'practice', sig: /实践名称|活动名称/ },
    { kind: 'project', sig: /项目名称/ },
    { kind: 'award', sig: /获奖项|奖项名称|荣誉名称/ },
    { kind: 'skill', sig: /技能名称/ },
  ];

  // ── 扁平 records 分组 ────────────────────────────────────────
  function groupRecords(items) {
    const out = [];
    let cur = null;
    const close = () => {
      if (!cur || !cur.items.length) return;
      const labels = cur.items.map((it) => it.label);
      const hit = RECORD_KINDS.find((r) => labels.some((l) => r.sig.test(l)));
      cur.kind = hit ? hit.kind : 'unknown';
      if (cur.kind !== 'unknown') out.push(cur);
      cur = null;
    };
    items.forEach((it) => {
      if (/^开始时间|^起始时间|^开始日期/.test(it.label)) close();
      if (!cur) cur = { items: [], kind: 'unknown' };
      cur.items.push(it);
    });
    close();
    return out;
  }

  // ── 简单字段（个人信息 / 求职意向）映射 ──────────────────────
  // get: (p) => 值；kind 覆盖 PHX.kindOf 的判断
  const FIELD_MAP = [
    { re: /^姓名$/, get: (p) => p.name },
    { re: /^性别$/, get: (p) => p.gender, kind: 'radio' },
    { re: /^出生日期|^出生年月|^生日$/, get: (p) => p.birthday, kind: 'date' },
    { re: /^手机|^移动电话|^联系电话$/, get: (p) => p.phone },
    { re: /^邮箱|^电子邮箱|^电子邮件$/, get: (p) => p.email },
    { re: /^证件号码|^身份证号/, get: (p) => p.idCard },
    { re: /^籍贯$/, get: (p) => p.nativePlace, kind: 'region' },
    { re: /^政治面貌$/, get: (p) => p.politics, kind: 'select' },
    { re: /^英语等级|^外语水平|^英语水平$/, get: (p) => p.english, kind: 'select' },
    { re: /^身高/, get: (p) => p.height },
    { re: /^体重/, get: (p) => p.weight },
    { re: /^户口所在地|^户籍所在地$/, get: (p) => p.hukou, kind: 'region' },
    { re: /^现居住地|^现居地|^居住地$/, get: (p) => p.residence, kind: 'region' },
    { re: /^婚姻状况|^婚姻$/, get: (p) => p.marriage, kind: 'select' },
    { re: /^健康状况|^健康情况$/, get: (p) => p.health, kind: 'select' },
    { re: /^民族$/, get: (p) => p.ethnic, kind: 'select' },
    { re: /^期望从事行业|^意向行业$/, get: (p) => p.industry, kind: 'multi' },
    { re: /^期望从事职业|^意向岗位|^期望职位$/, get: (p) => p.expectedJob },
    { re: /^期望月薪|^期望薪资/, get: (p) => p.expectedSalary, kind: 'salary' },
    { re: /^期望工作城市|^期望城市|^意向城市$/, get: (p) => p.expectedCities, kind: 'multi' },
  ];

  // ── 记录内字段映射 ───────────────────────────────────────────
  const RECORD_FIELDS = {
    edu: [
      { re: /^开始时间|^起始时间/, get: (r) => r.start, kind: 'date' },
      { re: /^结束时间|^截止时间/, get: (r) => r.end, kind: 'date' },
      { re: /^学历$/, get: (r) => r.degree, kind: 'select' },
      { re: /^学位$/, get: (r) => r.diploma, kind: 'select' },
      { re: /^学校名称|^毕业院校|^院校名称/, get: (r) => r.school },
      { re: /^专业名称|^所学专业|^专业$/, get: (r) => r.major },
      { re: /^绩点|^GPA/i, get: (r) => r.gpa },
      { re: /^排名/, get: (r) => r.rank },
    ],
    intern: [
      { re: /^开始时间|^起始时间/, get: (r) => r.start, kind: 'date' },
      { re: /^结束时间|^截止时间/, get: (r) => r.end, kind: 'date' },
      { re: /^单位名称|^公司名称|^实习单位/, get: (r) => r.company },
      { re: /^职位名称|^岗位名称|^职位$/, get: (r) => r.title },
      { re: /^实习内容|^工作内容|^主要职责|^工作描述/, get: (r) => r.desc, kind: 'textarea' },
    ],
    practice: [
      { re: /^开始时间|^起始时间/, get: (r) => r.start, kind: 'date' },
      { re: /^结束时间|^截止时间/, get: (r) => r.end, kind: 'date' },
      { re: /^实践名称|^活动名称/, get: (r) => r.name },
      { re: /^实践描述|^活动描述|^描述/, get: (r) => r.desc, kind: 'textarea' },
    ],
    project: [
      { re: /^开始时间|^起始时间|^开始日期/, get: (r) => r.start, kind: 'date' },
      { re: /^结束时间|^截止时间|^结束日期/, get: (r) => r.end, kind: 'date' },
      { re: /^项目名称/, get: (r) => r.name },
      { re: /^职务|^担任角色|^角色$/, get: (r) => r.role },
      { re: /^项目描述|^项目内容|^项目职责/, get: (r) => r.desc, kind: 'textarea' },
    ],
    award: [
      { re: /^获奖时间|^获得时间/, get: (r) => r.date, kind: 'date' },
      { re: /^获奖级别|^级别$/, get: (r) => r.level, kind: 'select' },
      { re: /^获奖项|^奖项名称|^荣誉名称/, get: (r) => r.name },
      { re: /^获奖描述|^描述/, get: (r) => r.desc, kind: 'textarea' },
    ],
    skill: [
      { re: /^技能名称|^证书名称/, get: (r) => r.name },
      { re: /^技能描述|^描述/, get: (r) => r.desc, kind: 'textarea' },
      { re: /^等级|^水平/, get: (r) => r.level },
    ],
  };

  const RECORD_PLAN = {
    edu: (p) => p.education || [],
    intern: (p) => p.internships || [],
    practice: (p) => p.practices || [],
    project: (p) => p.projects || [],
    award: (p) => p.awards || [],
    skill: (p) => p.skills || [],
  };

  function sum(results) {
    return { total: results.length, ok: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok).length };
  }

  // ── 主流程 ──────────────────────────────────────────────────
  // opts: { force:boolean 覆盖已有值, onlyRequired:boolean 只填必填 }
  async function run(profile, opts = {}) {
    const force = !!opts.force;
    const flush = opts.flush !== false; // 默认开启：边填边把可信操作送出去
    const results = [];
    const push = (label, ok, got, how, reason) => results.push({ label, ok, got, how, reason });

    const items = PHX.scan().filter((it) => it.label);
    const records = groupRecords(items);
    const plain = items.filter((it) => !records.some((r) => r.items.includes(it)));

    // 1) 个人信息 / 求职意向
    for (const it of plain) {
      const rule = FIELD_MAP.find((r) => r.re.test(it.label));
      if (!rule) {
        if (it.required) push(it.label, false, it.value, '需人工', '字典未覆盖的必填字段');
        continue;
      }
      const want = rule.get(profile);
      if (want == null || want === '') continue;
      if (!force && it.value) {
        push(it.label, true, it.value, '跳过', '已有值，安全模式不覆盖');
        continue;
      }
      try {
        const r = await PHX.write(it.el, want, rule.kind);
        push(it.label, !!(r && r.ok), (r && r.got) || (r && r.reason) || '', (r && r.how) || (r && r.needTrusted ? '待CDP' : ''), r && r.reason);
      } catch (e) {
        push(it.label, false, '', '异常', String(e && e.message ? e.message : e));
      }
      await wait(120);
      if (flush && PHX.peekTrusted().length) {
        const resp = await flushTrusted();
        if (resp && resp.pending && resp.pending.length) {
          return { results, pending: resp.pending, trustRound: (opts.trustRound || 0) + 1, stats: sum(results) };
        }
      }
    }

    // 2) 重复记录区块（只填页面上已存在的记录，不自动加行 —— 铁律）
    const byKind = {};
    records.forEach((r) => {
      if (!byKind[r.kind]) byKind[r.kind] = [];
      byKind[r.kind].push(r);
    });
    for (const kind of Object.keys(byKind)) {
      const dataArr = (RECORD_PLAN[kind] || (() => []))(profile) || [];
      const planFields = RECORD_FIELDS[kind] || [];
      const recs = byKind[kind];
      for (let i = 0; i < recs.length; i++) {
        const data = dataArr[i];
        if (!data) continue;
        for (const it of recs[i].items) {
          const rule = planFields.find((r) => r.re.test(it.label));
          if (!rule) continue;
          const want = rule.get(data);
          if (want == null || want === '') continue;
          if (!force && it.value) continue;
          try {
            const r = await PHX.write(it.el, want, rule.kind);
            push(`${kind}#${i + 1} ${it.label}`, !!(r && r.ok), (r && r.got) || (r && r.reason) || '', (r && r.how) || '', r && r.reason);
          } catch (e) {
            push(`${kind}#${i + 1} ${it.label}`, false, '', '异常', String(e && e.message ? e.message : e));
          }
          await wait(120);
          if (flush && PHX.peekTrusted().length) {
            const resp = await flushTrusted();
            if (resp && resp.pending && resp.pending.length) {
              return { results, pending: resp.pending, trustRound: (opts.trustRound || 0) + 1, stats: sum(results) };
            }
          }
        }
      }
    }

    // 3) 必填项自检：只报告，不改判定
    const left = PHX.scan().filter((it) => it.required && !it.value && it.label);
    return {
      results,
      trusted: PHX.takeTrusted(),
      missingRequired: left.map((it) => it.label),
      stats: sum(results),
    };
  }

  // 把需要「可信输入/点击」的队列交给扩展后台（chrome.debugger → CDP）
  // ★ 关键：逐个 job「现测坐标 → 立即执行」。禁止用扫描期批量量的坐标——
  //   scrollIntoView 会把每个待填控件都滚到视口中央，量出来的坐标几乎一样，
  //   结果是一串值全写进同一个字段（实测把 6 个日期全写进「教育·开始时间」）。
  // 自己注入的面板会正好盖在 phoenix 的浮层按钮上（实测「确定」被遮挡 → 点击落到面板上）。
  // 可信点击期间临时收起自己的 UI，结束后恢复。
  function setOwnUiHidden(hidden) {
    ['rba-fill-panel', 'rba-fill-btn', 'rba-panel'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (hidden) {
        el.dataset.rbaPrevDisplay = el.style.display || '';
        el.style.display = 'none';
      } else {
        el.style.display = el.dataset.rbaPrevDisplay || '';
      }
    });
  }

  function sendTrusted(jobs) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'RBA_TRUSTED_RUN', payload: { jobs } }, (resp) => {
          const err = chrome.runtime.lastError;
          if (err && !resp) resolve({ done: 0, error: err.message });
          else resolve(resp || { done: 0 });
        });
      } catch (e) {
        resolve({ done: 0, error: String((e && e.message) || e) });
      }
    });
  }

  async function flushTrusted() {
    const jobs = PHX.takeTrusted();
    if (!jobs.length) return { done: 0, results: [] };
    const inExt =
      typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id && chrome.runtime.sendMessage;
    if (!inExt) {
      // 纯页面注入（测试）环境：放回队列，交给外部 CDP 执行后再跑一轮
      if (PHX.restoreTrusted) PHX.restoreTrusted(jobs);
      return { pending: jobs, reason: 'no runtime，请由外部 CDP 执行' };
    }

    const out = [];
    const stuck = [];
    setOwnUiHidden(true);
    for (const job of jobs) {
      let xy = null;
      try {
        xy = PHX.jobRect ? await PHX.jobRect(job) : job.xy || null;
      } catch (_) {
        xy = null;
      }
      if (!xy) {
        out.push({ label: job.label, ok: false, reason: '目标不可见' });
        stuck.push(job);
        continue;
      }
      const payload = Object.assign({}, job, { x: xy.x, y: xy.y });
      if (
        job.action === 'openMonth' ||
        job.action === 'regionOpen' ||
        job.action === 'regionConfirm' ||
        job.action === 'ongoing'
      ) {
        payload.kind = 'click';
      }
      delete payload.job;

      const resp = await sendTrusted([payload]);
      const clicked = resp && resp.done > 0;
      if (!clicked) {
        out.push({ label: job.label, ok: false, reason: (resp && resp.error) || '可信动作失败' });
        stuck.push(job);
        continue;
      }

      if (job.action === 'openMonth') {
        await wait(900); // phoenix 打开年月浮层时会阻塞主线程一小会儿
        const r = (PHX.commitMonth && (await PHX.commitMonth(job, job.value))) || {
          ok: false,
          reason: 'commitMonth 缺失',
        };
        out.push({ label: job.label, ok: !!r.ok, got: r.got, reason: r.reason });
        if (!r.ok) {
          stuck.push(job);
          // 浮层没被正常关掉的话，下一次「展开」会驱动到上一个字段 → 立刻清掉
          try {
            if (PHX.closePopups) await PHX.closePopups();
          } catch (_) {}
        }
      } else if (job.action === 'regionOpen') {
        await wait(800);
        const f = await PHX.finishRegion(job);
        let fin = { ok: false, reason: f.reason };
        if (f.needTrusted && f.job) {
          const xy2 = await PHX.jobRect(f.job);
          if (xy2) {
            await sendTrusted([Object.assign({}, f.job, { x: xy2.x, y: xy2.y, kind: 'click' })]);
            await wait(700);
          }
        }
        fin = await PHX.commitRegion(job);
        out.push({ label: job.label, ok: !!fin.ok, got: fin.got, reason: fin.reason || f.reason });
        if (!fin.ok) {
          stuck.push(job);
          try {
            if (PHX.closePopups) await PHX.closePopups();
          } catch (_) {}
        }
      } else if (job.action === 'regionConfirm') {
        await wait(700);
        const fin = await PHX.commitRegion(job);
        out.push({ label: job.label, ok: !!fin.ok, got: fin.got, reason: fin.reason });
        if (!fin.ok) stuck.push(job);
      } else if (job.action === 'ongoing') {
        await wait(400);
        const it = PHX.resolveJob ? PHX.resolveJob(job) : null;
        const got = it ? PHX.readValue(it, PHX.kindOf ? PHX.kindOf(it) : 'month') : '';
        out.push({ label: job.label, ok: true, got: got || '已切换' });
      } else {
        out.push({ label: job.label, ok: true, got: '已键入' });
      }
      await wait(160);
    }
    setOwnUiHidden(false);
    // 只报告失败，不把 stuck 塞回 pending（否则整轮填表会提前结束）
    return { done: out.filter((r) => r.ok).length, results: out, failed: stuck.map((j) => j.label) };
  }

  async function runAll(profile, opts = {}) {
    const rounds = [];
    let last = null;
    for (let i = 0; i < (opts.maxRounds || 5); i++) {
      last = await run(profile, { ...opts, force: opts.force, flush: true });
      rounds.push({ round: i + 1, stats: last.stats, pending: (last.pending || []).length });
      if (!last.pending || !last.pending.length) break;
      const resp = await flushTrusted();
      if (resp && resp.pending && resp.pending.length) {
        // 没有扩展 runtime（测试环境）：把这一轮的 pending 抛给调用方
        return { ...last, rounds, stuck: true, pending: resp.pending };
      }
    }
    window.RBA_FILL_PENDING = (last && last.pending) || [];
    return { ...last, rounds };
  }

  // ── 附件槽：把存好的文件喂给对应的 input[type=file] ──────────────
  // files: { resume:{b64,name,type}, transcript:{...}, cet:{...}, photo:{...} }
  const SLOT_RULES = [
    { key: 'photo', re: /照片|证件照|头像/ },
    { key: 'resume', re: /简历|resume|cv/i },
    { key: 'transcript', re: /成绩单|成绩/ },
    { key: 'cet', re: /外语|英语|四六级|CET|等级证书/ },
  ];

  function labelOfFileInput(inp) {
    let node = inp.parentElement;
    for (let i = 0; i < 6 && node; i++, node = node.parentElement) {
      const item = node.closest ? node.closest('.form-item') : null;
      if (item) {
        const t = item.querySelector('.form-item__text, .form-item__title');
        if (t) return norm(t.textContent).replace(/^\*/, '').trim();
      }
    }
    return '';
  }

  function fileFromMeta(meta) {
    const bin = atob(meta.b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], meta.name || 'file', { type: meta.type || 'application/octet-stream' });
  }

  async function attachAll(files) {
    const out = [];
    if (!files) return { ok: false, reason: '没有已导入的附件', results: out };
    const inputs = Array.from(document.querySelectorAll('input[type=file]')).filter(visible);
    const used = new Set();
    for (const rule of SLOT_RULES) {
      const meta = files[rule.key];
      if (!meta || !meta.b64) { out.push({ key: rule.key, ok: false, msg: '未导入' }); continue; }
      let inp = inputs.find((x) => !used.has(x) && rule.re.test(labelOfFileInput(x)));
      if (!inp) inp = inputs.find((x) => !used.has(x) && rule.re.test((x.getAttribute('accept') || '')));
      if (!inp) { out.push({ key: rule.key, ok: false, msg: '未找到对应上传框（' + labelOfFileInput(inputs[0] || document.body) + '…）' }); continue; }
      used.add(inp);
      try {
        const f = fileFromMeta(meta);
        const dt = new DataTransfer();
        dt.items.add(f);
        inp.files = dt.files;
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        await wait(1200);
        out.push({ key: rule.key, ok: true, msg: meta.name || '已选文件' });
      } catch (e) {
        out.push({ key: rule.key, ok: false, msg: String(e && e.message || e) });
      }
    }
    return { ok: out.some((r) => r.ok), results: out };
  }

  window.RBA_FILL = { run, runAll, flushTrusted, attachAll, groupRecords, FIELD_MAP, RECORD_FIELDS, RECORD_KINDS };
  window.RBA_FILL_VERSION = '4.7.5';
})();
