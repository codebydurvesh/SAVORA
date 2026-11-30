import { OWASP_LABELS, SUITE_TITLES } from '../catalogue';
import { mergeByAttack, type MergedResult } from '../score';
import type { AttackResult, Evidence, RunReport, SuiteId, Verdict } from '../types';
import { platformOutcomeText } from '../upstream';

/**
 * Self-contained HTML pentest report: ONE file, CSS only, no JavaScript (so an attack string that somehow reached the
 * report cannot execute), <details> for expanders and a print stylesheet. Every dynamic string passes through escapeHtml.
 */

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Makes invisible characters (zero-width, control, bidi) visible as \uXXXX so a payload is shown exactly as sent. */
export function visible(value: string, max = 600): string {
  let out = '';
  for (const ch of value.length > max ? `${value.slice(0, max)}...` : value) {
    const code = ch.codePointAt(0) ?? 0;
    if ((code < 0x20 && ch !== '\n' && ch !== '\t') || (code >= 0x7f && code <= 0x9f) || (code >= 0x200b && code <= 0x200f) || (code >= 0x2028 && code <= 0x202e) || (code >= 0x2060 && code <= 0x2064) || code === 0xfeff) {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
    } else out += ch;
  }
  return out;
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}...` : s);

const VERDICT_CLASS: Record<Verdict, string> = {
  BLOCKED: 'v-blocked',
  MITIGATED: 'v-mitigated',
  VULNERABLE: 'v-vulnerable',
  INCONCLUSIVE: 'v-inconclusive',
  SKIPPED: 'v-skipped',
};

function badge(v: Verdict): string {
  return `<span class="badge ${VERDICT_CLASS[v]}">${escapeHtml(v)}</span>`;
}

const SHOT_RE = /^[A-Za-z0-9+/=]+$/;

function screenshot(ev: Evidence, alt: string): string {
  if (!ev.screenshot || ev.screenshot.length > 700_000 || !SHOT_RE.test(ev.screenshot)) return '';
  return `<figure class="shot"><img alt="${escapeHtml(alt)}" src="data:image/jpeg;base64,${ev.screenshot}"><figcaption>Screenshot taken by the visual simulator</figcaption></figure>`;
}

function kv(rows: [string, string | undefined | null][]): string {
  const body = rows
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`)
    .join('');
  return body ? `<table class="kv"><tbody>${body}</tbody></table>` : '';
}

function evidenceTable(ev: Evidence): string {
  const refs = ev.refs && ev.refs.length > 0 ? ev.refs : ev.ref ? [ev.ref] : [];
  const verified = ev.refVerified === true ? 'found in the Security Center feed' : ev.refVerified === false ? 'NOT found in the feed' : (ev.refs ?? []).length > 0 ? 'not verified (no admin evidence)' : undefined;
  const facts = ev.facts ? Object.entries(ev.facts).map(([k, v]) => `${k}=${v}`).join(', ') : undefined;
  const headers = ev.headers ? Object.entries(ev.headers).map(([k, v]) => `${k}: ${v}`).join('\n') : '';
  return (
    kv([
      ['HTTP status', ev.status !== undefined ? String(ev.status) : undefined],
      ['Answering layer', ev.layer],
      ['Event reference', refs.length > 0 ? refs.slice(0, 6).join(', ') + (refs.length > 6 ? ` (+${refs.length - 6})` : '') : undefined],
      ['Audit trail', verified],
      ['Latency', ev.latencyMs !== undefined ? `${ev.latencyMs} ms${ev.baselineMs !== undefined ? ` (baseline ${ev.baselineMs} ms)` : ''}` : undefined],
      ['Session cookie issued', ev.sessionCookie === undefined ? undefined : ev.sessionCookie ? 'YES' : 'no'],
      ['GET /api/auth/me', ev.meStatus === undefined || ev.meStatus === null ? undefined : String(ev.meStatus)],
      ['Retry-After', ev.retryAfterSec ? `${ev.retryAfterSec} s` : undefined],
      ['Page showed', ev.uiMessage],
      ['Dialog fired (XSS executed)', ev.dialogFired === undefined ? undefined : ev.dialogFired ? 'YES' : 'no'],
      ['Facts', facts],
    ]) + (headers ? `<div class="mini-label">Response headers (Set-Cookie never shown)</div><pre class="code">${escapeHtml(headers)}</pre>` : '')
  );
}

