import type { Verdict } from '../types';

/**
 * The on-page overlay of the visual mode ("ATTACK 3/10 - NoSQL operator injection - OWASP A03" -> "BLOCKED (EVT-...)").
 *
 * The in-page script is a plain STRING on purpose: `page.evaluate(fn)` serialises `fn.toString()`, and tsx/esbuild injects
 * helpers (`__name`) into function bodies that do not exist in the browser. A string cannot be mangled.
 * It uses DOM + CSSOM only (`el.style.cssText`, never `<style>` or `setAttribute('style')`), so it also works under a strict CSP,
 * and the CSP is never bypassed (`bypassCSP` would void the XSS proof). The host lives in a shadow root so page CSS cannot touch it,
 * is attached after hydration (so React never sees it during hydration) and is re-attached if the page removes it.
 */

export type BannerMode = 'info' | 'attack' | 'blocked' | 'mitigated' | 'vulnerable' | 'inconclusive' | 'admin';

export interface BannerState {
  mode: BannerMode;
  /** main line */
  title: string;
  /** second line (payload, the app's own message ...) */
  sub?: string;
  /** progress (attack index / total) */
  step?: number;
  total?: number;
}

export function attackTitle(index: number, total: number, name: string, owasp: string): string {
  return `ATTACK ${index}/${total}  ·  ${name}  ·  OWASP ${owasp}`;
}

export function resultTitle(verdict: Verdict, ref?: string | null): string {
  switch (verdict) {
    case 'BLOCKED':
      return `🛡 BLOCKED${ref ? ` (${ref})` : ''}`;
    case 'MITIGATED':
      return `🛡 MITIGATED${ref ? ` (${ref})` : ''}`;
    case 'VULNERABLE':
      return '⚠ VULNERABLE';
    case 'INCONCLUSIVE':
      return '? INCONCLUSIVE';
    default:
      return 'SKIPPED';
  }
}

export function modeForVerdict(verdict: Verdict): BannerMode {
  switch (verdict) {
    case 'BLOCKED':
      return 'blocked';
    case 'MITIGATED':
      return 'mitigated';
    case 'VULNERABLE':
      return 'vulnerable';
    default:
      return 'inconclusive';
  }
}

/** Source of the init script (runs in every document of the context). */
export const BANNER_SOURCE = `
(() => {
  if (window.__savoraSim) return;
  var KEY = '__savora_sim_banner_state';
  var COLORS = {
    info:         ['#7a5b12', '#fff3cf', 'NOTICE'],
    attack:       ['#16324f', '#e8f1fb', 'ATTACKING'],
    blocked:      ['#14633a', '#e6f6ec', 'DEFENCE HELD'],
    mitigated:    ['#13566b', '#e4f4f8', 'DEFENCE HELD'],
    vulnerable:   ['#8e1d12', '#fdeae7', 'WARNING'],
    inconclusive: ['#7a5b12', '#fff3cf', 'INCONCLUSIVE'],
    admin:        ['#3b2a63', '#efe9fb', 'SECURITY CENTER']
  };
  var state = { mode: 'info', title: '', sub: '', step: 0, total: 0 };
  try { var saved = sessionStorage.getItem(KEY); if (saved) state = JSON.parse(saved); } catch (e) {}
  var host = null, parts = null;

  function css(el, text) { el.style.cssText = text; return el; }

  function build() {
    host = document.createElement('div');
    css(host, 'all:initial;position:fixed;top:0;left:0;right:0;z-index:2147483647;pointer-events:none;');
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    var bar = css(document.createElement('div'), 'box-sizing:border-box;display:flex;align-items:center;gap:14px;padding:9px 16px;font:600 15px/1.25 Segoe UI,system-ui,Arial,sans-serif;color:#fff;box-shadow:0 3px 14px rgba(0,0,0,.35);border-bottom:3px solid rgba(255,255,255,.35);');
    var tag = css(document.createElement('span'), 'flex:none;font:700 11px/1 Consolas,monospace;letter-spacing:.12em;padding:5px 8px;border-radius:5px;background:rgba(255,255,255,.18);');
    var text = css(document.createElement('div'), 'flex:1;min-width:0;');
    var title = css(document.createElement('div'), 'font-size:17px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;');
    var sub = css(document.createElement('div'), 'font:500 13px/1.3 Consolas,monospace;opacity:.92;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;');
    var brand = css(document.createElement('span'), 'flex:none;font:700 12px/1 Georgia,serif;letter-spacing:.14em;opacity:.85;');
    brand.textContent = 'SAVORA SHIELD TEST';
    var prog = css(document.createElement('div'), 'height:4px;background:rgba(255,255,255,.25);');
    var fill = css(document.createElement('div'), 'height:4px;width:0;background:#fff;transition:width .4s;');
    prog.appendChild(fill);
    text.appendChild(title); text.appendChild(sub);
    bar.appendChild(tag); bar.appendChild(text); bar.appendChild(brand);
    var wrap = css(document.createElement('div'), 'all:initial;display:block;');
    wrap.appendChild(bar); wrap.appendChild(prog);
    root.appendChild(wrap);
    parts = { bar: bar, tag: tag, title: title, sub: sub, fill: fill };
  }

  function render() {
    if (!parts) return;
    var c = COLORS[state.mode] || COLORS.info;
    parts.bar.style.background = c[0];
    parts.tag.textContent = c[2];
    parts.title.textContent = state.title || '';
    parts.sub.textContent = state.sub || '';
    parts.sub.style.display = state.sub ? 'block' : 'none';
    parts.fill.style.width = state.total ? Math.round((state.step / state.total) * 100) + '%' : '0';
  }

  function ready() { return document.readyState === 'complete' && performance.now() > 1400; }

  // force is used when the runner (after typing into the page, i.e. after hydration) asks for a banner explicitly.
  function ensure(force) {
    if (!document.documentElement) return;
    if (force ? document.readyState !== 'complete' : !ready()) return;
    if (!host || !host.isConnected) {
      if (!host) build();
      (document.body || document.documentElement).appendChild(host);
    }
    render();
  }

  window.__savoraSim = {
    set: function (s) {
      state = { mode: s.mode || 'info', title: s.title || '', sub: s.sub || '', step: s.step || 0, total: s.total || 0 };
      try { sessionStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
      ensure(true);
    },
    clear: function () {
      state = { mode: 'info', title: '', sub: '', step: 0, total: 0 };
      try { sessionStorage.removeItem(KEY); } catch (e) {}
      if (host && host.isConnected) host.remove();
    },
    get: function () { return state; }
  };

  // Records CSP violations so the visual runner can report them under AT-CFG-01.
  document.addEventListener('securitypolicyviolation', function (e) {
    (window.__cspv = window.__cspv || []).push({ d: e.violatedDirective, b: String(e.blockedURI || '').slice(0, 90) });
  });

  setInterval(function () { if (state.title) ensure(false); }, 400);
})();
`;
