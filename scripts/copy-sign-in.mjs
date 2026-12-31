// The program signs people in with a package that is not in the npm registry, so ours carries a copy.
import { cpSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

cpSync(
  fileURLToPath(new URL('.', import.meta.resolve('@netro-auth/core'))),
  fileURLToPath(new URL('../dist/auth/', import.meta.url)),
  { recursive: true, filter: (path) => !/[\\/]pages$/.test(path) },
);