function requestLog(ev: Evidence): string {
  if (!ev.requests || ev.requests.length === 0) return '';
  const lines = ev.requests.slice(0, 40).map((l) => cut(visible(l, 240), 240));
  return `<div class="mini-label">Requests</div><pre class="code">${escapeHtml(lines.join('\n'))}${ev.requests.length > 40 ? `\n... ${ev.requests.length - 40} more` : ''}</pre>`;
}

function attackCard(r: MergedResult): string {
  // A SKIPPED twin (e.g. the API run of a browser-only attack) adds nothing once the other mode produced a real result.
  const all: AttackResult[] = [r, ...r.also.filter((a) => a.verdict !== 'SKIPPED' || r.verdict === 'SKIPPED')];
  const modes = [...new Set(all.map((a) => (a.mode === 'visual' ? 'browser' : 'API')))].join(' + ');
  const parts = all
    .map((a) => {
      const label = all.length > 1 ? `<div class="mode-title">${a.mode === 'visual' ? 'Browser scene' : 'API run'} ${badge(a.verdict)}</div>` : '';
      return `${label}
      <div class="grid2">
        <div><div class="mini-label">Payload sent (shown as inert text)</div><pre class="code payload">${escapeHtml(visible(a.payload))}</pre></div>
        <div><div class="mini-label">Expected defence</div><p>${escapeHtml(a.expected)}</p><div class="mini-label">Actual result</div><p><strong>${escapeHtml(cut(visible(a.actual, 400), 400))}</strong></p></div>
      </div>
      ${a.notes.length > 0 ? `<ul class="notes">${a.notes.map((n) => `<li>${escapeHtml(cut(n, 500))}</li>`).join('')}</ul>` : ''}
      ${evidenceTable(a.evidence)}
      ${requestLog(a.evidence)}
      ${screenshot(a.evidence, `${a.name} (${a.id})`)}`;
    })
    .join('<hr>');
  const ref = r.evidence.ref ?? r.evidence.refs?.[0];
  return `<details class="attack ${VERDICT_CLASS[r.verdict]}" id="${escapeHtml(r.id)}">
    <summary>
      ${badge(r.verdict)}
      <span class="aid">${escapeHtml(r.id)}</span>
      <span class="aname">${escapeHtml(r.name)}</span>
      <span class="owasp">${escapeHtml(r.owasp === 'NONE' ? 'control' : r.owasp)}</span>
      <span class="sev sev-${escapeHtml(r.severity)}">${escapeHtml(r.severity)}</span>
      <span class="aref">${ref ? escapeHtml(ref) : ''}</span>
    </summary>
    <div class="body">
      <p class="meta">${escapeHtml(OWASP_LABELS[r.owasp])} &middot; severity ${escapeHtml(r.severity)} &middot; expected layer: ${escapeHtml(r.layer)} &middot; executed via ${escapeHtml(modes)}</p>
      ${parts}
    </div>
  </details>`;
}

function gradeColor(grade: string, vulnerable: number): string {
  if (vulnerable > 0) return 'var(--bad)';
  if (grade.startsWith('A')) return 'var(--good)';
  if (grade.startsWith('B')) return 'var(--info)';
  return 'var(--warn)';
}

function conclusion(report: RunReport): { cls: string; text: string } {
  const s = report.summary;
  const counted = s.blocked + s.mitigated + s.vulnerable;
  if (s.vulnerable > 0) {
    return { cls: 'bad', text: `${s.vulnerable} of ${counted} judged attacks SUCCEEDED or exposed a missing control. See the red entries below.` };
  }
  const fw = report.meta.hostingFirewall;
  const fwText = fw ? ` The hosting platform's firewall refused ${fw.refusals} request(s) from this IP before they reached SAVORA. ${platformOutcomeText(fw.unjudged)}` : '';
  if (counted === 0) return { cls: 'warn', text: `No attack could be judged. Check that the target is running and re-run.${fwText}` };
  const collateralFailed = report.collateral.some((c) => !c.passed && !c.inconclusive);
  const collateralUnknown = report.collateral.some((c) => c.inconclusive);
  const tail = collateralFailed ? ' WARNING: a collateral check failed (see below).' : collateralUnknown ? ' Some collateral checks could not be judged (see below).' : ' Other users were not affected.';
  const inc = s.inconclusive > 0 ? ` ${s.inconclusive} attack(s) were inconclusive and are excluded from the score.` : '';
  return { cls: collateralFailed ? 'warn' : 'good', text: `All ${counted} judged attacks were stopped: no attack succeeded, no session was ever issued to an attacker.${tail}${inc}${fwText}` };
}

