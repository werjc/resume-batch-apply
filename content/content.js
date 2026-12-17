/**
 * 内容脚本入口 — 注入招聘网站，负责：解析岗位、投递执行、侧边栏面板
 */
(function () {
  'use strict';

  // ===== 状态 =====
  let isApplying = false, stopRequested = false, applyQueue = [];
  let panelVisible = false;
  let allJobs = [], filteredJobs = [], selectedIds = new Set();
  let currentSiteName = '';
  let jobElementMap = new Map();
  let seenJobIds = new Set(); // 瀑布流去重

  function getAdapter() { return window.__siteAdapter || null; }

  // ===== 消息监听 =====
  chrome.runtime.onMessage.addListener((req, sender, sendResp) => {
    const ad = getAdapter();
    if (req.action === 'togglePanel') { togglePanel(); sendResp({ ok: true }); return; }
    switch (req.action) {
      case 'parseJobs': {
        if (!ad) return sendResp({ success: false, error: '不受支持' });
        const jobs = ad.parseSearchResults();
        sendResp({ success: true, jobs: jobs.map(j => ({ id: j.id, title: j.title, company: j.company, url: j.url || '', salary: j.salary, location: j.location, date: j.date, companyType: j.companyType, jobType: j.jobType, education: j.education || 'none', tags: j.tags })) });
        return;
      }
      case 'checkStatus': {
        if (!ad) return sendResp({ success: false, error: '不受支持' });
        const st = ad.checkLoginStatus();
        sendResp({ success: true, siteName: ad.name, loggedIn: st.loggedIn, username: st.username, isSearchPage: ad.isSearchPage(), hasCaptcha: ad.hasCaptcha(), isApplying });
        return;
      }
      case 'startApply': {
        if (!ad || isApplying) return sendResp({ success: false, error: isApplying ? '进行中' : '不受支持' });
        const ids = req.jobIds || [];
        if (!ids.length) return sendResp({ success: false, error: '没有选择' });
        sendResp({ success: true });
        applyQueue = [...ids]; stopRequested = false; isApplying = true;
        executeApply(ad);
        return;
      }
      case 'stopApply': {
        if (!isApplying) return sendResp({ success: false, error: '没有任务' });
        stopRequested = true; isApplying = false;
        sendResp({ success: true });
        chrome.runtime.sendMessage({ type: 'applyStopped', remaining: applyQueue.length }).catch(() => {});
        return;
      }
    }
    return true;
  });

  // ===== 批量投递（基于元素直接操作） =====
  async function executeApply(ad) {
    const total = applyQueue.length; let done = 0; const results = [];
    const searchUrl = window.location.href;
    for (let i = 0; i < applyQueue.length; i++) {
      const id = applyQueue[i];
      if (stopRequested) { results.push({ jobId: id, success: false, message: '已停止' }); break; }
      const el = jobElementMap.get(id);
      if (!el) { results.push({ jobId: id, success: false, message: '未找到元素' }); done++; continue; }
      // 断点续投：检查开关，开启时才保存队列
      const brCfg = await chrome.storage.local.get('settingsData').catch(()=>{});
      const bpOn = !brCfg?.settingsData || brCfg.settingsData.breakpoint !== false;
      if (bpOn) {
        const remaining = applyQueue.slice(i);
        await chrome.storage.local.set({ pendingQueue: remaining, pendingSearchUrl: searchUrl, pendingTotal: total, pendingDone: done, pendingResults: results, pendingSite: (ad && ad.name) || currentSiteName }).catch(() => {});
      }
      try {
        const beforeUrl = window.location.href;
        const r = await ad.applyToPosition(el);
        results.push({ jobId: id, ...r });
        // 自动检测页面是否跳转了（不依赖适配器返回 navigating 标志）
        const urlChanged = window.location.href !== beforeUrl;
        if (r.navigating || urlChanged) break;
      } catch (e) {
        results.push({ jobId: id, success: false, message: e.message });
      }
      done++;
      chrome.runtime.sendMessage({ type: 'applyProgress', current: done, total, jobId: id, lastResult: results[results.length - 1] }).catch(() => {});
      if (!stopRequested && done < total) await sleep(2000 + Math.random() * 2000);
    }
    // 正常结束（无跳转）→ 清除断点
    chrome.storage.local.remove(['pendingQueue','pendingSearchUrl','pendingTotal','pendingDone','pendingResults']).catch(() => {});
    // 投递完毕 — 记录已投成功的 ID
    const successIds = results.filter(r => r.success).map(r => r.jobId);
    if (successIds.length) {
      chrome.storage.local.get('appliedJobIds').then(({ appliedJobIds }) => {
        const ids = appliedJobIds || [];
        for (const id of successIds) { if (!ids.includes(id)) ids.push(id); }
        if (ids.length > 500) ids.splice(0, ids.length - 500);
        chrome.storage.local.set({ appliedJobIds: ids });
      }).catch(() => {});
      // 同步标记到当前岗位数据
      for (const job of allJobs) { if (successIds.includes(job.id)) job.applied = true; }
      applyFilters();
    }
    isApplying = false;
    const siteName = (ad && ad.name) || currentSiteName || '';
    chrome.runtime.sendMessage({ type: 'applyComplete', total, completed: done, successCount: results.filter(r => r.success).length, failCount: results.filter(r => !r.success).length, results, siteName }).catch(() => {});
  }
  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  // ===== 瀑布流监听 ====
  //  侧边栏面板
  // ============================================================
  let panelEl = null;

  function togglePanel() {
    if (panelEl) {
      panelVisible = !panelVisible;
      if (panelVisible) { panelEl.classList.remove('rba-collapsed'); setPageMargin(true); refreshPanelData(); startSpaPoll(); }
      else { panelEl.classList.add('rba-collapsed'); setPageMargin(false); stopSpaPoll(); stopWaterfallWatch(); }
    } else {
      createPanel(); panelVisible = true;
      panelEl.classList.remove('rba-collapsed'); setPageMargin(true); refreshPanelData(); startSpaPoll();
    }
  }

  function setPageMargin(on) {
    if (!on) {
      document.documentElement.style.marginRight = '0px';
      if (document.body) document.body.style.marginRight = '0px';
    } else {
      const w = panelEl ? panelEl.getBoundingClientRect().width + 24 : 424;
      document.documentElement.style.marginRight = Math.round(w) + 'px';
      document.documentElement.style.transition = 'margin-right .25s ease';
      if (document.body) { document.body.style.marginRight = Math.round(w) + 'px'; document.body.style.transition = 'margin-right .25s ease'; }
    }
  }

  
  function openSettings() {
    const sp = document.getElementById('settingsPageWrap');
    if (!sp) return;
    sp.innerHTML = SETTINGS_HTML;
    sp.style.cssText = 'background:#F2F2F7;position:absolute;top:0;left:0;right:0;bottom:0;z-index:10;border-radius:16px;overflow:hidden';
    // 立即从 storage 恢复输入框值（同步设置，不等 loadSettingsData 异步）
    chrome.storage.local.get(['settingsData','aiConfig'], r => {
      const d = r.settingsData || {}, c = r.aiConfig || {};
      const pv = sp.querySelector('#settingsProvider'); if (pv) pv.value = d.provider || c.provider || 'deepseek';
      const mv = sp.querySelector('#settingsModel'); if (mv) mv.value = d.model || c.model || 'deepseek-chat';
      const ak = sp.querySelector('#settingsApiKey'); if (ak) ak.value = d.apiKey || c.key || '';
      const t = c.resume || '';
      const rfs = sp.querySelector('#resumeFileStatus');
      if (rfs && t) rfs.textContent = '已上传 · ' + t.length + '字';
      else if (rfs && !t) rfs.textContent = '未上传';
      const gEl = sp.querySelector('#settingsGreetings');
      if (gEl) { const gs = d.greetings || []; if (gs.length) gEl.value = gs.join('\n'); }
    });
    // 事件委托——在 wrapper 上统一监听，避免逐个绑定失败
    sp.addEventListener('click', function(e) {
      const t = e.target.closest('[data-action]');
      if (!t) return;
      const action = t.dataset.action;
      const $s = sel => sp.querySelector(sel);
      if (action === 'back') { closeSettings(); }
      else if (action === 'toggle') { t.classList.toggle('toggle--off'); saveSettingsData(); }
      else if (action === 'export') { exportCSV(); }
      
      else if (action === 'batch') {
        const v = $s('#rowBatch .row-value'); if (!v) return;
        const sz = ['5 条','10 条','15 条','20 条'];
        v.textContent = sz[(sz.indexOf(v.textContent)+1)%sz.length];
        saveSettingsData();
      }
      else if (action === 'clear') {
        const lb = $s('#clearDataLabel') || t.querySelector('.row-label');
        if (!t.dataset.cc) { t.dataset.cc = '1'; if (lb) lb.textContent = '再次点击确认清空'; setTimeout(() => { t.dataset.cc = ''; if (lb) lb.textContent = '清空所有数据'; }, 3000); }
        else { chrome.storage.local.clear(() => { toast('所有数据已清空','success'); if (lb) lb.textContent = '清空所有数据'; t.dataset.cc = ''; updateStatsBar(); }); }
      }
      else if (action === 'history') {
        chrome.storage.local.get(['applyHistory']).then(r => { const h = r.applyHistory || []; toast('共 '+h.length+' 条投递记录','info'); });
      }
      else if (action === 'upload') {
        const fi = document.querySelector('#aiPdfInput'); if (fi) fi.click();
      }
    });
    bindSettingsEvents();
    loadSettingsData();
  }
  function closeSettings() {
    const sp = document.getElementById('settingsPageWrap');
    if (sp) { sp.style.display = 'none'; sp.innerHTML = ''; }
    // 确保侧边栏可见
    const side = panelEl.querySelector('.side-panel');
    if (side) side.style.display = 'flex';
  }

function createPanel() {
    // 先清理可能存在的旧面板（防止多次调用产生重复DOM）
    const oldPanel = document.getElementById('rba-panel');
    if (oldPanel) oldPanel.remove();
    const oldStyle = document.getElementById('rba-panel-style');
    if (oldStyle) oldStyle.remove();
    const ad = getAdapter();
    currentSiteName = ad ? ad.name : '';
    const style = document.createElement('style');
    style.id = 'rba-panel-style';
    style.textContent = PANEL_CSS;
    document.head.appendChild(style);
    panelEl = document.createElement('div');
    panelEl.id = 'rba-panel';
    panelEl.innerHTML = PANEL_HTML;
    document.body.appendChild(panelEl);
    bindPanelEvents();
  }

  
  // 筛选 chip 配置
  const FILTER_CHIP_OPTS = {
    date: ['不限','24小时内','3天内','7天内','14天内','30天内'],
    type: ['不限','全职','实习','兼职'],
    risk:  ['不限','低风险','中风险','高风险'],
    edu:   ['不限','大专','本科','硕士','博士'],
    company: ['不限','上市','央国企','外企','民营','创业'],
    match: ['不限','25%以上','50%以上','75%以上']
  };
  function handleChipClick(chip) {
    const key = chip.dataset.filter;
    if (!key || !FILTER_CHIP_OPTS[key]) return;
    // 匹配：检查前置条件
    if (key === 'match') {
      chrome.storage.local.get(['aiConfig'], r => {
        const c = r.aiConfig || {};
        if (!c.key) { toast('请先配置 API Key','info'); openSettings(); return; }
        if (!c.resume) { toast('请先上传简历','info'); openSettings(); return; }
        cycleChip(chip, key);
      });
      return;
    }
    cycleChip(chip, key);
  }
  function cycleChip(chip, key) {
    const opts = FILTER_CHIP_OPTS[key];
    const current = chip.textContent.split(':')[1] || '不限';
    const idx = opts.indexOf(current);
    const next = opts[(idx + 1) % opts.length];
    chip.textContent = key==='date'?'日期:'+next:key==='type'?'类型:'+next:key==='risk'?'风险:'+next:key==='edu'?'学历:'+next:key==='company'?'公司:'+next:'匹配:'+next;
    chip.classList.toggle('chip--active', next !== '不限');
    applyFilters();
  }
  function getChipValue(key) {
    const chip = document.querySelector('#filterChips [data-filter="'+key+'"]');
    if (!chip) return 'all';
    const v = chip.textContent.split(':')[1];
    if (!v || v === '不限') return 'all';
    return v;
  }

function bindPanelEvents() {
    const $ = s => panelEl.querySelector(s);
    // 设置页
    $('#btnSettings').addEventListener('click', (e) => { e.stopPropagation(); openSettings(); });
    const fc=$('#filterChips');if(fc)fc.addEventListener('click',e=>{const c=e.target.closest('[data-filter]');if(c)handleChipClick(c);}); $('#btnRefresh').addEventListener('click', () => { refreshPanelData(); });
    // 上传（两处入口）
    $('.upload-button').addEventListener('click', () => $('#aiPdfInput').click());
    $('#aiPdfInput').addEventListener('change', handleResumeUpload);
    const i2=$('#aiPdfInput2');if(i2)i2.addEventListener('change',handleResumeUpload);
    const su=$('#btnSettingsUpload');if(su)su.addEventListener('click',()=>$('#aiPdfInput').click());
    // 全选
    $('#btnSelectAll').addEventListener('click', () => { const sel=filteredJobs.filter(j=>!j.applied); const all=sel.every(j=>selectedIds.has(j.id)); if(all)sel.forEach(j=>selectedIds.delete(j.id)); else sel.forEach(j=>selectedIds.add(j.id)); renderJobList();updateJobCount(); });
    // AI
    $('#btnAI').addEventListener('click', () => { chrome.storage.local.get('aiConfig').then(r=>{const cfg=r.aiConfig||{};if(!cfg.key){toast('请先在设置中配置 API Key','info');openSettings();}else runAiAnalysis();}); });
    // 旧 AI 配置 modal 已废弃——配置统一走设置页 + storage
    // 投递/定时/导出
    $('#btnApply').addEventListener('click',(e)=>{e.stopPropagation();startApply();});
    $('#btnTimer').addEventListener('click',openSchedule);
    const sm=$('#scheduleModal');sm.querySelector('.rba-modal-cancel').addEventListener('click',()=>sm.style.display='none');sm.querySelector('.rba-modal-confirm').addEventListener('click',confirmSchedule);sm.addEventListener('click',e=>{if(e.target===sm)sm.style.display='none';});
    $('#btnExport').addEventListener('click',exportCSV);
    // ===== 设置页事件——打开时绑定，关闭时清理 =====
    function bindSettingsEvents(){const sp=document.getElementById('settingsPageWrap');if(!sp)return;
    const $s=sel=>sp.querySelector(sel);
    // 所有按钮交互已由 openSettings 中的事件委托统一处理
    // 这里只处理 API Key 输入和初始数据
    const ak=$s('#settingsApiKey');if(ak)ak.addEventListener('input',saveSettingsData);const spv=$s('#settingsProvider');if(spv)spv.addEventListener('input',saveSettingsData);const smd=$s('#settingsModel');if(smd)smd.addEventListener('input',saveSettingsData);const sgr=$s('#settingsGreetings');if(sgr)sgr.addEventListener('input',saveSettingsData);
    chrome.storage.local.get(['applyHistory']).then(r=>{const c=(r.applyHistory||[]).length;const hc=$s('#historyCount');if(hc)hc.textContent='共 '+c+' 条记录';});
    }
    chrome.runtime.onMessage.addListener(handleBgMsg);
  }

  // ===== 错误日志辅助 =====
  function logError(source, message, detail) {
    console.error('[一键投递]', source, message, detail);
    chrome.storage.local.get('errorLog').then(r => {
      const logs = r.errorLog || [];
      logs.unshift({ time: new Date().toISOString(), source, message, detail: detail ? String(detail).slice(0, 500) : '' });
      if (logs.length > 50) logs.length = 50;
      chrome.storage.local.set({ errorLog: logs });
    }).catch(() => {});
  }

  // ===== 数据刷新 =====
  async function refreshPanelData() {
    const ad = getAdapter();
    if (!ad) return;
    stopWaterfallWatch(); // 暂停瀑布流防止并发写入 allJobs
    try {
      const st = ad.checkLoginStatus();
      // sitename removed = ad.name;
      const ls=panelEl.querySelector('.rba-loginstatus');if(ls)ls.textContent=st.loggedIn?'已登录':'未登录';
      // login status removed
      await loadFilters();
      // 简历信息从 storage 读取，同步到侧边栏显示
      chrome.storage.local.get('aiConfig').then(r=>{const c=r.aiConfig||{};const t=c.resume||'';const rfn=panelEl.querySelector('.resume-filename');if(rfn&&t)rfn.textContent='已加载简历';const rmeta=panelEl.querySelector('.resume-meta');if(rmeta&&t)rmeta.textContent=t.length+'字 已解析';/* #resumeFileStatus 在 openSettings 时才注入，由 loadSettingsData 更新 */});

      let appliedIds = [];
      try { const r = await chrome.storage.local.get('appliedJobIds'); appliedIds = r.appliedJobIds || []; } catch (e) {}
      jobElementMap.clear();
      seenJobIds.clear();
      const raw = ad.parseSearchResults();
      if (!raw || !raw.length) {
        const jl=panelEl.querySelector('#jobCardsContainer');if(jl)jl.innerHTML='<div class="rba-empty">当前页面未解析到岗位，请确认在搜索结果页</div>';
        // 自动捕获页面 DOM 指纹，用于调试未知站点
        const fp = captureDomFingerprint();
        logError('parseSearchResults', '解析结果为空 — ' + ad.name, JSON.stringify(fp).slice(0, 500));
      }
      allJobs = raw.map(j => {
        if (j.element) jobElementMap.set(j.id, j.element);
        seenJobIds.add(j.id);
        const risk = ad._assessJobRisk ? ad._assessJobRisk(j) : { level: 'low', score: 0, reasons: [] };
        return { id: j.id, title: j.title, company: j.company, url: j.url || '', companyUrl: j.companyUrl || '', salary: j.salary, location: j.location, date: j.date, companyType: j.companyType, jobType: j.jobType, education: j.education || 'none', risk, tags: j.tags, applied: appliedIds.includes(j.id) };
      });
    } catch (e) {
      logError('refreshPanelData', '刷新数据失败', e.message);
    }
    // 防御：确保 allJobs 不会被重复累加（清掉同步可能产生的脏数据）
    allJobs.forEach(j => { delete j._rendered; });
    selectedIds.clear(); applyFilters();
    updateStatsBar();
    autoAiAnalyze();
    startWaterfallWatch();
  }

  // ===== 瀑布流监听 =====
  let waterfallObserver = null;
  let waterfallDebounce = null;

  function startWaterfallWatch() {
    if (!panelVisible) return; // 面板已关闭，不启动
    stopWaterfallWatch();
    waterfallObserver = new MutationObserver(() => {
      clearTimeout(waterfallDebounce);
      waterfallDebounce = setTimeout(syncNewJobs, 600);
    });
    waterfallObserver.observe(document.body, { childList: true, subtree: true });
  }

  function stopWaterfallWatch() {
    if (waterfallObserver) { waterfallObserver.disconnect(); waterfallObserver = null; }
    clearTimeout(waterfallDebounce);
  }

  async function syncNewJobs() {
    const r = await chrome.storage.local.get('settingsData').catch(()=>{});
    if (r && r.settingsData && r.settingsData.waterfall === false) return; // 开关关闭则跳过
    const ad = getAdapter();
    if (!ad) return;
    try {
      let appliedIds = [];
      try { const r = await chrome.storage.local.get('appliedJobIds'); appliedIds = r.appliedJobIds || []; } catch (e) {}
      const raw = ad.parseSearchResults();
      let added = 0;
      for (const j of raw) {
        if (seenJobIds.has(j.id)) continue;
        seenJobIds.add(j.id);
        if (j.element) jobElementMap.set(j.id, j.element);
        const risk = ad._assessJobRisk ? ad._assessJobRisk(j) : { level: 'low', score: 0, reasons: [] };
        allJobs.push({ id: j.id, title: j.title, company: j.company, url: j.url || '', companyUrl: j.companyUrl || '', salary: j.salary, location: j.location, date: j.date, companyType: j.companyType, jobType: j.jobType, education: j.education || 'none', risk, tags: j.tags, applied: appliedIds.includes(j.id) });
        added++;
      }
      if (added > 0) applyFilters();
    } catch (e) { logError('syncNewJobs', '瀑布流同步失败', e.message); }
  }

  // ===== 筛选 =====
  function applyFilters() {
    const df=getChipValue('date');const tf=getChipValue('type');const rf=getChipValue('risk');const ef=getChipValue('edu');const cf=getChipValue('company');const mf=getChipValue('match');
    const dateDays={'24小时内':1,'3天内':3,'7天内':7,'14天内':14,'30天内':30};
    filteredJobs = allJobs.filter(job => {
      if (df !== 'all' && job.dateObj) { const days = (Date.now() - job.dateObj.getTime()) / 86400000; if (days > (dateDays[df]||30)) return false; }
      if (tf !== 'all' && job.jobType !== {全职:'fulltime',实习:'intern',兼职:'parttime'}[tf]) return false;
      if (rf !== 'all') { const jr = (job.risk && job.risk.ai) ? (job.risk.level||'low') : null; if (!jr || jr !== {低风险:'low',中风险:'medium',高风险:'high'}[rf]) return false; }
      if (ef !== 'all') { const lv = { none: 0, 大专: 1, 本科: 2, 硕士: 3, 博士: 4 }; const jl = lv[job.education] !== undefined ? lv[job.education] : (job.education==='associate'?1:job.education==='bachelor'?2:job.education==='master'?3:job.education==='doctor'?4:0); if (jl > (lv[ef]||0)) return false; }
      if (cf !== 'all') { const t={上市:'listed',央国企:'state',外企:'foreign',民营:'private',创业:'startup'}[cf]; if (t && job.risk && job.risk.ai && job.companyType !== t) return false; }
      if (mf !== 'all' && job.matchScore !== undefined) { const min = {'25%以上':25,'50%以上':50,'75%以上':75}[mf]||0; if (job.matchScore < min) return false; }
      if (mf !== 'all' && job.matchScore === undefined) return false;
      return true;
    });
    const ids = new Set(filteredJobs.map(j => j.id));
    for (const id of selectedIds) { if (!ids.has(id)) selectedIds.delete(id); }
    renderJobList(); updateJobCount();
  }

  function renderJobList() {
    const jct = panelEl.querySelector('#jobCountText'); if (jct) jct.textContent = filteredJobs.length;
    const list = panelEl.querySelector('#jobCardsContainer');
    if (!list) return;
    if (!filteredJobs.length) { list.innerHTML = '<div style="padding:40px;text-align:center;color:#8E8E93;font-size:14px">没有匹配的岗位<br><small>打开招聘网站搜索结果页自动识别</small></div>'; return; }
    list.innerHTML = filteredJobs.map(j => {
      const sel = selectedIds.has(j.id); const risk = j.risk || { level: 'low', score: 0, reasons: [] };
      let riskCls='risk-badge--low',riskLabel='低风险',riskDot='risk-dot--low';
      if(!risk.ai){riskCls='risk-badge--mid';riskLabel='未分析';riskDot='risk-dot--mid';}
      else if(risk.level==='high'){riskCls='risk-badge--high';riskLabel='高风险';riskDot='risk-dot--high';}
      else if(risk.level==='medium'){riskCls='risk-badge--mid';riskLabel='中风险';riskDot='risk-dot--mid';}
      else if(risk.level==='analyzing'){riskLabel='分析中';}
      const aiTag=risk.ai?'·AI':'';let cardCls='job-card';
      if(j.applied)cardCls+=' job-card--applied';if(sel)cardCls+=' job-card--selected';
      if(risk.level==='high'&&!j.applied)cardCls+=' job-card--high-risk';
      const chk=j.applied?'checkbox--disabled':(sel?'checkbox--checked':'checkbox--unchecked');
      const reasons=risk.reasons||[];
      const warn=risk.level==='high'&&reasons.length?'<div class="warn-row warn-row--high"><span>⚠ '+esc(reasons.join('; '))+'</span></div>':(risk.level==='medium'&&reasons.length?'<div class="warn-row warn-row--mid"><span>⚠ '+esc(reasons.join('; '))+'</span></div>':'');
      return '<article class="'+cardCls+'" data-job-id="'+esc(j.id)+'" data-selected="'+sel+'"'+(j.applied?' data-disabled="true"':'')+'>'+
        '<div class="card-top-row"><div class="checkbox '+chk+'" data-checkbox="'+esc(j.id)+'"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m9 12l2 2l4-4"/></svg></div>'+
        '<div class="risk-badge '+riskCls+'"><span class="risk-dot '+riskDot+'"></span><span>'+riskLabel+aiTag+'</span></div></div>'+
        '<div class="card-body'+(j.applied?' card-body--tight':'')+'"><span class="job-title'+(j.applied?' job-title--muted':'')+'">'+esc(j.title)+'</span>'+
        '<span class="company-name'+(j.applied?' company-name--muted':'')+'">'+esc(j.company)+(j.location?' · '+esc(j.location):'')+'</span>'+
        '<span class="salary'+(risk.level==='high'?' salary--danger':'')+'">'+esc(j.salary||'')+(j.date?' · '+esc(j.date):'')+(j.jobType?' · '+jobTypeLabel(j.jobType):'')+'</span></div>'+warn+
        '<div class="card-bottom-row"><span class="source-text">'+(currentSiteName||'')+'</span>'+(j.matchScore!==undefined?'<div class="match-row"><span class="match-label">匹配</span><span class="match-value">'+j.matchScore+'</span></div>':'')+'</div></article>';
    }).join('');
    list.querySelectorAll('.job-card').forEach(card=>{if(card.dataset.disabled==='true')return;card.addEventListener('click',e=>{if(e.target.closest('.warn-row'))return;const id=card.dataset.jobId;if(selectedIds.has(id))selectedIds.delete(id);else selectedIds.add(id);renderJobList();updateJobCount();});});
    list.querySelectorAll('[data-checkbox]').forEach(cb=>{const card=cb.closest('.job-card');if(!card||card.dataset.disabled==='true')return;cb.addEventListener('click',e=>{e.stopPropagation();card.click();});});
  }

  function updateJobCount() { const el=panelEl.querySelector('#selectedCountText');if(el)el.textContent='已选 '+selectedIds.size+' 个职位';const et=panelEl.querySelector('#estTime');if(et){const sec=selectedIds.size*4;et.textContent=sec<60?'预计 '+sec+' 秒':'预计 '+Math.round(sec/60)+' 分钟';}const ab=panelEl.querySelector('#selectAllCheckbox');if(ab){const avail=filteredJobs.filter(j=>!j.applied);const allSel=avail.length>0&&avail.every(j=>selectedIds.has(j.id));ab.className='checkbox checkbox--small '+(allSel?'checkbox--checked':'checkbox--unchecked');} }

  function updateStatsBar(){chrome.storage.local.get(['applyHistory']).then(r=>{const h=r.applyHistory||[];let t=0,o=0,f=0;h.forEach(e=>{t+=e.total||0;o+=e.successCount||0;f+=e.failCount||0;});const kpis=panelEl.querySelectorAll('.kpi-value');if(kpis[0])kpis[0].textContent=t;if(kpis[1])kpis[1].textContent=o;if(kpis[2])kpis[2].textContent=f;if(kpis[3])kpis[3].textContent=t>0?Math.round(o/t*100)+'%':'--';}).catch(()=>{});}
  function exportCSV(){chrome.storage.local.get(['applyHistory']).then(r=>{const h=r.applyHistory||[];if(!h.length)return toast('没有可导出的记录','info');const rows=[['时间','站点','总投递','成功','失败']];h.forEach(e=>rows.push([e.time||'',e.siteName||'',e.total||0,e.successCount||0,e.failCount||0]));const csv='\uFEFF'+rows.map(r=>r.map(c=>'"'+String(c).replace(/"/g,'""')+'"').join(',')).join(String.fromCharCode(10));const b=new Blob([csv],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='投递记录_'+new Date().toISOString().slice(0,10)+'.csv';a.click();toast('导出成功','success');}).catch(()=>{});}
  let _saveToastT=null;function saveSettingsData(){const $=s=>panelEl.querySelector(s);const tAI=$('.toggle[data-toggle="ai-enabled"]');const tBP=$('.toggle[data-toggle="breakpoint"]');const tWF=$('.toggle[data-toggle="waterfall"]');const tSch=$('.toggle[data-toggle="schedule"]');const gEl=$('#settingsGreetings');const greetings=(gEl?.value||'').split('\n').map(s=>s.trim()).filter(Boolean).slice(0,3);const d={aiEnabled:tAI?!tAI.classList.contains('toggle--off'):true,breakpoint:tBP?!tBP.classList.contains('toggle--off'):true,waterfall:tWF?!tWF.classList.contains('toggle--off'):true,schedule:tSch?!tSch.classList.contains('toggle--off'):false,greetings,provider:$('#settingsProvider')?.value||'deepseek',model:$('#settingsModel')?.value||'deepseek-chat',batch:parseInt($('#rowBatch .row-value')?.textContent)||10,apiKey:$('#settingsApiKey')?.value||''};const ac={provider:d.provider||'deepseek',endpoint:'',model:d.model,key:d.apiKey,resume:''};chrome.storage.local.get('aiConfig').then(r=>{const old=r.aiConfig||{};ac.resume=old.resume||'';chrome.storage.local.set({settingsData:d,aiConfig:ac});clearTimeout(_saveToastT);_saveToastT=setTimeout(()=>toast('✓ 设置已保存','success'),600);}).catch(()=>{});}
  function loadSettingsData(){chrome.storage.local.get(['settingsData','aiConfig']).then(r=>{const $=s=>panelEl.querySelector(s);const d=r.settingsData||{};const c=r.aiConfig||{};const setToggle=(sel,on)=>{const el=$(sel);if(el){el.classList.toggle('toggle--off',!on);}};setToggle('.toggle[data-toggle="ai-enabled"]',d.aiEnabled!==false);setToggle('.toggle[data-toggle="breakpoint"]',d.breakpoint!==false);setToggle('.toggle[data-toggle="waterfall"]',d.waterfall!==false);setToggle('.toggle[data-toggle="schedule"]',d.schedule===true);const pv=$('#settingsProvider');if(pv)pv.value=d.provider||c.provider||'deepseek';const mv=$('#settingsModel');if(mv)mv.value=d.model||c.model||'deepseek-chat';const bv=$('#rowBatch .row-value');if(bv)bv.textContent=(d.batch||10)+' 条';const ak3=$('#settingsApiKey');if(ak3)ak3.value=d.apiKey||c.key||'';/* 常用语/简历状态由 openSettings 中直接更新 */}).catch(()=>{});}

  // ===== 投递面板操作 =====
  async function startApply() {
    if (!selectedIds.size) return toast('请先勾选要投递的岗位', 'info');
    if (isApplying) return toast('投递已在进行中', 'info');
    const ids = Array.from(selectedIds);
    const ad = getAdapter();
    if (!ad) return toast('当前网站不受支持', 'error');

    // 本地直接执行（content script 中 chrome.tabs 不可用）
    applyQueue = [...ids]; stopRequested = false; isApplying = true;
    updateApplyUI(true); updateProgress(0, ids.length);
    executeApply(ad);

    const names = filteredJobs.filter(j => ids.includes(j.id)).map(j => j.title).slice(0, 3);
    toast(`开始投递 ${ids.length} 个岗位：${names.join('、')}${ids.length>3?'…':''}`, 'success');
  }

  async function stopApply() {
    stopRequested = true; isApplying = false;
    updateApplyUI(false);
    chrome.runtime.sendMessage({ type: 'applyStopped', remaining: applyQueue.length }).catch(() => {});
    toast('已停止投递', 'info');
  }

  // ===== 定时 =====
  function openSchedule() {
    if (!selectedIds.size) return toast('请先勾选岗位', 'info');
    const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(9, 0, 0, 0);
    const pad = n => String(n).padStart(2, '0');
    panelEl.querySelector('#scheduleTime').value = `${t.getFullYear()}-${pad(t.getMonth()+1)}-${pad(t.getDate())}T${pad(t.getHours())}:${pad(t.getMinutes())}`;
    panelEl.querySelector('#scheduleTime').min = new Date().toISOString().slice(0, 16);
    panelEl.querySelector('#scheduleModal').classList.remove('hidden');
  }
  async function confirmSchedule() {
    const v = panelEl.querySelector('#scheduleTime').value; if (!v) return toast('请选择时间', 'info');
    const st = new Date(v).toISOString(); if (new Date(st).getTime() <= Date.now()) return toast('请选未来时间', 'info');
    // 检查定时投递开关
    const sd = (await chrome.storage.local.get('settingsData').catch(()=>{}))?.settingsData || {};
    if (sd.schedule !== true) return toast('请先在设置中开启定时投递', 'info');
    const ids = Array.from(selectedIds); const jobs = filteredJobs.filter(j => ids.includes(j.id)).map(j => ({ id: j.id, title: j.title, company: j.company }));
    try { const resp = await chrome.runtime.sendMessage({ type: 'scheduleApply', jobs, scheduledTime: st, siteUrl: window.location.href, siteName: currentSiteName }); if (resp?.success) { panelEl.querySelector('#scheduleModal').classList.add('hidden'); toast(`已定时：${fmtTime(st)}，${jobs.length} 个岗位`, 'success'); } else toast('失败：'+(resp?.error||''), 'error'); } catch (e) { toast('设置失败', 'error'); }
  }

  // ===== 消息处理 =====
  function handleBgMsg(msg) {
    switch (msg.type) {
      case 'applyProgress': updateProgress(msg.current, msg.total); break;
      case 'applyComplete': isApplying = false; updateApplyUI(false); updateProgress(msg.total, msg.total); toast(`投递完成！成功 ${msg.successCount}，失败 ${msg.failCount}`, msg.failCount ? 'info' : 'success'); break;
      case 'applyStopped': isApplying = false; updateApplyUI(false); break;
    }
  }
  function updateProgress(cur, tot) { const pf=panelEl.querySelector('#progressFill');if(pf)pf.style.width=tot?Math.round(cur/tot*100)+'%':'0%'; }
  function updateApplyUI(on) { const btn=panelEl.querySelector('#btnApply');if(!btn)return;const label=btn.querySelector('.apply-label');if(label)label.textContent=on?'投递中...':'立即投递';btn.disabled=on; }

  // ===== AI 配置与执行 =====
  // saveAiConfig/loadAiConfig 简化为纯 storage 操作，不再触碰旧 modal DOM
  // 设置页通过 saveSettingsData 写入 storage，AI 分析通过 runAiAnalysis 从 storage 读取

  // 自动 AI（面板打开时触发，不阻塞 UI）
  async function autoAiAnalyze() {
    try {
      const r = await chrome.storage.local.get(['aiConfig','settingsData']);
      const cfg = r.aiConfig;
      const sd = r.settingsData || {};
      if (!cfg || !cfg.key || !allJobs.length) return;
      if (sd.aiEnabled === false) return; // 开关关闭则跳过
      await runAiAnalysis();
    } catch (e) { /* 静默 */ }
  }

  const AI_BATCH_SIZE = 10;
  async function runAiAnalysis() {
    // 从 storage 读取配置，不依赖旧 modal DOM
    const cfg = (await chrome.storage.local.get('aiConfig').catch(()=>{}))?.aiConfig || {};
    const key = cfg.key || '';
    if (!key) return toast('请先在设置中配置 API Key', 'info');
    if (!allJobs.length) return toast('没有岗位数据，请先刷新或爬取', 'info');

    const unanalyzed = allJobs.filter(j => !j.risk || !j.risk.ai);
    if (!unanalyzed.length) {
      toast('所有岗位已完成 AI 分析 ✓', 'success');
      return;
    }

    const btn = panelEl.querySelector('#btnAI');
    if (btn) btn.disabled = true;

    const provider = cfg.provider || 'deepseek';
    let endpoint = cfg.endpoint || '';
    const model = cfg.model || '';

    if (!endpoint) {
      if (provider === 'deepseek') endpoint = 'https://api.deepseek.com/chat/completions';
      else if (provider === 'openai') endpoint = 'https://api.openai.com/v1/chat/completions';
    }
    const finalModel = model || (provider === 'deepseek' ? 'deepseek-chat' : provider === 'openai' ? 'gpt-4o-mini' : 'deepseek-chat');
    const resumeText = cfg.resume || '';

    // 取本批次（最多10条未分析的）
    const batch = unanalyzed.slice(0, AI_BATCH_SIZE);
    const remainingAfter = unanalyzed.length - batch.length;
    // 标记为分析中
    batch.forEach(j => { j.risk = { level: 'analyzing', score: 0, reasons: ['AI分析中...'], ai: true }; });
    applyFilters();

    const payload = batch.map(j => ({ id: j.id, title: j.title, company: j.company, salary: j.salary, companyType: j.companyType }));
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'aiAnalyze', jobs: payload, config: { endpoint, model: finalModel, key }, resume: resumeText || undefined });
      if (!resp || resp.error) {
        toast(resp?.error || 'AI 请求失败', 'error');
        batch.forEach(j => { j.risk = { level: 'low', score: 0, reasons: ['分析失败'], ai: true }; });
        applyFilters();
        if (btn) btn.disabled = false;
        return;
      }
      let updated = 0;
      for (const r of (resp.results || [])) {
        const job = allJobs.find(j => j.id === r.id);
        if (job) {
          if (r.risk) job.risk = { level: r.risk.level || 'low', score: r.risk.score || 0, reasons: r.risk.reasons || [], ai: true };
          if (r.companyType && r.companyType !== 'unknown') job.companyType = r.companyType;
          if (r.matchScore !== undefined) job.matchScore = r.matchScore;
          if (r.matchReasons) job.matchReasons = r.matchReasons;
          updated++;
        }
      }
      applyFilters();
      if (remainingAfter > 0) {
        toast(`已分析 ${updated} 个 · 还剩 ${remainingAfter} 个（再点一次继续）`, 'success');
      } else {
        toast('所有岗位 AI 分析完成 ✓', 'success');
      }
    } catch (e) {
      toast('AI 请求失败: ' + e.message, 'error');
      batch.forEach(j => { j.risk = { level: 'low', score: 0, reasons: ['网络错误'], ai: true }; });
      applyFilters();
    }
    if (btn) btn.disabled = false;
  }
  async function saveFilters() { const d={};['date','type','risk','edu','company','match'].forEach(k=>{d[k]=getChipValue(k);});await chrome.storage.local.set({popupFilters:d}).catch(()=>{});}
  async function loadFilters() { try { const r = await chrome.storage.local.get("popupFilters"); const d = r.popupFilters; if (!d) return; ['date','type','risk','edu','company','match'].forEach(k=>{ if(!d[k]||d[k]==='all') return; const chip=document.querySelector('#filterChips [data-filter="'+k+'"]'); if(chip){const labels={date:'日期',type:'类型',risk:'风险',edu:'学历',company:'公司',match:'匹配'};chip.textContent=labels[k]+':'+d[k];chip.classList.toggle('chip--active',true);} }); } catch (e) {} }

  // ===== 工具 =====
  let _toastT = null;
  function toast(msg, type) { const el = panelEl.querySelector('.rba-toast'); el.textContent = msg; el.className = 'rba-toast rba-toast-' + (type || 'info'); el.classList.remove('hidden'); clearTimeout(_toastT); _toastT = setTimeout(() => el.classList.add('hidden'), 3000); }
  function jobTypeLabel(t) { return { fulltime: '全职', intern: '实习', parttime: '兼职' }[t] || t; }
  function eduLabel(e) { return { none: '学历不限', associate: '大专', bachelor: '本科', master: '硕士', doctor: '博士' }[e] || ''; }
  function fmtTime(s) { const d = new Date(s); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; }
  function esc(s) { if (!s) return ''; const d = document.createElement('div'); d.textContent = s; return d.innerHTML; }

  async function handleResumeUpload(e) {
    const file=e.target.files[0];if(!file)return;const ext=file.name.split('.').pop().toLowerCase();toast('正在解析简历...','info');
    try{let text='';
    if(ext==='pdf'){const buf=await file.arrayBuffer();text=await extractPdfText(buf);if(!text.trim()){toast('PDF 未提取到文本——可能是扫描件（图片型 PDF），请导出为图片后上传','error');e.target.value='';return;}}
    else if(ext==='svg'){text=await extractSvgText(file);}
    else if(ext==='png'||ext==='jpg'||ext==='jpeg'){text=await extractImageText(file);}
    else{toast('不支持的文件格式：.'+ext+'（仅支持 PDF/PNG/JPG/SVG）','error');e.target.value='';return;}
    if(text.trim().length>10){const final=text.trim().slice(0,8000);chrome.storage.local.get('aiConfig').then(r=>{const c=r.aiConfig||{};c.resume=final;chrome.storage.local.set({aiConfig:c});});const rfn=panelEl.querySelector('.resume-filename');if(rfn)rfn.textContent=file.name;const rmeta=panelEl.querySelector('.resume-meta');if(rmeta)rmeta.textContent=final.length+'字 已解析';const sd=document.getElementById('settingsPageWrap');if(sd){const rfs=sd.querySelector('#resumeFileStatus');if(rfs)rfs.textContent='已上传 · '+file.name;}toast('简历已解析 ('+final.length+' 字符)','success');}
    else{toast('未能提取到文本','error');}}catch(err){toast('解析失败：'+err.message,'error');}e.target.value='';}
  async function extractSvgText(file){const raw=await file.text();const div=document.createElement('div');div.innerHTML=raw;const texts=[];div.querySelectorAll('text,tspan').forEach(el=>texts.push(el.textContent));return texts.join(' ').replace(/\s+/g,' ').trim();}
  async function extractPdfText(buf) {
    const MAX_SIZE = 10 * 1024 * 1024;
    if (buf.byteLength > MAX_SIZE) throw new Error('PDF 文件过大（最大10MB）');
    const pdfjsLib = globalThis.pdfjsLib || window.pdfjsLib;
    if (!pdfjsLib) throw new Error('PDF 解析库未加载，请重新加载扩展后再试');
    // 指定 worker 地址作为兜底；pdf.worker.min.js 已作为内容脚本加载，
    // pdf.js 会自动走主线程（假 worker）解析，无需真正 new Worker()
    try { pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('vendor/pdf.worker.min.js'); } catch (e) {}
    const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
    const pageTexts = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      let s = '';
      for (const it of tc.items) { s += it.str; if (it.hasEOL) s += '\n'; }
      pageTexts.push(s);
    }
    const text = pageTexts.join('\n');
    extractPdfText._lastDiag = { streams: pdf.numPages, texts: text.length, len: text.length };
    return text;
  }
  async function extractImageText(file){const cfg=await chrome.storage.local.get('aiConfig').then(r=>r.aiConfig||{});if(!cfg.key)throw new Error('请先在设置中配置 API Key');const provider=cfg.provider||'deepseek';let ep=cfg.endpoint;if(!ep){if(provider==='deepseek')ep='https://api.deepseek.com/chat/completions';else ep='https://api.openai.com/v1/chat/completions';}const model=cfg.model||(provider==='deepseek'?'deepseek-chat':'gpt-4o-mini');const buf=await file.arrayBuffer();const bytes=new Uint8Array(buf);let b64='';for(let i=0;i<bytes.length;i++)b64+=String.fromCharCode(bytes[i]);b64=btoa(b64);const mime=file.type||'image/png';const resp=await fetch(ep,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+cfg.key},body:JSON.stringify({model,messages:[{role:'user',content:[{type:'text',text:'请提取这张简历图片中的所有文字内容，只返回提取的纯文本，不要添加任何额外说明。'},{type:'image_url',image_url:{url:'data:'+mime+';base64,'+b64}}]}],max_tokens:4096})});const data=await resp.json();if(data.error)throw new Error(data.error.message||'API 错误');if(data.choices&&data.choices[0])return data.choices[0].message.content.trim();throw new Error('API 返回格式异常');}


  // ============================================================
  
const SETTINGS_HTML = `<div class="settings-nav">
  <div class="nav-left">
    <button class="icon-button" id="btnBack" data-action="back"><svg viewBox="0 0 24 24" fill="none" stroke="#007AFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18l-6-6l6-6"/></svg></button>
    <span class="nav-title">设置</span>
  </div>
  <div style="width:32px;height:32px"></div>
</div>
<main class="settings-scroll">
  <section class="settings-group">
    <div class="group-header">
      <div class="group-header-left">
        <div class="group-icon-wrap group-icon--ai"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l1.9 5.8a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-1.9a2 2 0 0 0 1.3-1.3L12 3z"/></svg></div>
        <span class="group-title">AI 智能分析</span>
      </div>
      <div class="toggle" data-toggle="ai-enabled" data-action="toggle"><div class="toggle-knob"></div></div>
    </div>
    <div class="group-divider"></div>
    <div class="settings-row"><span class="row-label">AI 供应商</span><input type="text" id="settingsProvider" placeholder="deepseek / openai / custom" style="width:160px;height:36px;padding:6px 10px;border-radius:8px;background:#F2F2F7;border:1px solid #E5E5EA;font-size:14px;text-align:right"></div>
    <div class="group-divider"></div>
    <div class="settings-row"><span class="row-label">模型</span><input type="text" id="settingsModel" placeholder="deepseek-chat" style="width:200px;height:36px;padding:6px 10px;border-radius:8px;background:#F2F2F7;border:1px solid #E5E5EA;font-size:14px;text-align:right"></div>
    <div class="group-divider"></div>
    <div class="api-key-row"><span class="api-key-label">API Key</span><input type="password" id="settingsApiKey" placeholder="sk-..." style="width:100%;height:44px;padding:10px 12px;border-radius:10px;background:#F2F2F7;border:1px solid #E5E5EA;font-family:SF Mono,Menlo,monospace;font-size:14px"></div>
    <div class="group-divider"></div>
    <button class="settings-row" id="rowBatch" data-action="batch"><div class="row-label-col"><span class="row-label">单次分析数量</span><span class="row-desc">每次处理 10 条职位</span></div><div class="row-value-row"><span class="row-value">10 条</span><span class="row-chevron"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 6l6 6l-6 6"/></svg></span></div></button>
  </section>
  <section class="settings-group">
    <div class="group-header"><div class="group-header-left"><div class="group-icon-wrap group-icon--apply"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 4v16l13-8z"/></svg></div><span class="group-title">投递设置</span></div></div>
    <div class="settings-row"><div class="row-label-col"><span class="row-label">简历文件</span><span class="row-desc" id="resumeFileStatus">未上传</span></div><button class="change-btn" data-action="upload"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 5v14M7 10l5-5l5 5"/></svg><span class="change-btn-text">更换</span></button></div>
    <div class="group-divider"></div>
    <div class="settings-row"><div class="row-label-col"><span class="row-label">断点续投</span><span class="row-desc">跳转后自动返回继续</span></div><div class="toggle" data-toggle="breakpoint" data-action="toggle"><div class="toggle-knob"></div></div></div>
    <div class="group-divider"></div>
    <div class="settings-row"><div class="row-label-col"><span class="row-label">瀑布流实时同步</span><span class="row-desc">滚动新职位自动出现</span></div><div class="toggle" data-toggle="waterfall" data-action="toggle"><div class="toggle-knob"></div></div></div>
    <div class="group-divider"></div>
    <div class="settings-row"><div class="row-label-col"><span class="row-label">定时投递</span><span class="row-desc">设定时间自动执行投递</span></div><div class="toggle" data-toggle="schedule" data-action="toggle"><div class="toggle-knob"></div></div></div>
  </section>
  <section class="settings-group">
    <div class="group-header"><div class="group-header-left"><div class="group-icon-wrap group-icon--apply"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></div><span class="group-title">BOSS 常用语</span></div></div>
    <div class="settings-row settings-row--vertical">
      <span class="row-desc">投递时随机选一条发送，留空则只打开聊天不发送。建议准备2-3条不同风格的打招呼语，避免被识别为机器人。</span>
      <textarea id="settingsGreetings" rows="3" placeholder="您好，我对贵公司的岗位很感兴趣，希望可以进一步沟通了解~" style="width:100%;min-height:72px;padding:10px 12px;border-radius:10px;background:#F2F2F7;border:1px solid #E5E5EA;font-size:13px;resize:vertical;line-height:1.5"></textarea>
      <span class="row-desc" style="color:#8E8E93">每行一条常用语，最多3条</span>
    </div>
  </section>
  <section class="settings-group">
    <div class="group-header"><div class="group-header-left"><div class="group-icon-wrap group-icon--data"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19h16M4 15l4-6l4 2l4-5l4 4"/></svg></div><span class="group-title">数据管理</span></div></div>
    <button class="settings-row" id="rowExport" data-action="export"><span class="row-label">导出投递记录 (CSV)</span><span class="row-chevron"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 6l6 6l-6 6"/></svg></span></button>
    <div class="group-divider"></div>
    <div class="settings-row" id="rowHistory" data-action="history"><div class="row-label-col"><span class="row-label">投递历史</span><span class="row-desc" id="historyCount">共 0 条记录</span></div><span class="row-chevron"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 6l6 6l-6 6"/></svg></span></div>
    <div class="group-divider"></div>
    <div class="settings-row"><div class="row-label-col"><span class="row-label">已投记录上限</span><span class="row-desc">超过 500 条自动清理</span></div><span class="row-value">500 条</span></div>
    <div class="group-divider"></div>
    <button class="settings-row" id="rowClear" data-action="clear"><span class="row-label row-label--danger" id="clearDataLabel">清空所有数据</span><span class="row-chevron row-chevron--danger"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 6l6 6l-6 6"/></svg></span></button>
  </section>
  <section class="settings-group privacy-group">
    <div class="group-header" style="padding:0"><div class="group-header-left"><div class="group-icon-wrap group-icon--privacy"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11.46 20.846A12 12 0 0 1 3.5 6A12 12 0 0 0 12 3a12 12 0 0 0 8.5 3a12 12 0 0 1-.09 7.06M15 19l2 2l4-4"/></svg></div><span class="group-title">隐私与安全</span></div></div>
    <p class="privacy-desc">所有数据仅存储在本地浏览器，不上传任何服务器。不收集身份信息，不追踪浏览行为，不使用分析工具。AI 分析仅在点击「分析」时发送职位信息。</p>
  </section>
  <div class="version-info"><span class="version-name">批量投递简历 v4.6.0</span></div>
</main>`;
const PANEL_HTML = `
<div class="side-panel" id="sidePanel">

    <!-- ========== 头部栏 ========== -->
    <header class="header-bar">
      <div class="header-left">
        <div class="logo-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M7 4v16l13-8z"/>
          </svg>
        </div>
        <span class="app-title">批量投递</span>
      </div>
      <div class="header-right">
        <button class="icon-button" title="设置" id="btnSettings">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 0 0-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 0 0-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 0 0-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 0 0-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 0 0 1.066-2.573c-.94-1.543.826-3.31 2.37-2.37c1 .608 2.296.07 2.572-1.065"/>
            <path d="M9 12a3 3 0 1 0 6 0a3 3 0 0 0-6 0"/>
          </svg>
        </button>
        <button class="icon-button" title="刷新" id="btnRefresh">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8"/>
            <path d="M3 3v5h5"/>
          </svg>
        </button>
      </div>
    </header>

    <!-- ========== 可滚动内容区 ========== -->
    <main class="scroll-content">

      <!-- 简历状态卡 -->
      <section class="resume-card">
        <div class="resume-info">
          <div class="resume-icon-wrap">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M14 3v4a1 1 0 0 0 1 1h4"/>
              <path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2m-5-10v6"/>
              <path d="M9.5 13.5L12 11l2.5 2.5"/>
            </svg>
          </div>
          <div class="resume-text-info">
            <span class="resume-filename">张明_前端工程师.pdf</span>
            <span class="resume-meta">已解析 · 跨站共享中</span>
          </div>
        </div>
        <button class="upload-button">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 5v14"/>
            <path d="M7 10l5-5l5 5"/>
          </svg>
          <span class="upload-label">更换</span>
        </button>
      </section>

      <!-- 投递统计 -->
      <section class="stat-section">
        <div class="stat-header">
          <span class="section-title">投递统计</span>
          <button class="export-button" id="btnExport">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>
              <path d="M7 11l5 5l5-5"/>
              <path d="M12 5v12"/>
            </svg>
            <span class="export-label">CSV</span>
          </button>
        </div>
        <div class="kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">总投递</span>
            <span class="kpi-value">128</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">成功</span>
            <div class="kpi-value-row">
              <span class="kpi-value kpi-value--success">96</span>
              <span class="kpi-unit">个</span>
            </div>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">失败</span>
            <div class="kpi-value-row">
              <span class="kpi-value kpi-value--danger">32</span>
              <span class="kpi-unit">个</span>
            </div>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">成功率</span>
            <span class="kpi-value kpi-value--accent">75%</span>
          </div>
        </div>
      </section>

      <!-- 筛选栏 -->
      <section class="filter-bar">
        <div class="filter-header">
          <div class="filter-title-row">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z"/>
            </svg>
            <span class="section-title">筛选条件</span>
          </div>
          <div class="active-count" id="activeCount">3</div>
        </div>
        <div class="filter-chips" id="filterChips">
          <button class="chip" data-filter="date">日期:不限</button>
          <button class="chip" data-filter="type">类型:不限</button>
          <button class="chip" data-filter="risk">风险:不限</button>
          <button class="chip" data-filter="edu">学历:不限</button>
          <button class="chip" data-filter="company">公司:不限</button>
          <button class="chip" data-filter="match">匹配:不限</button>
        </div>
      </section>

      <!-- 职位列表 -->
      <section class="job-list-section">
        <div class="job-list-header">
          <div class="job-title-row">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm5-2V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m-4 5v.01"/>
              <path d="M3 13a20 20 0 0 0 18 0"/>
            </svg>
            <span class="section-title">职位列表</span>
            <span class="job-count" id="jobCountText">0</span>
          </div>
          <button class="select-all-row" id="btnSelectAll">
            <span class="select-all-text">全选</span>
            <div class="checkbox checkbox--small checkbox--unchecked" id="selectAllCheckbox">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
                <path d="m9 12l2 2l4-4"/>
              </svg>
            </div>
          </button>
        </div>

        <div class="job-cards-container" id="jobCardsContainer"></div></section>

    </main>

    <!-- ========== 底部操作栏 ========== -->
    <footer class="bottom-action-bar">
      <div class="selected-count-row">
        <span class="selected-count-text" id="selectedCountText">已选 3 个职位</span>
        <span class="selected-est-time" id="estTime">预计 0 秒</span>
      </div>
      <div class="progress-track">
        <div class="progress-fill" id="progressFill"></div>
      </div>
      <div class="button-row">
        <button class="tool-button tool-button--ai" title="AI 分析" id="btnAI">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 3l1.9 5.8a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-1.9a2 2 0 0 0 1.3-1.3L12 3z"/>
          </svg>
          <span class="tool-label tool-label--ai">分析</span>
        </button>
        <button class="tool-button tool-button--timer" title="定时投递" id="btnTimer">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0-18 0"/>
            <path d="M12 7v5l3 3"/>
          </svg>
          <span class="tool-label tool-label--timer">定时</span>
        </button>
        <button class="apply-button" id="btnApply">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M7 4v16l13-8z"/>
          </svg>
          <span class="apply-label">立即投递</span>
        </button>
      </div>
    </footer>

  
    <input type="file" id="aiPdfInput" accept=".pdf,.png,.jpg,.jpeg,.svg" style="display:none">
    <input type="file" id="aiPdfInput2" accept=".pdf,.png,.jpg,.jpeg,.svg" style="display:none">
    <div class="rba-modal" style="display:none" id="scheduleModal">
      <div class="rba-modal-card"><h3>定时投递</h3><input type="datetime-local" id="scheduleTime"><p class="rba-modal-hint">到设定时间后自动投递已选岗位</p><div class="rba-modal-ft"><button class="rba-ghost rba-modal-cancel">取消</button><button class="rba-accent rba-modal-confirm">确认定时</button></div></div>
    </div>
    <div class="rba-toast hidden" id="rbaToast"></div><div id="settingsPageWrap" style="display:none"></div>
  `;

const PANEL_CSS = `
/* ============================================
   设计令牌 — 严格遵循 PRD iOS/HarmonyOS 标准
   ============================================ */
#rba-panel {
  /* 主色系（PRD 6.1） */
  --ios-blue: #007AFF;       /* 主色 */
  --ios-purple: #5856D6;     /* 辅色 */
  --ios-green: #34C759;      /* 成功 */
  --ios-red: #FF3B30;        /* 危险 */
  --ios-orange: #FF9500;     /* 警告 */

  /* 语义色（基于 PRD 派生） */
  --bg-base: #F2F2F7;        /* 侧边栏底色 */
  --bg-card: #FFFFFF;        /* 卡片背景 */
  --bg-glass: rgba(255, 255, 255, 0.85);  /* 毛玻璃头部 */
  --bg-glass-bar: rgba(255, 255, 255, 0.9); /* 毛玻璃底栏 */

  /* 文字色阶 */
  --text-primary: #1C1C1E;   /* 标题 */
  --text-secondary: #636366; /* 副标题 */
  --text-tertiary: #8E8E93;  /* 辅助说明 */
  --text-quaternary: #AEAEB2;/* 已投递等弱化 */
  --text-on-blue: #FFFFFF;  /* 蓝底白字 */

  /* 风险语义色（深色变体，用于徽章文字） */
  --risk-low-text: #248A3D;
  --risk-mid-text: #C77E00;
  --risk-high-text: #D70015;

  /* 描边/分割 */
  --border-default: #D1D1D6;
  --border-soft: #E5E5EA;
  --border-checkbox: #C7C7CC;

  /* 圆角阶梯（PRD 6.1） */
  --radius-card: 16px;
  --radius-button: 10px;
  --radius-chip: 14px;
  --radius-badge: 10px;
  --radius-small: 8px;
  --radius-checkbox: 5px;
  --radius-pill: 9px;

  /* 间距阶梯 */
  --gap-xs: 4px;
  --gap-sm: 6px;
  --gap-md: 8px;
  --gap-lg: 10px;
  --gap-xl: 12px;

  /* 字号阶梯 */
  --fs-xs: 10px;
  --fs-sm: 11px;
  --fs-md: 12px;
  --fs-base: 13px;
  --fs-lg: 14px;
  --fs-xl: 15px;
  --fs-2xl: 16px;
  --fs-3xl: 22px;

  /* 字重（Inter） */
  --fw-regular: 400;
  --fw-medium: 500;
  --fw-semibold: 600;
  --fw-bold: 700;

  /* 字体栈（PRD 6.1） */
  --font-stack: -apple-system, "SF Pro Display", "HarmonyOS Sans SC",
                 "PingFang SC", "Inter", "Helvetica Neue", sans-serif;

  /* 阴影 */
  --shadow-card: 0 1px 3px rgba(0, 0, 0, 0.04);
  --shadow-selected: 0 2px 8px rgba(0, 122, 255, 0.08);
  --shadow-high-risk: 0 1px 3px rgba(255, 59, 48, 0.06);
  --shadow-action-bar: 0 -2px 12px rgba(0, 0, 0, 0.08);
  --shadow-apply: 0 4px 10px rgba(0, 122, 255, 0.3);

  /* 毛玻璃（PRD 6.1） */
  --glass-blur: blur(30px) saturate(200%);
}

/* ============================================
   全局重置
   ============================================ */
*, *::before, *::after {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

html, body {
  height: 100%;
  font-family: var(--font-stack);
  font-size: var(--fs-lg);
  color: var(--text-primary);
  background: var(--bg-base);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

button {
  font-family: inherit;
  border: none;
  background: none;
  cursor: pointer;
  color: inherit;
}

/* ============================================
   侧边栏容器 — PRD clamp 弹性宽度
   ============================================ */
.side-panel {
  /* PRD 6.3: clamp(380px, 34vw, 500px) */
  width: clamp(380px, 34vw, 500px);
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-base);
  overflow: hidden;
  margin: 0 auto;
  border: 1px solid var(--border-soft);
}

/* ============================================
   头部栏 — 毛玻璃
   ============================================ */
.header-bar {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: var(--gap-lg);
  height: 56px;
  padding: 14px;
  background: var(--bg-glass);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  flex-shrink: 0;
}

.header-left {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: var(--gap-md);
}

.logo-icon {
  width: 28px;
  height: 28px;
  background: var(--ios-blue);
  border-radius: var(--radius-small);
  display: flex;
  align-items: center;
  justify-content: center;
}

.logo-icon svg {
  width: 16px;
  height: 16px;
}

.app-title {
  font-size: var(--fs-2xl);
  font-weight: var(--fw-semibold);
  color: var(--text-primary);
}

.header-right {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: var(--gap-xs);
}

.icon-button {
  width: 32px;
  height: 32px;
  border-radius: var(--radius-button);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s ease;
}

.icon-button:hover {
  background: rgba(0, 0, 0, 0.05);
}

.icon-button svg {
  width: 20px;
  height: 20px;
  color: var(--text-secondary);
}

/* ============================================
   可滚动内容区
   ============================================ */
.scroll-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--gap-xl);
  padding: var(--gap-xl);
  overflow-y: auto;
  overflow-x: hidden;
}

/* ============================================
   简历状态卡片
   ============================================ */
.resume-card {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: var(--gap-lg);
  background: var(--bg-card);
  border-radius: var(--radius-card);
  padding: var(--gap-lg);
  box-shadow: var(--shadow-card);
}

.resume-info {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: var(--gap-lg);
}

.resume-icon-wrap {
  width: 40px;
  height: 40px;
  border-radius: var(--radius-button);
  background: rgba(0, 122, 255, 0.12);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.resume-icon-wrap svg {
  width: 20px;
  height: 20px;
  color: var(--ios-blue);
}

.resume-text-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.resume-filename {
  font-size: var(--fs-lg);
  font-weight: var(--fw-medium);
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.resume-meta {
  font-size: var(--fs-sm);
  color: var(--text-tertiary);
}

.upload-button {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: var(--gap-xs);
  height: 32px;
  padding: 0 var(--gap-md);
  background: var(--ios-blue);
  border-radius: var(--radius-button);
  color: var(--text-on-blue);
  flex-shrink: 0;
  transition: opacity 0.2s ease;
}

.upload-button:hover {
  opacity: 0.88;
}

.upload-button svg {
  width: 14px;
  height: 14px;
}

.upload-label {
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
}

/* ============================================
   统计区
   ============================================ */
.stat-section {
  display: flex;
  flex-direction: column;
  gap: var(--gap-md);
}

.stat-header {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

.section-title {
  font-size: var(--fs-base);
  font-weight: var(--fw-semibold);
  color: var(--text-secondary);
}

.export-button {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 3px;
  color: var(--ios-blue);
}

.export-button svg {
  width: 14px;
  height: 14px;
}

.export-label {
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
}

.kpi-grid {
  display: grid;
  /* 单行四列布局 */
  grid-template-columns: repeat(4, 1fr);
  gap: var(--gap-md);
}

.kpi-card {
  display: flex;
  flex-direction: column;
  gap: var(--gap-xs);
  background: var(--bg-card);
  border-radius: var(--radius-small);
  padding: var(--gap-xl);
  box-shadow: var(--shadow-card);
}

.kpi-label {
  font-size: var(--fs-sm);
  color: var(--text-tertiary);
}

.kpi-value {
  font-size: var(--fs-3xl);
  font-weight: var(--fw-bold);
  color: var(--text-primary);
  line-height: 1.2;
}

.kpi-value--success { color: var(--ios-green); }
.kpi-value--danger  { color: var(--ios-red); }
.kpi-value--accent { color: var(--ios-purple); }

.kpi-value-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: var(--gap-xs);
}

.kpi-unit {
  font-size: var(--fs-md);
  font-weight: var(--fw-regular);
  color: var(--text-tertiary);
}

/* ============================================
   筛选栏
   ============================================ */
.filter-bar {
  display: flex;
  flex-direction: column;
  gap: var(--gap-md);
}

.filter-header {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

.filter-title-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 5px;
}

.filter-title-row svg {
  width: 14px;
  height: 14px;
  color: var(--text-secondary);
}

.active-count {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  background: var(--ios-blue);
  border-radius: var(--radius-pill);
  color: var(--text-on-blue);
  font-size: var(--fs-xs);
  font-weight: var(--fw-bold);
}

.filter-chips {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: var(--gap-sm);
  flex-wrap: wrap;
}

.chip {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding: 0 var(--gap-md);
  border-radius: var(--radius-chip);
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
  transition: all 0.2s ease;
  white-space: nowrap;
}

.chip--active {
  background: var(--ios-blue);
  color: var(--text-on-blue);
}

.chip--idle {
  background: var(--bg-card);
  color: var(--text-primary);
  border: 1px solid var(--border-default);
}

.chip--idle:hover {
  background: #F9F9F9;
}

/* ============================================
   职位列表区
   ============================================ */
.job-list-section {
  display: flex;
  flex-direction: column;
  gap: var(--gap-sm);
  flex: 1;
}

.job-list-header {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

.job-title-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 5px;
}

.job-title-row svg {
  width: 14px;
  height: 14px;
  color: var(--text-secondary);
}

.job-count {
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
  color: var(--text-tertiary);
}

.select-all-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: var(--gap-xs);
  color: var(--ios-blue);
}

.select-all-text {
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
}

/* 勾选框 — 通用 */
.checkbox {
  width: 20px;
  height: 20px;
  border-radius: var(--radius-checkbox);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: all 0.2s ease;
}

.checkbox svg {
  width: 14px;
  height: 14px;
}

.checkbox--checked {
  background: var(--ios-blue);
}

.checkbox--checked svg {
  color: var(--text-on-blue);
}

.checkbox--unchecked {
  background: transparent;
  border: 1.5px solid var(--border-checkbox);
}

.checkbox--disabled {
  background: var(--border-checkbox);
}

.checkbox--disabled svg {
  color: var(--text-on-blue);
}

/* 全选小勾选框 */
.checkbox--small {
  width: 18px;
  height: 18px;
  border-radius: var(--gap-xs);
}

.checkbox--small svg {
  width: 12px;
  height: 12px;
}

.job-cards-container {
  display: flex;
  flex-direction: column;
  gap: var(--gap-sm);
}

/* ============================================
   职位卡片
   ============================================ */
.job-card {
  display: flex;
  flex-direction: column;
  gap: var(--gap-md);
  background: var(--bg-card);
  border-radius: 14px;
  padding: var(--gap-xl);
  border: 1px solid var(--border-soft);
  box-shadow: var(--shadow-card);
  transition: all 0.2s ease;
}

.job-card--selected {
  border: 1.5px solid var(--ios-blue);
  box-shadow: var(--shadow-selected);
}

.job-card--applied {
  background: var(--bg-base);
  opacity: 0.7;
}

.job-card--high-risk {
  border: 1px solid var(--ios-red);
  box-shadow: var(--shadow-high-risk);
}

.card-top-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

.card-body {
  display: flex;
  flex-direction: column;
  gap: var(--gap-xs);
}

.card-body--tight {
  gap: 3px;
}

.job-title {
  font-size: var(--fs-xl);
  font-weight: var(--fw-semibold);
  color: var(--text-primary);
}

.job-title--muted {
  font-size: var(--fs-lg);
  color: var(--text-tertiary);
}

.company-name {
  font-size: var(--fs-md);
  color: var(--text-secondary);
}

.company-name--muted {
  color: var(--text-quaternary);
}

.salary {
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
  color: var(--ios-orange);
}

.salary--muted {
  color: var(--text-quaternary);
}

.salary--danger {
  color: var(--ios-red);
}

/* 风险徽章 */
.risk-badge {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: var(--radius-badge);
  font-size: var(--fs-xs);
  font-weight: var(--fw-semibold);
}

.risk-badge--low {
  background: rgba(52, 199, 89, 0.15);
  color: var(--risk-low-text);
}

.risk-badge--mid {
  background: rgba(255, 149, 0, 0.15);
  color: var(--risk-mid-text);
}

.risk-badge--high {
  background: rgba(255, 59, 48, 0.15);
  color: var(--risk-high-text);
}

.risk-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.risk-dot--low  { background: var(--ios-green); }
.risk-dot--mid  { background: var(--ios-orange); }
.risk-dot--high { background: var(--ios-red); }

/* 已投递徽章 */
.applied-badge {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 3px;
  padding: 4px;
  border-radius: var(--radius-small);
  background: rgba(142, 142, 147, 0.2);
  font-size: var(--fs-xs);
  font-weight: var(--fw-semibold);
  color: var(--text-secondary);
}

.applied-badge svg {
  width: 10px;
  height: 10px;
}

/* AI 警告行 */
.warn-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 5px;
  padding: 6px;
  border-radius: var(--radius-small);
  font-size: var(--fs-sm);
  font-weight: var(--fw-medium);
}

.warn-row svg {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}

.warn-row--mid {
  background: rgba(255, 149, 0, 0.08);
  color: var(--risk-mid-text);
}

.warn-row--high {
  background: rgba(255, 59, 48, 0.08);
  color: var(--risk-high-text);
}

.warn-row--mid svg  { color: var(--ios-orange); }
.warn-row--high svg { color: var(--ios-red); }

.card-bottom-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

.source-text {
  font-size: var(--fs-sm);
  color: var(--text-tertiary);
}

.match-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 3px;
}

.match-label {
  font-size: var(--fs-sm);
  color: var(--text-tertiary);
}

.match-value {
  font-size: var(--fs-base);
  font-weight: var(--fw-bold);
  color: var(--ios-purple);
}

/* ============================================
   底部操作栏 — 毛玻璃固定
   ============================================ */
.bottom-action-bar {
  display: flex;
  flex-direction: column;
  gap: var(--gap-md);
  padding: var(--gap-xl);
  background: var(--bg-glass-bar);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  box-shadow: var(--shadow-action-bar);
  flex-shrink: 0;
}

.selected-count-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

.selected-count-text {
  font-size: var(--fs-base);
  font-weight: var(--fw-medium);
  color: var(--text-primary);
}

.selected-est-time {
  font-size: var(--fs-md);
  color: var(--text-tertiary);
}

.progress-track {
  width: 100%;
  height: 6px;
  background: var(--border-soft);
  border-radius: 3px;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  width: 50%;
  background: var(--ios-blue);
  border-radius: 3px;
  transition: width 0.5s cubic-bezier(0.25, 0.1, 0.25, 1);
}

.button-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: var(--gap-md);
}

/* AI 分析 / 定时 按钮 */
.tool-button {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  width: 48px;
  height: 48px;
  background: var(--bg-base);
  border-radius: 12px;
  flex-shrink: 0;
  transition: opacity 0.2s ease;
}

.tool-button:hover {
  opacity: 0.8;
}

.tool-button svg {
  width: 20px;
  height: 20px;
}

.tool-button--ai svg { color: var(--ios-purple); }
.tool-button--timer svg { color: var(--text-primary); }

.tool-label {
  font-size: 9px;
  font-weight: var(--fw-medium);
}

.tool-label--ai { color: var(--ios-purple); }
.tool-label--timer { color: var(--text-primary); }

/* 立即投递 主按钮 */
.apply-button {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: var(--gap-sm);
  flex: 1;
  height: 48px;
  background: var(--ios-blue);
  border-radius: 12px;
  color: var(--text-on-blue);
  box-shadow: var(--shadow-apply);
  transition: opacity 0.2s ease;
}

.apply-button:hover {
  opacity: 0.9;
}

.apply-button:active {
  transform: scale(0.98);
}

.apply-button svg {
  width: 18px;
  height: 18px;
}

.apply-label {
  font-size: var(--fs-2xl);
  font-weight: var(--fw-semibold);
}

/* ============================================
   响应式微调 — 窄屏优化
   ============================================ */
@media (max-width: 400px) {
  .kpi-grid {
    /* 窄屏回落到两列 */
    grid-template-columns: 1fr 1fr;
  }

  .filter-chips {
    overflow-x: auto;
    flex-wrap: nowrap;
    padding-bottom: 2px;
  }
}

/* 滚动条美化 */
.scroll-content::-webkit-scrollbar {
  width: 6px;
}

.scroll-content::-webkit-scrollbar-track {
  background: transparent;
}

.scroll-content::-webkit-scrollbar-thumb {
  background: var(--border-default);
  border-radius: 3px;
}

.scroll-content::-webkit-scrollbar-thumb:hover {
  background: var(--text-tertiary);
}

/* ===== Ardot Settings ===== */
/* ============================================
   设置页 — 复用侧边栏设计令牌
   ============================================ */

/* ---------- 设置页容器 ---------- */
.settings-page {
  width: clamp(380px, 34vw, 500px);
  height: 100vh;
  max-height: 100vh;
  display: flex;
  flex-direction: column;
  background: var(--bg-card);
  overflow: hidden;
  margin: 0 auto;
  box-shadow: 0 0 0 1px var(--border-soft);
}

/* ---------- 导航栏（毛玻璃） ---------- */
.settings-nav {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: var(--gap-lg);
  height: 56px;
  padding: 14px;
  background: var(--bg-glass);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  flex-shrink: 0;
}

.nav-left {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: var(--gap-md);
}

.nav-title {
  font-size: var(--fs-2xl);
  font-weight: var(--fw-semibold);
  color: var(--text-primary);
}

/* ---------- 可滚动内容 ---------- */
.settings-scroll {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 16px;
  overflow-y: auto;
  overflow-x: hidden;
  background: var(--bg-base);
}

/* ---------- 分组卡（iOS Grouped Table） ---------- */
.settings-group {
  display: flex;
  flex-direction: column;
  gap: 0;
  background: var(--bg-card);
  border-radius: var(--radius-card);
  overflow: hidden;
  box-shadow: var(--shadow-card);
}

/* 分组头（带图标 + 标题 + 可选开关） */
.group-header {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: var(--gap-lg);
  padding: 14px;
}

.group-header-left {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: var(--gap-md);
}

.group-icon-wrap {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.group-icon-wrap svg {
  width: 16px;
  height: 16px;
}

.group-icon--ai     { background: rgba(88, 86, 214, 0.12); }
.group-icon--ai svg { color: var(--ios-purple); }
.group-icon--apply     { background: rgba(0, 122, 255, 0.12); }
.group-icon--apply svg { color: var(--ios-blue); }
.group-icon--data     { background: rgba(52, 199, 89, 0.12); }
.group-icon--data svg { color: var(--ios-green); }
.group-icon--privacy     { background: rgba(0, 122, 255, 0.12); }
.group-icon--privacy svg { color: var(--ios-blue); }

.group-title {
  font-size: var(--fs-xl);
  font-weight: var(--fw-semibold);
  color: var(--text-primary);
}

/* ---------- 分割线 ---------- */
.group-divider {
  height: 1px;
  background: var(--border-soft);
  margin-left: 14px;
}

/* ---------- 通用设置行 ---------- */
.settings-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: var(--gap-lg);
  padding: 14px;
  min-height: 44px; /* PRD 6.1 最小触控目标 */
}

.settings-row--vertical {
  flex-direction: column;
  align-items: stretch;
  gap: var(--gap-md);
}

.row-label {
  font-size: var(--fs-xl);
  font-weight: var(--fw-regular);
  color: var(--text-primary);
}

.row-label--danger {
  color: var(--ios-red);
}

.row-label-col {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.row-desc {
  font-size: var(--fs-md);
  color: var(--text-tertiary);
}

.row-value {
  font-size: var(--fs-xl);
  color: var(--text-tertiary);
}

/* 行右侧箭头组 */
.row-value-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: var(--gap-xs);
  flex-shrink: 0;
}

.row-chevron svg {
  width: 16px;
  height: 16px;
  color: var(--border-checkbox);
}

.row-chevron--danger svg {
  color: var(--ios-red);
}

/* ---------- 开关（iOS Toggle） ---------- */
.toggle {
  width: 44px;
  height: 26px;
  border-radius: 13px;
  background: var(--ios-green);
  position: relative;
  flex-shrink: 0;
  cursor: pointer;
  transition: background 0.2s ease;
}

.toggle--off {
  background: var(--border-soft);
}

.toggle-knob {
  width: 22px;
  height: 22px;
  border-radius: 11px;
  background: var(--bg-card);
  position: absolute;
  top: 2px;
  left: 20px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.15);
  transition: left 0.2s cubic-bezier(0.25, 0.1, 0.25, 1);
}

.toggle--off .toggle-knob {
  left: 2px;
}

/* ---------- API Key 输入框 ---------- */
.api-key-row {
  display: flex;
  flex-direction: column;
  gap: var(--gap-md);
  padding: 14px;
}

.api-key-label {
  font-size: var(--fs-base);
  color: var(--text-secondary);
}

.api-key-input-box {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: var(--gap-md);
  width: 100%;
  height: 40px;
  padding: 10px;
  border-radius: var(--radius-button);
  background: var(--bg-base);
}

.api-key-value {
  font-size: var(--fs-lg);
  font-weight: var(--fw-medium);
  color: var(--text-primary);
  font-family: "SF Mono", "Menlo", monospace;
  letter-spacing: 0.5px;
}

.api-key-value--hidden {
  letter-spacing: 2px;
}

.eye-toggle {
  width: 18px;
  height: 18px;
  cursor: pointer;
  flex-shrink: 0;
}

.eye-toggle svg {
  width: 18px;
  height: 18px;
  color: var(--text-tertiary);
}

/* ---------- 简历更换按钮 ---------- */
.change-btn {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: var(--gap-xs);
  height: 30px;
  padding: 0 var(--gap-md);
  border-radius: var(--radius-small);
  background: var(--ios-blue);
  color: var(--text-on-blue);
  flex-shrink: 0;
  transition: opacity 0.2s ease;
}

.change-btn:hover {
  opacity: 0.88;
}

.change-btn svg {
  width: 14px;
  height: 14px;
}

.change-btn-text {
  font-size: var(--fs-md);
  font-weight: var(--fw-medium);
}

/* ---------- 隐私说明卡 ---------- */
.privacy-group {
  display: flex;
  flex-direction: column;
  gap: var(--gap-md);
  padding: 14px;
}

.privacy-desc {
  font-size: var(--fs-base);
  color: var(--text-secondary);
  line-height: 1.5;
}

/* ---------- 版本信息 ---------- */
.version-info {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 2px 0 0;
}

.version-name {
  font-size:11px;font-weight:400;color:var(--text-quaternary);line-height:1.2
}

.version-number {
  font-size:11px;color:var(--text-quaternary);line-height:1.2
}

/* ---------- 滚动条美化 ---------- */
.settings-scroll::-webkit-scrollbar {
  width: 6px;
}

.settings-scroll::-webkit-scrollbar-track {
  background: transparent;
}

.settings-scroll::-webkit-scrollbar-thumb {
  background: var(--border-default);
  border-radius: 3px;
}


#rba-panel{position:fixed;top:12px;right:12px;bottom:12px;width:clamp(380px,34vw,500px);z-index:2147483646;border-radius:16px;font-family:var(--font-stack,-apple-system,"SF Pro Display","HarmonyOS Sans SC","PingFang SC",sans-serif);font-size:14px;color:var(--text-primary,#1C1C1E);user-select:none;overflow:hidden;box-shadow:0 0 30px rgba(0,0,0,.12)}
#rba-panel *{box-sizing:border-box}
#rba-panel.rba-collapsed{transform:translateX(calc(100% + 24px))}
#rba-panel button,#rba-panel select,#rba-panel input,#rba-panel textarea{font-family:inherit;outline:none}
#rba-panel select,#rba-panel input,#rba-panel textarea{font-size:13px;color:var(--text-primary,#1C1C1E);background:rgba(242,242,247,.6);border:1px solid var(--border-soft,#E5E5EA);border-radius:10px;padding:9px 12px;transition:all .2s}
#rba-panel select:focus,#rba-panel input:focus,#rba-panel textarea:focus{border-color:var(--ios-blue,#007AFF);box-shadow:0 0 0 4px rgba(0,122,255,.08);background:#fff}
#rba-panel textarea{min-height:80px;line-height:1.5;resize:vertical}
.hidden{display:none!important}
#rba-panel .settings-page-wrap{position:absolute;inset:0;z-index:5;background:#F2F2F7;border-radius:16px;display:flex;flex-direction:column}
#rba-panel .settings-page{width:100%;height:100%;display:flex;flex-direction:column;border-radius:16px;overflow:hidden;background:#F2F2F7}
#rba-panel .settings-scroll{position:absolute!important;top:56px!important;left:0!important;right:0!important;bottom:0!important;overflow-y:scroll!important;padding:10px 12px 12px;display:flex;flex-direction:column;gap:14px;background:#F2F2F7}#rba-panel .settings-scroll>*{flex-shrink:0}
#rba-panel .settings-nav{position:absolute;top:0;left:0;right:0;z-index:2;display:flex;flex-direction:row;align-items:center;justify-content:space-between;height:56px;padding:14px;background:rgba(255,255,255,.85);backdrop-filter:blur(30px);-webkit-backdrop-filter:blur(30px);border-radius:16px 16px 0 0;border-bottom:1px solid #E5E5EA}
.api-key-input:focus{border-color:#007AFF;box-shadow:0 0 0 4px rgba(0,122,255,.08);outline:none;background:#fff}
.rba-modal{position:fixed;inset:0;background:rgba(0,0,0,.3);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);z-index:2147483647;display:flex;align-items:flex-start;justify-content:center;padding-top:60px;overflow-y:auto}
.rba-modal-card{background:rgba(255,255,255,.95);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border:1px solid rgba(255,255,255,.5);border-radius:20px;padding:24px;width:360px;box-shadow:0 24px 48px rgba(0,0,0,.15)}
.rba-modal-hdr{display:flex;align-items:center;justify-content:space-between;margin-bottom:16px}
.rba-modal-hdr h3{font-size:18px;font-weight:700}
.rba-modal-x{width:28px;height:28px;border-radius:14px;border:none;background:rgba(142,142,147,.08);cursor:pointer}
.rba-modal-card h3{font-size:17px;font-weight:700;margin-bottom:16px}
.rba-modal-card input{width:100%;padding:12px 14px;border:1px solid rgba(60,60,67,.12);border-radius:10px;font-size:14px;margin-bottom:12px;min-height:48px}
.rba-modal-hint{font-size:13px;color:#8E8E93;margin:12px 0 22px;line-height:1.5}
.rba-modal-ft{display:flex;align-items:center;gap:10px;margin-top:10px;justify-content:flex-end}
.rba-frow{display:flex;align-items:center;gap:10px;margin-bottom:10px}
.rba-frow label{width:50px;flex-shrink:0;font-size:12px;font-weight:500;color:#8E8E93}
.rba-frow select,.rba-frow input{flex:1;min-height:44px}
.rba-frow-col{flex-direction:column;align-items:stretch}
.rba-frow-col label{width:auto;display:flex;align-items:center;justify-content:space-between}
.rba-frow-col textarea{width:100%;margin-top:8px}
.rba-accent{padding:9px 20px;background:#007AFF;color:#fff;border:none;border-radius:10px;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap;min-height:44px}
.rba-accent:hover{background:#0070e9}
.rba-ghost{padding:6px 12px;background:none;border:1px solid rgba(60,60,67,.12);border-radius:10px;font-size:11px;cursor:pointer;color:#8E8E93;min-height:36px}
.rba-ghost:hover{background:rgba(0,122,255,.06);color:#007AFF;border-color:#007AFF}
.rba-ghost-sm{padding:5px 10px;background:none;border:none;font-size:11px;cursor:pointer;color:#007AFF;border-radius:10px;min-height:32px}
.rba-toast{position:fixed;top:80px;left:50%;transform:translateX(-50%);padding:12px 28px;border-radius:24px;font-size:13px;font-weight:600;z-index:2147483647;box-shadow:0 12px 32px rgba(0,0,0,.15);pointer-events:none;backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px)}
.rba-toast-success{background:rgba(52,199,89,.9);color:#fff}
.rba-toast-error{background:rgba(255,59,48,.9);color:#fff}
.rba-toast-info{background:rgba(0,122,255,.9);color:#fff}
#rba-panel ::-webkit-scrollbar{width:5px}
#rba-panel ::-webkit-scrollbar-track{background:transparent}
#rba-panel ::-webkit-scrollbar-thumb{background:rgba(142,142,147,.15);border-radius:3px}
`;

  // ===== SPA 路由监听 =====
  let lastUrl = window.location.href, urlCheckTimer = null, spaPollTimer = null;
  function onUrlChange() {
    const now = window.location.href;
    if (now === lastUrl) return;
    lastUrl = now;
    clearTimeout(urlCheckTimer);
    urlCheckTimer = setTimeout(() => { if (panelVisible && panelEl) { refreshPanelData(); toast('页面已切换，岗位列表已刷新', 'info'); } }, 800);
  }
  function startSpaPoll() { if (!spaPollTimer) spaPollTimer = setInterval(() => { if (window.location.href !== lastUrl) onUrlChange(); }, 1000); }
  function stopSpaPoll() { clearInterval(spaPollTimer); spaPollTimer = null; }
  const _pushState = history.pushState;
  history.pushState = function (...args) { _pushState.apply(this, args); onUrlChange(); };
  const _replaceState = history.replaceState;
  history.replaceState = function (...args) { _replaceState.apply(this, args); onUrlChange(); };
  window.addEventListener('popstate', onUrlChange);
  window.addEventListener('hashchange', onUrlChange);

  // ===== 断点续投恢复 =====
  async function resumePendingApply() {
    try {
      const r = await chrome.storage.local.get(['pendingQueue', 'pendingSearchUrl', 'pendingTotal', 'pendingDone', 'pendingResults']);
      const queue = r.pendingQueue;
      if (!queue || !queue.length) return;
      const ad = getAdapter();
      if (!ad || !ad.isSearchPage()) {
        // P1-1: 验证检测——页面出现验证码/安全验证时暂停
        if (/安全验证|访问过于频繁|请完成验证|验证码|异常请求|security-check/.test(document.body.innerText||'')) {
          console.warn('[安全] 检测到验证，投递已暂停');
          await chrome.storage.local.remove(['pendingQueue','pendingSearchUrl','pendingTotal','pendingDone','pendingResults']).catch(()=>{});
          return;
        }
        // 聊天页 → 先 CDP 发送常用语，再返回搜索页
        const sd = (await chrome.storage.local.get('settingsData').catch(()=>{}))?.settingsData || {};
        const greetings = sd.greetings || [];
        // P1-2: HR去重——提取当前聊天URL中的HR标识
        const hrId = window.location.href.match(/\/chat\/([^?&#]+)/)?.[1] || window.location.href;
        let ledger = (await chrome.storage.local.get('chatDeliveryLedger').catch(()=>{}))?.chatDeliveryLedger || {};
        // 清理7天前的记录
        const now = Date.now();
        for (const k of Object.keys(ledger)) { if (now - ledger[k] > 7*86400000) delete ledger[k]; }
        if (greetings.length && r.pendingSearchUrl) {
          if (ledger[hrId]) {
            // 已向该HR发送过，直接跳过
            setTimeout(() => { window.location.href = r.pendingSearchUrl; }, 1000);
            return;
          }
          try {
            await sleep(2500);
            // 找输入框 + focus
            let input = document.querySelector('[contenteditable="true"], textarea, [class*="chat-input"], [placeholder*="消息"], [placeholder*="输入"]');
            if (!input) {
              const allEditable = document.querySelectorAll('[contenteditable="true"], textarea');
              if (allEditable.length) input = allEditable[0];
            }
            if (input) {
              input.focus();
              await sleep(300);
              const msg = greetings[Math.floor(Math.random() * greetings.length)];
              // CDP insertText（浏览器层面的真实输入）
              try {
                await chrome.runtime.sendMessage({ type: 'CDP_INSERT_TEXT', text: msg });
              } catch (e) {
                // CDP 不可用时降级为 DOM 输入
                if (input.isContentEditable) { input.textContent = msg; input.dispatchEvent(new Event('input',{bubbles:true})); }
                else { input.value = msg; input.dispatchEvent(new Event('input',{bubbles:true})); }
              }
              await sleep(1000 + Math.random() * 1500);
              // P0-2: 找发送按钮并点击
              let sendBtn = document.querySelector('[class*="send"], [class*="btn-send"]');
              if (!sendBtn) {
                const btns = document.querySelectorAll('button');
                for (const b of btns) { if (/发送|发送消息/.test(b.textContent)) { sendBtn = b; break; } }
              }
              if (sendBtn) {
                sendBtn.click();
                // P1-2: 记录到 HR 发送账本
                ledger[hrId] = Date.now();
                chrome.storage.local.set({ chatDeliveryLedger: ledger }).catch(()=>{});
                // P0-2: 等消息气泡出现确认发送成功
                const beforeCount = document.querySelectorAll('[class*="message"], [class*="msg"], [class*="bubble"], [class*="chat-item"]').length;
                for (let w = 0; w < 12; w++) {
                  await sleep(500);
                  const afterCount = document.querySelectorAll('[class*="message"], [class*="msg"], [class*="bubble"], [class*="chat-item"]').length;
                  if (afterCount > beforeCount) break; // 检测到新消息
                }
              }
            }
          } catch (e) {}
        }
        if (r.pendingSearchUrl) {
          setTimeout(() => { window.location.href = r.pendingSearchUrl; }, greetings.length ? 1500 : 2000);
        }
        return;
      }
      // 在搜索结果页 → 确保面板打开 + 清理断点并继续
      if (!panelEl) createPanel();
      if (!panelVisible) { panelVisible = true; panelEl.classList.remove('rba-collapsed'); setPageMargin(true); }
      await chrome.storage.local.remove(['pendingQueue', 'pendingSearchUrl', 'pendingTotal', 'pendingDone', 'pendingResults']).catch(() => {});
      await sleep(1500);
      // 重新解析页面获取最新的 DOM 元素引用
      await refreshPanelData();
      // 恢复队列：跳过已完成的（queue[0]就是触发跳转的那个）
      const resumeQueue = queue.slice(1);
      if (!resumeQueue.length) {
        isApplying = false; updateApplyUI(false);
        toast('所有岗位已完成 ✓', 'success');
        return;
      }
      applyQueue = resumeQueue;
      stopRequested = false;
      isApplying = true;
      updateApplyUI(true);
      updateProgress(r.pendingDone || 0, r.pendingTotal || queue.length);
      toast(`继续投递（剩余 ${queue.length} 个岗位）`, 'info');
      executeApply(ad);
    } catch (e) { /* 静默 */ }
  }

  // ===== DOM 指纹诊断（用于调试未知站点的选择器） =====
  function captureDomFingerprint() {
    const fp = { url: window.location.href, hostname: window.location.hostname, pathname: window.location.pathname, containers: [], topClasses: [], jobLikeElements: 0 };
    try {
      // 收集所有 class 名及其出现次数
      const clsCount = {};
      document.querySelectorAll('[class]').forEach(el => {
        const cls = String(el.className || '');
        cls.split(/\s+/).filter(Boolean).forEach(c => {
          clsCount[c] = (clsCount[c] || 0) + 1;
        });
      });
      // 取出现次数最多的 30 个 class，过滤掉常见的框架类
      const skipSet = new Set(['clearfix','container','wrapper','row','col','active','hidden','show','hide','visible','disabled','selected','hover','focus','open','close','left','right','center','top','bottom','animated','fade','slide','transition','loading','loaded','empty','error','success','warning','info']);
      fp.topClasses = Object.entries(clsCount)
        .filter(([c]) => !skipSet.has(c.toLowerCase()) && c.length > 1)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 30)
        .map(([c, n]) => `${c}(${n})`);
      // 找子元素 ≥3 的容器（潜在的岗位列表）
      document.querySelectorAll('ul, ol, [class*="list"], [class*="List"], [class*="wrap"], [class*="Wrap"], [class*="container"], [class*="box"], section, main, article, [class*="result"], [class*="content"]').forEach(el => {
        const children = el.children;
        if (children.length >= 3) {
          const tagCounts = {};
          Array.from(children).forEach(c => { tagCounts[c.tagName] = (tagCounts[c.tagName] || 0) + 1; });
          const dominantTag = Object.entries(tagCounts).sort((a, b) => b[1] - a[1])[0];
          if (dominantTag && dominantTag[1] >= 3) {
            fp.containers.push({
              tag: el.tagName,
              cls: String(el.className || '').slice(0, 80),
              childCount: children.length,
              childTag: dominantTag[0],
              childTagCount: dominantTag[1],
              sampleChildCls: Array.from(children).slice(0, 3).map(c => String(c.className || '').slice(0, 60))
            });
          }
        }
      });
      // 只保留最有可能是岗位列表的容器（子元素 class 名有规律的）
      fp.containers = fp.containers
        .filter(c => c.childCount >= 3 && c.childCount <= 200)
        .sort((a, b) => b.childCount - a.childCount)
        .slice(0, 10);
      // 统计"看起来像岗位卡片"的元素数量
      fp.jobLikeElements = document.querySelectorAll('[class*="job"], [class*="position"], [class*="item"], [class*="card"], [class*="list-item"]').length;
    } catch (e) { fp.error = e.message; }
    return fp;
  }
  setTimeout(async () => {
    const ad = getAdapter();
    if (ad && ad.isSearchPage()) {
      chrome.runtime.sendMessage({ type: 'pageReady', siteName: ad.name, isSearchPage: true }).catch(() => {});
      // 检查是否有未完成的断点
      await resumePendingApply();
    }
  }, 1500);
  console.log('[一键投递] 已加载，站点:', getAdapter()?.name || '未识别');
})();
