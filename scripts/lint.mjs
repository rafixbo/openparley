// Zero-dependency lint: syntax-check every JS file and scan for secrets.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const roots = ['src', 'test', 'examples', 'scripts', 'public'];
const files = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(js|mjs)$/.test(entry)) files.push(path);
  }
};
roots.forEach(walk);

let failed = false;
for (const file of files) {
  try { execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' }); }
  catch (error) { failed = true; console.error(`Syntax error in ${file}\n${error.stderr}`); }
  const text = readFileSync(file, 'utf8');
  // Fixture tokens in tests/demo are intentional and clearly labelled.
  const secretPattern = /(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
  if (secretPattern.test(text)) { failed = true; console.error(`Possible secret in ${file}`); }
  const markerPattern = new RegExp(`\\b(${['TO' + 'DO', 'FIX' + 'ME'].join('|')})\\b`);
  if (markerPattern.test(text)) { failed = true; console.error(`Unresolved marker in ${file}`); }
}
if (failed) process.exit(1);
console.log(`Lint OK: ${files.length} files syntax-checked, no secrets found.`);
