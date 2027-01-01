(() => {
  if (window.self === window.top || window.__cbMirrorLoaded) return;
  window.__cbMirrorLoaded = true;

  let replaying = false;
  let lastScrollAt = 0;
  let lastInputAt = 0;
  const appStateListeners = [];

  function getSelector(el) {
    if (!el || el === document.body || el === document.documentElement) return null;
    if (el.id) return `#${CSS.escape(el.id)}`;
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && parts.length < 6) {
      let sel = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift(`#${CSS.escape(cur.id)}`);
        break;
      }
      const parent = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        if (siblings.length > 1) sel += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
      }
      parts.unshift(sel);
      cur = parent;
    }
    return parts.join(' > ');
  }

  function postEv(ev) {
    try {
      const payload = Object.assign({}, ev, { depth: Number(ev.depth || 1) });
      window.parent.postMessage({ type: 'CB_INNER_OUT', ev: payload }, '*');
    } catch {}
  }

  window.__cbSync = {
    send: (stateObj) => {
      if (replaying) return;
      postEv({ kind: 'app_state', state: stateObj });
    },
    onReceive: (fn) => {
      if (typeof fn === 'function') appStateListeners.push(fn);
    }
  };

  window.addEventListener('scroll', () => {
    if (replaying) return;
    const now = performance.now();
    if (now - lastScrollAt < 50) return;
    lastScrollAt = now;
    postEv({ kind: 'scroll', x: window.scrollX, y: window.scrollY });
  }, { passive: true });

  document.addEventListener('scroll', (e) => {
    if (replaying || e.target === document) return;
    const now = performance.now();
    if (now - lastScrollAt < 50) return;
    lastScrollAt = now;
    const selector = getSelector(e.target);
    if (selector) {
      postEv({ kind: 'el_scroll', selector, top: e.target.scrollTop, left: e.target.scrollLeft });
    }
  }, { capture: true, passive: true });

  document.addEventListener('click', (e) => {
    if (replaying || e.isTrusted === false) return;
    if (e.target && e.target.closest && e.target.closest('[data-cb-no-click]')) return;
    const target = e.target.closest('button, a, [onclick], [data-nav], input, select, textarea, label, [data-key]') || e.target;
    const selector = getSelector(target);
    if (selector) postEv({ kind: 'click', selector });
  }, true);

  document.addEventListener('keydown', (e) => {
    if (replaying || e.isTrusted === false) return;
    const tag = (e.target?.tagName || '').toUpperCase();
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    postEv({
      kind: 'keydown',
      key: e.key,
      code: e.code,
      keyCode: e.keyCode || 0,
      which: e.which || 0,
      shiftKey: Boolean(e.shiftKey)
    });
  }, true);

  function sendInputSync(target) {
    if (replaying) return;
    const selector = getSelector(target);
    if (!selector) return;
    const tag = (target.tagName || '').toLowerCase();
    if (!['input', 'textarea', 'select'].includes(tag)) return;
    const payload = { kind: 'input', selector };
    if (target.type === 'checkbox' || target.type === 'radio') payload.checked = Boolean(target.checked);
    else payload.value = target.value;
    postEv(payload);
  }

  document.addEventListener('input', (e) => {
    if (replaying) return;
    const now = performance.now();
    if (now - lastInputAt < 40) return;
    lastInputAt = now;
    sendInputSync(e.target);
  }, true);

  document.addEventListener('change', (e) => {
    sendInputSync(e.target);
  }, true);

  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d) return;

    // Forward child iframe events up to CoBrowser parent
    if (d.type === 'CB_INNER_OUT' && d.ev && e.source !== window.parent) {
      const fwd = Object.assign({}, d.ev, { depth: Number(d.ev.depth || 1) + 1 });
      postEv(fwd);
      return;
    }

    if (d.type !== 'CB_INNER_IN' || !d.ev) return;

    // Forward nested events down to child iframes
    const depth = Number(d.ev.depth || 1);
    if (depth > 1) {
      const fwd = Object.assign({}, d.ev, { depth: depth - 1 });
      document.querySelectorAll('iframe').forEach((fr) => {
        try { fr.contentWindow?.postMessage({ type: 'CB_INNER_IN', ev: fwd }, '*'); } catch {}
      });
      return;
    }

    replaying = true;
    try {
      const ev = d.ev;
      if (ev.kind === 'scroll') {
        window.scrollTo({ top: Number(ev.y || 0), left: Number(ev.x || 0), behavior: 'auto' });
      } else if (ev.kind === 'el_scroll' && ev.selector) {
        const el = document.querySelector(ev.selector);
        if (el) { el.scrollTop = Number(ev.top || 0); el.scrollLeft = Number(ev.left || 0); }
      } else if (ev.kind === 'click' && ev.selector) {
        const el = document.querySelector(ev.selector);
        if (el) el.click();
      } else if (ev.kind === 'keydown' && ev.key) {
        const target = document.activeElement && document.activeElement !== document.body ? document.activeElement : document.body;
        target.dispatchEvent(new KeyboardEvent('keydown', {
          key: ev.key,
          code: ev.code || '',
          keyCode: Number(ev.keyCode || 0),
          which: Number(ev.which || 0),
          shiftKey: Boolean(ev.shiftKey),
          bubbles: true,
          cancelable: true
        }));
      } else if (ev.kind === 'input' && ev.selector) {
        const el = document.querySelector(ev.selector);
        if (el) {
          if (typeof ev.checked === 'boolean') el.checked = ev.checked;
          else if (typeof ev.value === 'string') el.value = ev.value;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
      } else if (ev.kind === 'app_state' && ev.state) {
        appStateListeners.forEach((fn) => { try { fn(ev.state); } catch {} });
      }
    } catch {}
    setTimeout(() => { replaying = false; }, 60);
  });
})();
