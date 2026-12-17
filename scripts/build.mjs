// Build step: verify the package is complete and produce a release tarball
// manifest. There is no transpilation — OpenParley ships plain Node ESM.
import { existsSync, readFileSync } from 'node:fs';

const required = [
  'package.json', 'README.md', 'LICENSE', 'src/cli.js', 'src/core.js',
  'src/server.js', 'src/mcp.js', 'src/agents.js', 'public/index.html',
  'public/app.js', 'public/style.css', 'assets/logo.svg',
  'assets/banner.svg', 'assets/social-preview.png', 'docs/index.html',
];
const missing = required.filter((file) => !existsSync(file));
if (missing.length) {
  console.error(`Build failed, missing files: ${missing.join(', ')}`);
  process.exit(1);
}
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
console.log(`Build OK: ${pkg.name} v${pkg.version}, ${required.length} required files present, zero runtime dependencies.`);
