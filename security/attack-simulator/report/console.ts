import { bold, box, cyan, dim, gray, green, red, table, truncate, verdictBadge, verdictColor, yellow } from '../ansi';
import { mergeByAttack } from '../score';
import type { AttackResult, RunReport } from '../types';
import { platformOutcomeText } from '../upstream';

/** One live progress line while the suites run. */
export function progressLine(index: number, total: number, r: AttackResult): string {
  const ev = r.evidence;
  const detail = [ev.status !== undefined ? (ev.status === 0 ? 'connection closed' : `HTTP ${ev.status}`) : '', ev.ref ?? '', r.verdict === 'SKIPPED' ? truncate(r.notes[0] ?? '', 60) : ''].filter(Boolean).join('  ');
  const num = `${String(index).padStart(2)}/${total}`;
  return ` ${gray(num)} ${verdictBadge(r.verdict.padEnd(12))} ${bold(r.id.padEnd(10))} ${truncate(r.name, 46).padEnd(46)} ${dim(detail)}`;
}

/** Final coloured table (one row per attack, browser re-runs merged into their API twin). */
export function renderConsole(report: RunReport): string {
  const merged = mergeByAttack(report.results);
  const rows = merged.map((r) => {
    const ev = r.evidence;
    const where = r.also.length > 0 ? 'API+UI' : r.mode === 'visual' ? 'UI' : 'API';
    const evidence = [ev.status !== undefined ? (ev.status === 0 ? 'closed' : String(ev.status)) : '-', ev.ref ?? '', ev.refVerified === true ? '(in feed)' : ''].filter(Boolean).join(' ');
    return [
      r.id.replace('AT-', ''),
      truncate(r.name, 44),
      r.owasp === 'NONE' ? 'ctrl' : r.owasp,
      where,
      verdictColor(r.verdict)(r.verdict),
      truncate(evidence, 26),
    ];
  });
  const t = table(
    [
      { header: 'ID', width: 9 },
      { header: 'Attack', width: 44 },
      { header: 'OWASP', width: 5 },
      { header: 'Via', width: 6 },
      { header: 'Verdict', width: 12 },
      { header: 'Evidence', width: 26 },
    ],
    rows
  );
  const s = report.summary;
  const counted = s.blocked + s.mitigated + s.vulnerable;
  const gradeColour = s.vulnerable > 0 ? red : s.grade.startsWith('A') ? green : yellow;
  const lines = [
    bold('SECURITY ASSESSMENT SUMMARY'),
    '',
    `Score   ${gradeColour(bold(`${s.score.toFixed(1)} / 100   grade ${s.grade}`))}`,
    `${green(`Blocked ${s.blocked}`)}   ${cyan(`Mitigated ${s.mitigated}`)}   ${s.vulnerable > 0 ? red(bold(`VULNERABLE ${s.vulnerable}`)) : `Vulnerable ${s.vulnerable}`}   ${yellow(`Inconclusive ${s.inconclusive}`)}   ${gray(`Skipped ${s.skipped}`)}   (${counted} of ${s.total} judged)`,
  ];
  const fw = report.meta.hostingFirewall;
  if (fw) {
    lines.push('', yellow(bold('Hosting platform firewall')));
    lines.push(`  The platform in front of SAVORA (e.g. Vercel Firewall) refused ${fw.refusals} request(s) from this IP`);
    lines.push(`  (${fw.pauses} pause(s), ${fw.waitedSec}s waited${fw.stillBlocked ? ', still blocked at the end' : ''}). Those requests never reached SAVORA.`);
    lines.push(`  ${platformOutcomeText(fw.unjudged)}`);
  }
  if (report.collateral.length > 0) {
    lines.push('', bold('Were other users affected?'));
    for (const c of report.collateral) lines.push(`  ${c.passed ? green('[ OK ]') : c.inconclusive ? yellow('[ ?? ]') : red('[FAIL]')} ${c.name}: ${c.detail}`);
  }
  const vulnerable = merged.filter((r) => r.verdict === 'VULNERABLE');
  if (vulnerable.length > 0) {
    lines.push('', red(bold('Attacks that SUCCEEDED or exposed a missing control:')));
    for (const v of vulnerable) lines.push(`  ${red('x')} ${v.id} ${v.name}: ${v.notes[0] ?? v.actual}`);
  }
  return `\n${t}\n\n${box(lines, s.vulnerable > 0 ? red : green, 78)}\n`;
}
