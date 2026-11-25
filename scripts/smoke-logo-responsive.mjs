/** Ensure the full original lockup is used in sign-in and sidebar without cropping. */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');
const app = readFileSync('public/app.js', 'utf8');
const logoHeader = readFileSync('public/ars-logo-full.png').subarray(0, 8).toString('hex');
const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously' });
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = app;
window.document.body.appendChild(script);

const errors = [];
for (const [name, image] of [
  ['sign-in', window.document.querySelector('.gate-logo')],
  ['sidebar', window.document.querySelector('.brand-mark')],
]) {
  if (!image) errors.push(`${name} logo element missing`);
  else if (image.getAttribute('src') !== 'ars-logo-full.png') errors.push(`${name} does not use the original full lockup`);
  else if (image.getAttribute('alt') !== 'ARS Solartech — All Renewable Solutions') errors.push(`${name} alt text missing`);
}
if (/class="(?:gate-lockup|brand-lockup)|\.logo-crop/.test(html + css)) errors.push('cropped/reconstructed logo markup or CSS remains');
if (logoHeader !== '89504e470d0a1a0a') errors.push('logo asset is not a PNG');
if (!/\.gate-logo\s*\{[^}]*object-fit:\s*contain/s.test(css)) errors.push('sign-in logo does not use contain sizing');
if (!/\.brand-mark\s*\{[^}]*object-fit:\s*contain/s.test(css)) errors.push('sidebar logo does not use contain sizing');
if (!/@media\s*\(max-width:\s*520px\)/.test(css) || !/@media\s*\(max-width:\s*900px\)/.test(css)) errors.push('phone/tablet breakpoints missing');
if (!/@media\s*\(max-width:\s*380px\)/.test(css)) errors.push('compact-phone breakpoint missing');
if (!/\.brand-mark\s*\{[^}]*max-height:\s*124px/s.test(css)) errors.push('desktop sidebar does not allocate space for full logo');

if (errors.length) {
  console.error('FAIL — logo responsive smoke test:');
  errors.forEach((error) => console.error('  • ' + error));
  process.exit(1);
}
console.log('ok — full original lockup is uncropped and responsive on sign-in/sidebar');
process.exit(0);
