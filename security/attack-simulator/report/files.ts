import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileStamp } from '../config';
import type { RunReport } from '../types';
import { renderHtml } from './html';

export interface WrittenReport {
  htmlPath: string;
  jsonPath: string;
  latestHtml: string;
  latestJson: string;
}

/** Screenshots are large and only useful inside the HTML: the JSON keeps everything else. */
export function jsonOf(report: RunReport): string {
  const slim: RunReport = {
    ...report,
    results: report.results.map((r) => ({ ...r, evidence: { ...r.evidence, screenshot: r.evidence.screenshot ? '[embedded in the HTML report]' : undefined } })),
  };
  return JSON.stringify(slim, null, 2);
}

/** Writes attack-report-<timestamp>.html/.json plus latest.html/latest.json into `dir` (created on demand). */
export function writeReports(report: RunReport, dir: string, now: Date = new Date()): WrittenReport {
  mkdirSync(dir, { recursive: true });
  const stamp = fileStamp(now);
  const htmlPath = join(dir, `attack-report-${stamp}.html`);
  const jsonPath = join(dir, `attack-report-${stamp}.json`);
  writeFileSync(htmlPath, renderHtml(report), 'utf8');
  writeFileSync(jsonPath, jsonOf(report), 'utf8');
  const latestHtml = join(dir, 'latest.html');
  const latestJson = join(dir, 'latest.json');
  copyFileSync(htmlPath, latestHtml);
  copyFileSync(jsonPath, latestJson);
  return { htmlPath, jsonPath, latestHtml, latestJson };
}

/**
 * Opens the report in the default browser. Windows: `cmd /c start "" "<path>"` with verbatim arguments so the empty
 * window title and a path containing spaces are both quoted correctly.
 */
export function openInBrowser(file: string): void {
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd.exe', ['/d', '/s', '/c', `start "" "${file}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
      child.on('error', () => undefined);
      child.unref();
    } else {
      const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
      const child = spawn(cmd, [file], { detached: true, stdio: 'ignore' });
      child.on('error', () => undefined);
      child.unref();
    }
  } catch {
    /* opening is a convenience only */
  }
}
