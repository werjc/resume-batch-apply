/**
 * CDP (Chrome DevTools Protocol) 工具模块
 *
 * 使用 chrome.debugger API 在浏览器层面模拟真实用户操作，
 * 产生 isTrusted=true 的事件，绕过招聘网站的 JS 层反爬检测。
 *
 * 核心能力：
 *   1. CDP 鼠标点击（三段式：pressed → released）
 *   2. CDP 键盘输入（逐字符 keyDown → char → keyUp）
 *   3. CDP 文本粘贴（通过剪贴板）
 *   4. CDP 节点操作（聚焦、滚动、获取文本）
 *   5. MAIN world 注入执行
 */

// ========== 调试器会话管理 ==========

/** @type {Map<number, Promise<void>>} tabId → 操作队列锁 */
const cdpLocks = new Map();

/**
 * 获取 tab 的 CDP 锁，确保同一 tab 同一时间只有一个 CDP 操作
 * @param {number} tabId
 * @returns {Promise<() => void>} resolve 后返回 unlock 函数
 */
async function acquireCdpLock(tabId) {
  while (cdpLocks.has(tabId)) {
    await cdpLocks.get(tabId).catch(() => {});
  }
  let unlock;
  const lock = new Promise(resolve => { unlock = resolve; });
  cdpLocks.set(tabId, lock);
  return () => {
    cdpLocks.delete(tabId);
    unlock();
  };
}

/**
 * 安全地 attach CDP 调试器
 * @param {object} target - { tabId }
 * @returns {Promise<boolean>} 是否 attach 成功（或已 attach）
 */
async function safeAttach(target) {
  try {
    await chrome.debugger.attach(target, '1.3');
    return true;
  } catch (e) {
    // "Another debugger is already attached" → 这也是正常的，继续
    if (/already attached|Cannot attach|DevTools/i.test(e.message)) {
      return true; // 已有调试器附着，不算错误
    }
    console.warn('[CDP] 无法附着调试器:', e.message);
    return false;
  }
}

/**
 * 安全地 detach CDP 调试器
 * @param {object} target - { tabId }
 */
/**
 * 让页面进入「可见 + 有焦点」状态（2026-11-24 实测坑 #1）
 *
 * Chrome 会丢弃 CDP 合成的鼠标/键盘事件，除非目标页的 document.visibilityState
 * 是 'visible'。后台标签页 / 被最小化的窗口 / 无头会话里它常是 'hidden'，
 * 表现就是「点了没反应、事件监听器一个都没收到」。
 * Page.bringToFront 不够；必须 Page.setWebLifecycleState + Emulation.setFocusEmulationEnabled。
 *
 * @param {{tabId:number}} target
 */
async function ensurePageActive(target) {
  try {
    await chrome.debugger.sendCommand(target, 'Page.enable').catch(() => {});
    await chrome.debugger.sendCommand(target, 'Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
    await chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    return true;
  } catch (e) {
    return false;
  }
}

async function safeDetach(target) {
  try {
    await chrome.debugger.detach(target);
  } catch (e) {
    // 静默——可能已被 detach
  }
}

// ========== 核心输入操作 ==========

/**
 * CDP 鼠标点击——在浏览器层面模拟真实鼠标操作
 * 产生 isTrusted=true 的 click 事件
 *
 * @param {number} tabId
 * @param {number} x - 视口 x 坐标
 * @param {number} y - 视口 y 坐标
 * @returns {Promise<boolean>}
 */
async function cdpClick(tabId, x, y) {
  const unlock = await acquireCdpLock(tabId);
  const target = { tabId };
  try {
    if (!await safeAttach(target)) throw new Error('attach 失败');
    await ensurePageActive(target);

    // 先确保 tab 获得焦点
    await chrome.debugger.sendCommand(target, 'Page.bringToFront').catch(() => {});

    // 三段式鼠标点击（moved → pressed → released）
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved', x, y,
    });
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
      type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1,
    });
    // 模拟真实点击的微观延迟（50-150ms）
    await sleep(60 + Math.random() * 80);
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
      type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1,
    });

    return true;
  } catch (e) {
    console.error('[CDP] 点击失败:', e.message);
    return false;
  } finally {
    await safeDetach(target);
    unlock();
  }
}

/**
 * CDP 键盘输入——逐字符模拟真实键盘输入
 * 每个字符依次执行 keyDown → char → keyUp
 *
 * @param {number} tabId
 * @param {string} text - 要输入的文本
 * @param {object} [opts]
 * @param {number} [opts.charDelayMs=60] - 每个字符间的延迟（毫秒）
 * @returns {Promise<boolean>}
 */
