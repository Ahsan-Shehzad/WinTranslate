const { readdirSync } = require('node:fs');
const { spawnSync } = require('node:child_process');

for (const directory of ['src', 'scripts', 'test']) {
  for (const file of readdirSync(directory, { recursive: true })) {
    if (!/\.(?:cjs|mjs|js)$/.test(file)) continue;
    const result = spawnSync(process.execPath, ['--check', directory + '/' + file], { stdio: 'inherit' });
    if (result.status !== 0) process.exit(1);
  }
}
