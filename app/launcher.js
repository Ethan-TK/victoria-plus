// The launcher: a button on the VEC page that opens the app full-screen. The app lives in a shadow root, so neither the VEC
// page's styles nor its security policy touch it.
(() => {
  if (window.__vicPlus) return;
  window.__vicPlus = true;
  const start = () => {
    const btn = document.createElement('button');
    btn.textContent = 'VictoriaDesk';
    btn.setAttribute('style', 'all:initial;position:fixed;right:14px;bottom:14px;z-index:2147482999;padding:12px 18px;border-radius:999px;background:#0b2a55;color:#fff;font:700 14px system-ui,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.35);cursor:pointer');
    document.body.appendChild(btn);
    const host = document.createElement('div');
    host.id = 'vd-host';
    host.style.cssText = 'display:none;position:fixed;inset:0;z-index:2147483000';
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<style>' + VD_CSS + '</style><div class="app dark">' + VD_HTML + '</div>';
    window.__vdRoot = shadow;
    let started = false;
    const open = () => {
      host.style.display = 'block'; document.documentElement.style.overflow = 'hidden'; btn.style.display = 'none';
      if (!started) { started = true; (0, eval)('0'); VD_APP(); } else VDX.start();
    };
    window.__vdClose = () => { host.style.display = 'none'; document.documentElement.style.overflow = ''; btn.style.display = ''; VDX.stop(); };
    btn.onclick = open;
    addEventListener('keydown', e => { if (e.key === 'Escape' && host.style.display === 'block' && !shadow.querySelector('dialog[open]')) window.__vdClose(); });
  };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
})();
