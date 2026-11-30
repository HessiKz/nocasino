import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const steps = [
  {
    name: 'Build & validate HTML widgets (build:widgets + widget.py check)',
    cmd: 'node',
    args: ['scripts/build-widgets.mjs'],
  },
  {
    name: 'Run Telegram Serverless offline linter (lint-project.mjs)',
    cmd: 'node',
    args: ['skills/telegram-serverless/scripts/lint-project.mjs', '.', '--offline'],
  },
  {
    name: 'Run full unit, integration & E2E test suite',
    cmd: 'node',
    args: ['--test', '--import', './tests/helpers/loader.mjs', 'tests/*.test.mjs'],
  },
];

for (let i = 0; i < steps.length; i++) {
  const step = steps[i];
  console.log(`\n==> [check-all ${i + 1}/${steps.length}] ${step.name}`);
  try {
    execFileSync(step.cmd, step.args, { cwd: ROOT, stdio: 'inherit' });
  } catch (err) {
    const code = typeof err.status === 'number' && err.status !== 0 ? err.status : 1;
    console.error(`\n[check-all] FAILED at step ${i + 1}/${steps.length}: ${step.name} (exit ${code})`);
    process.exit(code);
  }
}

console.log('\n==> [check-all] ALL 3 VERIFICATION GATES PASSED');
