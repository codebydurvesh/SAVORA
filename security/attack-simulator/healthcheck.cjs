#!/usr/bin/env node
/*
 * Tiny health probe used by simulate-attack.bat (plain CommonJS so it runs before any TypeScript tooling).
 *   node healthcheck.cjs <url> [--wait=<seconds>]
 * Exit code 0 = the URL answered HTTP 200, 1 = it never did within the wait (default: a single attempt),
 * 2 = refused: the host is not loopback (this probe never touches anything but localhost / 127.0.0.1 / ::1).
 */
/* eslint-disable @typescript-eslint/no-require-imports -- plain CommonJS helper for the .bat launcher */
'use strict';

const http = require('node:http');
const https = require('node:https');

const url = process.argv[2] || 'http://localhost:3000/api/health';
const waitArg = process.argv.find((a) => a.startsWith('--wait='));
const waitSec = waitArg ? Math.max(0, Number(waitArg.slice('--wait='.length)) || 0) : 0;

function isLoopback(hostname) {
  const h = hostname.replace(/^\[/, '').replace(/\]$/, '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

function once(parsed) {
  return new Promise((resolve) => {
    const lib = parsed.protocol === 'https:' ? https : http;
    const req = lib.get(parsed, { timeout: 5000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

async function main() {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    process.stdout.write('refused: not a valid URL\n');
    process.exit(2);
  }
  if (!isLoopback(parsed.hostname) || parsed.username || parsed.password || !/^https?:$/.test(parsed.protocol)) {
    process.stdout.write('refused: ' + parsed.hostname + ' is not a loopback host\n');
    process.exit(2);
  }

  const deadline = Date.now() + waitSec * 1000;
  let dots = 0;
  for (;;) {
    if (await once(parsed)) {
      if (dots > 0) process.stdout.write('\n');
      process.exit(0);
    }
    if (Date.now() >= deadline) break;
    process.stdout.write('.');
    dots++;
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (dots > 0) process.stdout.write('\n');
  process.exit(1);
}

main();
