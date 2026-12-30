// Build dist/ when missing or older than any source file (keeps `npm test`
// self-contained without rebuilding on every run after a fresh build).
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function newestMtime(dir) {
  let newest = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    const st = fs.statSync(p);
    if (st.isDirectory()) newest = Math.max(newest, newestMtime(p));
    else newest = Math.max(newest, st.mtimeMs);
  }
  return newest;
}

const dist = 'dist/chart.cjs';
if (!fs.existsSync(dist) || newestMtime('src') > fs.statSync(dist).mtimeMs) {
  execSync('npm run build', { stdio: 'inherit' });
}
