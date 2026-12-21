import { copyFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

// Create a new, empty build context. No checkout, env files or private data.
if (process.argv.length !== 3) throw new Error('Specify a new output directory');
const dir = resolve(process.argv[2]);
mkdirSync(dir, { mode: 0o700 });
await build({ entryPoints: ['cloud/voice/main.ts'], bundle: true, platform: 'node',
  target: 'node24', format: 'cjs', outfile: join(dir, 'server.cjs') });
copyFileSync('cloud/voice/Dockerfile', join(dir, 'Dockerfile'));
