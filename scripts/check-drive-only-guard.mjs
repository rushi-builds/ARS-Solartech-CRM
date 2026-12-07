import { readFileSync } from 'node:fs';

const entry = readFileSync(new URL('../src/entry.ts', import.meta.url), 'utf8');
const build = readFileSync(new URL('../build.mjs', import.meta.url), 'utf8');

const checks = [
  [build.includes("entryPoints: ['src/entry.ts']"), 'build uses the guard entry point'],
  [entry.includes("url.pathname === '/api/attachments'"), 'guard is scoped to attachment uploads'],
  [entry.includes("request.method === 'POST'"), 'guard does not block attachment reads'],
  [entry.includes('GDRIVE_WEBHOOK_URL') && entry.includes('GDRIVE_BRIDGE_SECRET'), 'both Drive settings are required'],
  [entry.includes("new URL(url).protocol === 'https:'"), 'the bridge URL must use HTTPS'],
  [entry.includes("error: 'archive_unavailable'"), 'failure is explicit and machine-readable'],
  [!entry.includes('FILES.put') && !entry.includes('attachment_chunks'), 'guard introduces no Cloudflare binary storage path'],
];

let failed = 0;
for (const [ok, name] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failed += 1;
}
if (failed) process.exit(1);
