import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { selectPreparedNode, requirePreparedChromium } from '../prepared-tools.mjs';

const temporary = [];
afterEach(() => { for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true }); });
function root() { const path = mkdtempSync(join(tmpdir(), 'postfield-tools-')); temporary.push(path); return path; }
function file(path) { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, 'fixture'); }

describe('prepared CI tools', () => {
  it('selects the newest prepared Node 24 executable and ignores other majors/incomplete installs', () => {
    const cache = root();
    for (const version of ['24.9.0', '24.21.0', '26.7.0']) {
      file(join(cache, 'node', version, 'x64', 'bin', 'node'));
      file(join(cache, 'node', version, 'x64.complete'));
    }
    file(join(cache, 'node', '24.98.0', 'x64', 'bin', 'node'));
    mkdirSync(join(cache, 'node', '24.99.0', 'x64'), { recursive: true });
    assert.equal(selectPreparedNode(cache, 'linux'), join(cache, 'node', '24.21.0', 'x64', 'bin', 'node'));
  });
  it('fails instead of downloading a missing SDK', () => {
    assert.throws(() => selectPreparedNode(root(), 'linux'), /Prepared Node.js 24/);
  });
  it('uses the Windows executable layout', () => {
    const cache = root(); file(join(cache, 'node', '24.21.0', 'x64', 'node.exe'));
    assert.equal(selectPreparedNode(cache, 'win32'), join(cache, 'node', '24.21.0', 'x64', 'node.exe'));
  });
  it('rejects a stale browser profile or missing payload before the E2E run', () => {
    const cache = root();
    const expected = { playwright: '1.64.0', revision: '1248', browserVersion: '156.0.8078.4' };
    writeFileSync(join(cache, 'profile.json'), JSON.stringify({ ...expected, revision: '1247' }));
    assert.throws(() => requirePreparedChromium(cache, expected), /profile mismatch/);
    writeFileSync(join(cache, 'profile.json'), JSON.stringify(expected));
    assert.throws(() => requirePreparedChromium(cache, expected), /missing/);
    for (const executable of ['chromium-1248/chrome-win64/chrome.exe', 'chromium_headless_shell-1248/chrome-headless-shell-win64/chrome-headless-shell.exe']) file(join(cache, executable));
    assert.deepEqual(requirePreparedChromium(cache, expected), expected);
  });
});