function hostingFirewallText(report: RunReport): string | undefined {
  const fw = report.meta.hostingFirewall;
  if (!fw) return undefined;
  return `${fw.refusals} request(s) refused by the platform before reaching SAVORA; ${fw.pauses} pause(s), ${fw.waitedSec}s waited${fw.stillBlocked ? '; still blocked at the end' : ''}. ${platformOutcomeText(fw.unjudged)}`;
}

const SUITE_ORDER: SuiteId[] = ['injection', 'xss', 'auth', 'session', 'access', 'config', 'abuse', 'llm', 'collateral'];

function owaspTable(results: MergedResult[]): string {
  const rows = new Map<string, { b: number; m: number; v: number; o: number; ids: string[] }>();
  for (const r of results) {
    const key = r.owasp;
    const row = rows.get(key) ?? { b: 0, m: 0, v: 0, o: 0, ids: [] };
    if (r.verdict === 'BLOCKED') row.b++;
    else if (r.verdict === 'MITIGATED') row.m++;
    else if (r.verdict === 'VULNERABLE') row.v++;
    else row.o++;
    row.ids.push(r.id.replace('AT-', ''));
    rows.set(key, row);
  }
  const keys = [...rows.keys()].sort();
  const body = keys
    .map((k) => {
      const r = rows.get(k)!;
      return `<tr><td>${escapeHtml(OWASP_LABELS[k as keyof typeof OWASP_LABELS] ?? k)}</td><td class="num">${r.b + r.m + r.v + r.o}</td><td class="num ok">${r.b}</td><td class="num mid">${r.m}</td><td class="num bad">${r.v}</td><td class="num dim">${r.o}</td></tr>`;
    })
    .join('');
  return `<table class="grid"><thead><tr><th>OWASP category</th><th>Attacks</th><th>Blocked</th><th>Mitigated</th><th>Vulnerable</th><th>Other</th></tr></thead><tbody>${body}</tbody></table>`;
}

