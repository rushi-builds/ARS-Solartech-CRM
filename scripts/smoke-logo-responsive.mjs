/** Ensure the real full logo lockup is used, never a cropped symbol/text redraw. */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');
const app = readFileSync('public/app.js', 'utf8');
const logoHeader = readFileSync('public/ars-logo-full.png').subarray(0, 8).toString('hex');
const dashHeader = readFileSync('public/dashboard-brand.png').subarray(0, 8).toString('hex');
const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously' });
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = app;
window.document.body.appendChild(script);

const errors = [];
const gate = window.document.querySelector('.gate-logo');
const sidebar = window.document.querySelector('.brand-mark');
// The sign-in gate uses the full lockup; the sidebar uses the dashboard cut of
// the same artwork (it is squarer, so it fills a 78px strip without shrinking).
const wanted = { 'sign-in': 'ars-logo-full.png', sidebar: 'dashboard-brand.png' };
for (const [name, image] of [['sign-in', gate], ['sidebar', sidebar]]) {
  if (!image) errors.push(`${name} logo element missing`);
  else if (image.getAttribute('src') !== wanted[name]) errors.push(`${name} does not use ${wanted[name]}`);
  else if (image.getAttribute('alt') !== 'ARS Solartech - All Renewable Solutions') errors.push(`${name} logo alt text missing`);
}
if (/class="(?:gate-lockup|brand-lockup)|\.logo-crop/.test(html + css)) errors.push('legacy cropped/reconstructed lockup still present');
if (logoHeader !== '89504e470d0a1a0a') errors.push('full logo asset is not a PNG');
if (dashHeader !== '89504e470d0a1a0a') errors.push('dashboard logo asset is not a PNG');
if (!/\.gate-logo\s*\{[^}]*object-fit:\s*contain/s.test(css)) errors.push('sign-in logo does not use contain sizing');
if (!/\.brand-mark\s*\{[^}]*object-fit:\s*contain/s.test(css)) errors.push('sidebar logo does not use contain sizing');
if (!/@media\s*\(max-width:\s*520px\)/.test(css) || !/@media\s*\(max-width:\s*900px\)/.test(css)) errors.push('phone/tablet logo breakpoints missing');
if (!/@media\s*\(max-width:\s*380px\)/.test(css)) errors.push('compact-phone logo breakpoint missing');
if (!/height:\s*78px/.test(css) || !/\.brand-mark\s*\{[^}]*max-height:\s*68px/s.test(css)) errors.push('desktop sidebar does not allocate enough space for full artwork');

if (errors.length) {
  console.error('FAIL - logo responsive smoke test:');
  errors.forEach((error) => console.error('  • ' + error));
  process.exit(1);
}
console.log('ok - full original logo lockup is uncropped on sign-in and responsive sidebar');
process.exit(0);
