import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export function selectPreparedNode(cache, platform) {
  const root = cache && join(cache, 'node');
  if (!root || !existsSync(root)) throw new Error('Prepared Node.js 24 is missing from RUNNER_TOOL_CACHE');
  const versions = readdirSync(root).filter((version) => /^24\.\d+\.\d+$/.test(version))
    .sort((a, b) => {
      const av = a.split('.').map(Number); const bv = b.split('.').map(Number);
      return bv[1] - av[1] || bv[2] - av[2];
    });
  for (const version of versions) {
    if (platform !== 'win32' && !existsSync(join(root, version, 'x64.complete'))) continue;
    const executable = join(root, version, 'x64', ...(platform === 'win32' ? ['node.exe'] : ['bin', 'node']));
    if (existsSync(executable)) return executable;
  }
  throw new Error('Prepared Node.js 24 x64 executable is missing; prepare the runner before CI');
}

export function requirePreparedChromium(root, expected) {
  if (!root || !existsSync(join(root, 'profile.json'))) throw new Error('Prepared Chromium profile is missing');
  const profile = JSON.parse(readFileSync(join(root, 'profile.json'), 'utf8').replace(/^\uFEFF/, ''));
  for (const key of ['playwright', 'revision', 'browserVersion']) {
    if (profile[key] !== expected[key]) throw new Error('Prepared Chromium profile mismatch: ' + key);
  }
  for (const file of [
    'chromium-' + expected.revision + '/chrome-win64/chrome.exe',
    'chromium_headless_shell-' + expected.revision + '/chrome-headless-shell-win64/chrome-headless-shell.exe',
  ]) {
    if (!existsSync(join(root, file))) throw new Error('Prepared Chromium payload is missing: ' + file);
  }
  return expected;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--node') {
    const executable = selectPreparedNode(process.env.RUNNER_TOOL_CACHE, process.platform);
    const version = execFileSync(executable, ['--version'], { encoding: 'utf8' }).trim();
    if (!/^v24\.\d+\.\d+$/.test(version)) throw new Error('Prepared Node executable has an unexpected version');
    if (process.env.GITHUB_PATH) appendFileSync(process.env.GITHUB_PATH, dirname(executable) + '\n');
    console.log('Prepared Node.js: ' + version);
  } else if (process.argv[2] === '--browser') {
    const require = createRequire(import.meta.url);
    const packagePath = require.resolve('playwright-core/package.json');
    const playwright = JSON.parse(readFileSync(packagePath, 'utf8')).version;
    const browsers = JSON.parse(readFileSync(join(dirname(packagePath), 'browsers.json'), 'utf8')).browsers;
    const chromium = browsers.find((browser) => browser.name === 'chromium');
    const expected = { playwright, revision: chromium.revision, browserVersion: chromium.browserVersion };
    requirePreparedChromium(process.env.PLAYWRIGHT_BROWSERS_PATH, expected);
    console.log('Prepared Chromium: ' + expected.browserVersion + ' / Playwright ' + playwright);
  } else throw new Error('Expected --node or --browser');
}
