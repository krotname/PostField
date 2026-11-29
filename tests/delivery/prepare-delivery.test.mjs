import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const releaseSha = 'a'.repeat(40);
const deliverySha = 'b'.repeat(40);
const directories = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

function runPreparation(greenDelivery = true) {
  const directory = mkdtempSync(join(tmpdir(), 'postfield-delivery-'));
  directories.push(directory);
  const bin = join(directory, 'bin');
  mkdirSync(bin);
  const calls = join(directory, 'calls.jsonl');
  const output = join(directory, 'output');
  writeFileSync(output, '');
  const common = `import { appendFileSync } from 'node:fs';\nconst args = process.argv.slice(2);\nappendFileSync(${JSON.stringify(calls)}, JSON.stringify({ tool: process.argv[1].split('/').at(-1), args }) + '\\n');\n`;
  writeFileSync(join(bin, 'git'), `#!/usr/bin/env node\n${common}
if (args[0] === 'rev-parse') console.log(args[1] === 'HEAD' ? '${deliverySha}' : '${releaseSha}');
else if (args[0] !== 'merge-base') process.exit(9);
`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node\n${common}
if (args[1].includes('/releases/tags/')) console.log(JSON.stringify({ tag_name: 'v0.5.1', draft: false, prerelease: false, immutable: true }));
else if (args[1].includes('/actions/workflows/ci.yml/runs')) {
  const sha = new URL('https://api.github.com/' + args[1]).searchParams.get('head_sha');
  console.log(JSON.stringify({ workflow_runs: [{ head_sha: sha, head_branch: 'main', conclusion: sha === '${deliverySha}' && ${!greenDelivery} ? 'failure' : 'success' }] }));
} else process.exit(9);
`, { mode: 0o755 });
  let error;
  try {
    execFileSync(process.execPath, [resolve('scripts/prepare-delivery.mjs')], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: 'owner/PostField', RELEASE_TAG: 'v0.5.1', GITHUB_OUTPUT: output },
      stdio: 'pipe',
    });
  } catch (caught) { error = caught; }
  return { error, output: readFileSync(output, 'utf8'), calls: readFileSync(calls, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) };
}

describe('trusted delivery executor', () => {
  it('pins and verifies the current delivery code independently from the immutable package SHA', () => {
    const result = runPreparation();
    expect(result.error).toBeUndefined();
    expect(result.output).toContain(`sha=${releaseSha}\n`);
    expect(result.output).toContain(`delivery_sha=${deliverySha}\n`);
    for (const sha of [releaseSha, deliverySha]) {
      expect(result.calls.some(({ tool, args }) => tool === 'gh' && args[1].includes(`head_sha=${sha}&event=push`))).toBe(true);
      expect(result.calls.some(({ tool, args }) => tool === 'git' && args.join(' ') === `merge-base --is-ancestor ${sha} origin/main`)).toBe(true);
    }
  });
  it('refuses unverified delivery code even when the immutable release passed CI', () => {
    const result = runPreparation(false);
    expect(result.error?.stderr?.toString()).toContain('main_ci_not_green');
    expect(result.output).toBe('');
  });
});
