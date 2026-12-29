// The package goes into public repos, so nothing in it may name a product that is not public yet.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const names = /netro[\s_-]?(agents|code|platform)\b/gi;
const cwd = fileURLToPath(new URL('..', import.meta.url));
const { stdout, status } = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
  cwd,
  encoding: 'utf8',
  shell: process.platform === 'win32',
});
if (status !== 0) throw new Error('npm could not list the files of the package.');
// npm gives a list, or an object by name, depending on its version.
const [{ files }] = Object.values(JSON.parse(stdout));
if (files.length === 0) throw new Error('The package is empty.');
for (const { path } of files) {
  const found = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').match(names);
  if (!found) continue;
  console.error(`${path} names what is not public: ${[...new Set(found)].join(', ')}`);
  process.exitCode = 1;
}