async function cdpType(tabId, text, opts = {}) {
  const charDelay = opts.charDelayMs || 40 + Math.random() * 60;
  const unlock = await acquireCdpLock(tabId);
  const target = { tabId };
  try {
    if (!await safeAttach(target)) throw new Error('attach 失败');
    await ensurePageActive(target);

    for (const char of text) {
      // keyDown
      await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
        type: 'keyDown',
        text: char,
        unmodifiedText: char,
        key: char,
      }).catch(() => {});
      // char（文本实际插入）
      await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
        type: 'char',
        text: char,
        unmodifiedText: char,
        key: char,
      }).catch(() => {});
      // keyUp
      await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
        type: 'keyUp',
        text: char,
        unmodifiedText: char,
        key: char,
      }).catch(() => {});

      // 模拟人类打字节奏
      await sleep(charDelay);
    }

    return true;
  } catch (e) {
    console.error('[CDP] 输入失败:', e.message);
    return false;
  } finally {
    await safeDetach(target);
    unlock();
  }
}

/**
 * CDP 按 Enter 键
 * @param {number} tabId
 * @returns {Promise<boolean>}
 */
async function cdpEnter(tabId) {
  const unlock = await acquireCdpLock(tabId);
  const target = { tabId };
  try {
    if (!await safeAttach(target)) throw new Error('attach 失败');
    await ensurePageActive(target);

    await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
      type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13,
    });
    await sleep(30 + Math.random() * 30);
    await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13,
    });

    return true;
  } catch (e) {
    console.error('[CDP] 回车失败:', e.message);
    return false;
  } finally {
    await safeDetach(target);
    unlock();
  }
}

// ========== MAIN world 注入 ==========

/**
 * 在页面的 MAIN 世界中执行 JavaScript
 * 这允许直接访问 React/Vue 内部状态，绕过 CSP 和 DOM 事件伪造检测
 *
 * @param {number} tabId
 * @param {Function|string} fn - 要执行的函数或代码字符串
 * @param {any[]} [args] - 传递给函数的参数
 * @returns {Promise<any>}
 */
async function executeInMainWorld(tabId, fn, args = []) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: typeof fn === 'function' ? fn : new Function(`return (${fn})(...arguments)`),
      args,
    });
    return results?.[0]?.result ?? null;
  } catch (e) {
    console.error('[CDP] MAIN world 执行失败:', e.message);
    return null;
  }
}

/**
 * 在 MAIN 世界中 React-aware 地设置 input 值
 * 使用原型 native setter + _valueTracker + 事件分发
 *
 * @param {number} tabId
 * @param {string} elementSelector - CSS 选择器
 * @param {string} value - 要设置的值
 * @returns {Promise<boolean>}
 */
async function cdpSetInputValueReact(tabId, elementSelector, value) {
  return executeInMainWorld(tabId, (selector, text) => {
    const el = document.querySelector(selector);
    if (!el) return false;

    // 聚焦元素
    el.focus();

    // 尝试绕过 React 的受控组件拦截
    const proto = el.tagName === 'TEXTAREA'
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value');

    // 清空
    if (nativeSetter?.set) {
      nativeSetter.set.call(el, '');
    } else {
      el.value = '';
    }
    // 触发 React 内部追踪器更新
    try { el._valueTracker?.setValue?.(''); } catch (e) {}

    // 逐字符设置新值（每字符触发事件，模拟真实输入）
    if (nativeSetter?.set) {
      nativeSetter.set.call(el, text);
    } else {
      el.value = text;
    }
    try { el._valueTracker?.setValue?.(''); } catch (e) {}

    // 分发事件通知 React/Vue
    el.dispatchEvent(new Event('beforeinput', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    el.dispatchEvent(new CompositionEvent('compositionend', {
      bubbles: true, composed: true, data: text,
    }));

    // 手动触发 React 的 onChange（针对合成事件系统）
    try {
      const fiberKey = Object.keys(el).find(k => k.startsWith('__reactFiber'));
      if (fiberKey && el[fiberKey]) {
        const fiber = el[fiberKey];
        let props = fiber.memoizedProps || fiber.pendingProps || {};
        if (props.onChange) {
          props.onChange({ target: el, currentTarget: el });
        }
        if (props.onInput) {
          props.onInput({ target: el, currentTarget: el });
        }
      }
    } catch (e) {}

    return true;
  }, [elementSelector, value]);
}

/**
 * CDP Input.insertText——在光标处插入文本（最自然的输入方式）
 * 比逐字符键入更快，但仍是浏览器层面的真实输入事件
 * @param {number} tabId
 * @param {string} text
 * @returns {Promise<boolean>}
 */
async function cdpInsertText(tabId, text) {
  const unlock = await acquireCdpLock(tabId);
  const target = { tabId };
  try {
    if (!await safeAttach(target)) throw new Error('attach 失败');
    await ensurePageActive(target);
    await chrome.debugger.sendCommand(target, 'Input.insertText', { text });
    return true;
  } catch (e) {
    console.error('[CDP] insertText 失败:', e.message);
    return false;
  } finally {
    await safeDetach(target);
    unlock();
  }
}

// ========== 辅助 ==========

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// 导出（供 service-worker.js 使用）
// 注意：importScripts 加载后，这些函数在全局作用域可见