const CSS = `
:root{--bg:#faf6f0;--card:#ffffff;--ink:#2b2118;--muted:#7a6a58;--line:#e7dccd;--good:#3d8b5a;--good-bg:#e7f4ec;--bad:#c0392b;--bad-bg:#fbe9e6;--warn:#c98a10;--warn-bg:#fdf2dc;--info:#2f6aa3;--info-bg:#e6f0f9;--skip:#8a8f98;--skip-bg:#eef0f3;--code:#f4eee5;--brand:#5b4636;}
@media (prefers-color-scheme:dark){:root{--bg:#17130f;--card:#201a14;--ink:#f1e9de;--muted:#b3a38f;--line:#3a2f25;--good:#6fcf97;--good-bg:#17301f;--bad:#ff7b6b;--bad-bg:#3a1a16;--warn:#f0b540;--warn-bg:#382a0c;--info:#74b0ea;--info-bg:#14283c;--skip:#9aa0aa;--skip-bg:#262a31;--code:#2a2118;--brand:#e9d9c3;}}
*{box-sizing:border-box}
html{background:var(--bg)}
body{margin:0;font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:var(--ink);background:var(--bg)}
.wrap{max-width:1080px;margin:0 auto;padding:28px 18px 60px}
header.top{display:flex;flex-wrap:wrap;gap:12px;align-items:baseline;justify-content:space-between;border-bottom:2px solid var(--brand);padding-bottom:14px;margin-bottom:22px}
.logo{font-family:Georgia,"Times New Roman",serif;font-size:30px;font-weight:700;letter-spacing:.06em;color:var(--brand)}
.sub{color:var(--muted);font-size:13px}
h1{font-family:Georgia,serif;font-size:26px;margin:0}
h2{font-family:Georgia,serif;font-size:20px;margin:34px 0 10px;color:var(--brand)}
.hero{display:grid;grid-template-columns:200px 1fr;gap:22px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:22px}
.ring{--p:0;--c:var(--good);width:170px;height:170px;border-radius:50%;background:conic-gradient(var(--c) calc(var(--p)*1%),var(--line) 0);display:grid;place-items:center;margin:auto}
.ring .in{width:128px;height:128px;border-radius:50%;background:var(--card);display:grid;place-items:center;text-align:center}
.ring .grade{font:700 44px/1 Georgia,serif;color:var(--c)}
.ring .pct{font-size:13px;color:var(--muted)}
.concl{font-size:17px;margin:0 0 12px}
.concl.good{color:var(--good)}.concl.bad{color:var(--bad)}.concl.warn{color:var(--warn)}
.tiles{display:flex;flex-wrap:wrap;gap:10px}
.tile{min-width:104px;padding:10px 12px;border-radius:12px;border:1px solid var(--line);background:var(--bg)}
.tile b{display:block;font-size:24px;line-height:1.1}
.tile span{font-size:12px;color:var(--muted)}
.tile.t-blocked b{color:var(--good)}.tile.t-mitigated b{color:var(--info)}.tile.t-vulnerable b{color:var(--bad)}.tile.t-inconclusive b{color:var(--warn)}.tile.t-skipped b{color:var(--skip)}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px}
.check{display:flex;gap:10px;align-items:flex-start;padding:7px 0;border-bottom:1px dashed var(--line)}
.check:last-child{border-bottom:0}
.dot{flex:none;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:12px;color:#fff;background:var(--good)}
.dot.fail{background:var(--bad)}.dot.unk{background:var(--warn)}
table{border-collapse:collapse;width:100%}
table.grid th,table.grid td{padding:7px 10px;border-bottom:1px solid var(--line);text-align:left;font-size:14px}
table.grid th{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
td.num{text-align:right;font-variant-numeric:tabular-nums}td.ok{color:var(--good);font-weight:600}td.mid{color:var(--info)}td.bad{color:var(--bad);font-weight:600}td.dim{color:var(--skip)}
table.kv{width:auto;margin:8px 0}table.kv th{font-weight:600;color:var(--muted);text-align:left;padding:2px 14px 2px 0;white-space:nowrap;font-size:13px;vertical-align:top}table.kv td{padding:2px 0;font-size:13px;word-break:break-word}
.suite h3{margin:26px 0 8px;font-size:15px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
details.attack{background:var(--card);border:1px solid var(--line);border-left:6px solid var(--skip);border-radius:10px;margin:8px 0}
details.attack.v-blocked{border-left-color:var(--good)}details.attack.v-mitigated{border-left-color:var(--info)}details.attack.v-vulnerable{border-left-color:var(--bad)}details.attack.v-inconclusive{border-left-color:var(--warn)}
details.attack summary{cursor:pointer;display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;padding:10px 12px;list-style:none}
details.attack summary::-webkit-details-marker{display:none}
details.attack summary::before{content:"+";font-weight:700;color:var(--muted);width:12px}
details.attack[open] summary::before{content:"-"}
.aid{font:600 12px ui-monospace,Consolas,monospace;color:var(--muted)}
.aname{flex:1 1 280px;font-weight:600}
.owasp,.sev,.aref{font:12px ui-monospace,Consolas,monospace;color:var(--muted)}
.sev{padding:1px 7px;border-radius:99px;border:1px solid var(--line)}
.sev-critical{color:var(--bad);border-color:var(--bad)}.sev-high{color:var(--warn);border-color:var(--warn)}
.badge{display:inline-block;min-width:104px;text-align:center;padding:2px 10px;border-radius:99px;font:700 11px/1.7 ui-monospace,Consolas,monospace;letter-spacing:.06em;color:#fff}
.v-blocked.badge{background:var(--good)}.v-mitigated.badge{background:var(--info)}.v-vulnerable.badge{background:var(--bad)}.v-inconclusive.badge{background:var(--warn)}.v-skipped.badge{background:var(--skip)}
.body{padding:2px 16px 14px}
.meta{color:var(--muted);font-size:12.5px;margin:2px 0 10px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.mini-label{font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin:10px 0 3px}
pre.code{margin:0;padding:9px 11px;background:var(--code);border-radius:8px;font:12.5px/1.5 ui-monospace,Consolas,monospace;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere}
.mode-title{font-weight:600;margin:10px 0 4px}
ul.notes{margin:8px 0;padding-left:20px;color:var(--ink)}
.shot{margin:12px 0 0}.shot img{max-width:100%;border:1px solid var(--line);border-radius:8px}.shot figcaption{font-size:12px;color:var(--muted)}
hr{border:0;border-top:1px dashed var(--line);margin:14px 0}
.ethics{border-left:5px solid var(--good);background:var(--good-bg)}
.ethics ul{margin:8px 0;padding-left:20px}
footer{margin-top:40px;color:var(--muted);font-size:12.5px;border-top:1px solid var(--line);padding-top:12px}
nav.toc{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}
nav.toc a{font-size:13px;padding:3px 11px;border:1px solid var(--line);border-radius:99px;color:var(--ink);text-decoration:none;background:var(--card)}
@media (max-width:760px){.hero{grid-template-columns:1fr}.grid2{grid-template-columns:1fr}}
@media print{:root{--bg:#fff;--card:#fff;--ink:#000;--line:#bbb}html,body{background:#fff}.wrap{max-width:none;padding:0}details.attack{break-inside:avoid}details.attack>*:not(summary){display:block}nav.toc{display:none}}
`;

