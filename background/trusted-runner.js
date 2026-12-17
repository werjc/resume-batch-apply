/**
 * trusted-runner.js —— 执行「页面内脚本做不了、必须走真事件」的填充动作
 *
 * 背景：北森 phoenix 的两个控件对合成事件免疫：
 *   1) 日期（`.phoenix-calendar-input`）—— 合成赋值会被写成错值（2004-10-01 → 2004-01-10）
 *   2) 地区级联的「确定」按钮（`.phoenix-button`）—— 合成点击不触发提交
 * 内容脚本把这类动作交给后台，后台用 chrome.debugger（CDP）产生**可信输入/点击**。
 *
 * 依赖：cdp-utils.js（cdpClick / cdpInsertText / cdpEnter / cdpType / sleep）
 */

async function clearFocusedField(tabId) {
  const target = { tabId };
  // Ctrl+A 全选 → Delete 清空
  await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
    type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2,
  }).catch(() => {});
  await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
    type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2,
  }).catch(() => {});
  await sleep(60);
  await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
    type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8,
  }).catch(() => {});
  await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
    type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8,
  }).catch(() => {});
  await sleep(60);
}

/**
 * @param {number} tabId
 * @param {Array<{kind:'click'|'type', x:number, y:number, text?:string, label?:string}>} jobs
 * @returns {Promise<{done:number, results:Array}>}
 */
async function runTrustedJobs(tabId, jobs) {
  const results = [];
  // 先确保页面可见，否则后面所有 CDP 合成事件都会被 Chrome 丢弃
  await ensurePageActive({ tabId });
  await sleep(120);
  for (const job of jobs || []) {
    const one = { label: job.label || '', kind: job.kind || 'click', ok: false };
    try {
      if (job.kind === 'click') {
        one.ok = !!(await cdpClick(tabId, job.x, job.y));
      } else if (job.text != null) {
        // 先点中目标输入框（可信点击 → 真正拿到焦点）
        await cdpClick(tabId, job.x, job.y);
        await sleep(180);
        await clearFocusedField(tabId);
        if (typeof cdpInsertText === 'function') one.ok = !!(await cdpInsertText(tabId, String(job.text)));
        else one.ok = !!(await cdpType(tabId, String(job.text)));
        await sleep(150);
        await cdpEnter(tabId);
      }
    } catch (e) {
      one.error = String(e && e.message ? e.message : e);
    }
    results.push(one);
    await sleep(220);
  }
  return { done: results.filter((r) => r.ok).length, results };
}