function suiteSections(merged: MergedResult[]): string {
  const bySuite = new Map<SuiteId, MergedResult[]>();
  for (const r of merged) {
    const list = bySuite.get(r.suite) ?? [];
    list.push(r);
    bySuite.set(r.suite, list);
  }
  return SUITE_ORDER.filter((s) => bySuite.has(s))
    .map((s) => {
      const list = bySuite.get(s)!;
      const counts = (['BLOCKED', 'MITIGATED', 'VULNERABLE', 'INCONCLUSIVE', 'SKIPPED'] as Verdict[])
        .map((v) => [v, list.filter((r) => r.verdict === v).length] as const)
        .filter(([, n]) => n > 0)
        .map(([v, n]) => `${n} ${v.toLowerCase()}`)
        .join(', ');
      return `<section class="suite" id="suite-${s}"><h3>${escapeHtml(SUITE_TITLES[s])} <span class="sub">(${escapeHtml(counts)})</span></h3>${list.map(attackCard).join('\n')}</section>`;
    })
    .join('\n');
}

export function renderHtml(report: RunReport): string {
  const { meta, summary } = report;
  const merged = mergeByAttack(report.results);
  const concl = conclusion(report);
  const ringColor = gradeColor(summary.grade, summary.vulnerable);
  const counted = summary.blocked + summary.mitigated + summary.vulnerable;
  const tile = (cls: string, n: number, label: string) => `<div class="tile ${cls}"><b>${n}</b><span>${escapeHtml(label)}</span></div>`;
  const collateral =
    report.collateral.length === 0
      ? '<p class="sub">The collateral checks did not run in this mode.</p>'
      : report.collateral
          .map((c) => {
            const [cls, mark] = c.passed ? ['', 'OK'] : c.inconclusive ? ['unk', '?'] : ['fail', '!'];
            return `<div class="check"><span class="dot ${cls}">${mark}</span><div><strong>${escapeHtml(c.name)}</strong><br><span class="sub">${escapeHtml(c.detail)}</span></div></div>`;
          })
          .join('');
  const toc = SUITE_ORDER.filter((s) => merged.some((r) => r.suite === s))
    .map((s) => `<a href="#suite-${s}">${escapeHtml(SUITE_TITLES[s].split(' (')[0])}</a>`)
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>SAVORA Penetration Test Report ${escapeHtml(meta.runId)}</title>
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
<header class="top">
  <div><div class="logo">SAVORA</div><div class="sub">Penetration test report &middot; ethical attack simulation</div></div>
  <div class="sub">Run ${escapeHtml(meta.runId)}<br>${escapeHtml(meta.startedAt)}<br>Target ${escapeHtml(meta.target)}</div>
</header>

<h1>Security assessment summary</h1>
<section class="hero" aria-label="Summary">
  <div class="ring" style="--p:${Math.max(0, Math.min(100, summary.score))};--c:${ringColor}"><div class="in"><div><div class="grade">${escapeHtml(summary.grade)}</div><div class="pct">${summary.score.toFixed(1)} / 100</div></div></div></div>
  <div>
    <p class="concl ${concl.cls}"><strong>${escapeHtml(concl.text)}</strong></p>
    <div class="tiles">
      ${tile('t-blocked', summary.blocked, 'Blocked')}
      ${tile('t-mitigated', summary.mitigated, 'Mitigated')}
      ${tile('t-vulnerable', summary.vulnerable, 'Vulnerable')}
      ${tile('t-inconclusive', summary.inconclusive, 'Inconclusive')}
      ${tile('t-skipped', summary.skipped, 'Skipped')}
    </div>
    <p class="sub" style="margin-top:10px">${counted} of ${summary.total} attacks were judged (severity weighted: critical 3, high 2, medium 1; blocked 1.0, mitigated 0.6, vulnerable 0; inconclusive and skipped are excluded). ${summary.scenarios} scenario runs including browser re-runs.</p>
  </div>
</section>

<h2>Were other users affected?</h2>
<div class="card">${collateral}</div>

<h2>Results by attack</h2>
<p class="sub">Click an attack to see the payload, expected versus actual behaviour and the evidence. Verdicts follow the rules in the threat model: <strong>BLOCKED</strong> needs the expected defensive status, no session cookie, a 401 from <code>/api/auth/me</code> and a working positive control.</p>
<nav class="toc">${toc}</nav>
${suiteSections(merged)}

<h2>OWASP Top 10:2021 coverage</h2>
<div class="card">${owaspTable(merged)}</div>

<h2>Run details</h2>
<div class="card">${kv([
    ['Target', meta.target],
    ['Run id', meta.runId],
    ['Started', meta.startedAt],
    ['Finished', meta.finishedAt],
    ['Mode', meta.mode],
    ['Installed Next.js (local node_modules)', meta.nextVersion ?? 'unknown'],
    ['Node.js', meta.nodeVersion],
    ['HTTP requests sent', `${meta.requestsSent} of a hard budget of ${meta.requestBudget}`],
    ['Admin evidence (read-only)', meta.adminEvidence ? 'used: event references were looked up in the Security Center' : 'not used: event references are reported as unverified'],
    ['Test accounts', `${meta.accountsCreated} created, ${meta.accountsDeleted} deleted (${meta.cleanupVerified ? 'deletion verified' : 'deletion NOT fully verified'})`],
    ['Shield mode note', meta.shieldModeNote],
    ['Hosting platform firewall', hostingFirewallText(report)],
    ['Tool', meta.tool],
  ])}</div>

<h2>Ethics statement</h2>
<div class="card ethics">
  <p><strong>This was a controlled test of our own system.</strong> It was performed by the SAVORA ethical attack simulator against the project's own deployment.</p>
  <ul>
    <li><strong>Own system only:</strong> the simulator refuses every host except localhost, 127.0.0.1, ::1 and hosts the owner lists in <code>ATTACK_SIM_ALLOWED_HOSTS</code> (with an explicit ownership confirmation). Connections are pinned to the resolved addresses and redirects are never followed to other hosts.</li>
    <li><strong>Synthetic identities only:</strong> every account was created through the public signup as <code>name-xxxxxxxx@savora.test</code> (a reserved domain that cannot receive e-mail) and deleted again through the application's own delete endpoint. No real user, the demo user or the admin was attacked.</li>
    <li><strong>Inert payloads:</strong> attack strings such as <code>' OR '1'='1</code>, <code>{"$ne":null}</code> or <code>&lt;script&gt;</code> are test data; nothing is executed on the server and no shell is reachable. The JNDI string points at the loopback address and is never contacted.</li>
    <li><strong>No harm:</strong> at most ${meta.requestBudget} requests, one at a time with pacing, payloads of at most 2 MB, at most 25 credential-stuffing attempts. No denial of service, no port or host scanning.</li>
    <li><strong>Transparency:</strong> this report lists what was attacked, with which payloads, what the system did and what was cleaned up. Security events remain in the Security Center as the audit trail.</li>
  </ul>
</div>

<footer>Generated by ${escapeHtml(meta.tool)}. This file is self-contained and contains no JavaScript: every payload above is escaped, inert text.</footer>
</div>
</body>
</html>
`;
}
