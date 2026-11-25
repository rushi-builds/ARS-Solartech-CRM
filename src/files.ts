/**
 * What a file actually is, decided by the Worker, not by the browser.
 *
 * The upload used to trust `File.type` — a string the client chooses — and it
 * accepted anything under the size limit. `File.type` is empty for a `.dwg` on
 * half the machines in a plant, and it is `application/pdf` for anything a
 * determined person renames. So the checks here read the first bytes and decide
 * from those, then compare that with the extension the person actually used.
 *
 * The rule the shop needs: a drawing, a PO, a photo, a sheet or an archive may
 * be attached. Nothing else — no executables, no scripts, no HTML, and no SVG
 * (an SVG is a document that can carry a script, which is why browsers refuse to
 * run one from a download).
 */

export type Inspect = {
  ok: boolean;
  /** The type we are going to store, whatever the browser claimed. */
  mime: string;
  /** How the file is shown: image, pdf, cad, sheet, doc, archive, text. */
  kind: string;
  /** Plain words for the person who uploaded it. */
  reason?: string;
};

type Rule = { mime: string; kind: string; test: (b: Uint8Array) => boolean };

const starts = (bytes: Uint8Array, sig: number[], at = 0): boolean =>
  bytes.length >= at + sig.length && sig.every((v, i) => bytes[at + i] === v);

const ascii = (bytes: Uint8Array, at: number, len: number): string => {
  let s = '';
  for (let i = 0; i < len && at + i < bytes.length; i++) s += String.fromCharCode(bytes[at + i]);
  return s;
};

/** Printable text: no NULs and few control bytes. */
function looksTextual(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 2048);
  if (!n) return false;
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    if (b === 0) return false;
    if (b < 9 || (b > 13 && b < 32)) bad++;
  }
  return bad / n < 0.02;
}

const RULES: Rule[] = [
  { mime: 'application/pdf', kind: 'pdf', test: (b) => ascii(b, 0, 4) === '%PDF' },
  { mime: 'image/png', kind: 'image', test: (b) => starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  { mime: 'image/jpeg', kind: 'image', test: (b) => starts(b, [0xff, 0xd8, 0xff]) },
  { mime: 'image/gif', kind: 'image', test: (b) => ascii(b, 0, 4) === 'GIF8' },
  { mime: 'image/webp', kind: 'image', test: (b) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP' },
  { mime: 'image/heic', kind: 'image', test: (b) => ascii(b, 4, 4) === 'ftyp' && /hei[cx]|mif1/.test(ascii(b, 8, 8)) },
  // AutoCAD. DWG starts with "AC10xx"; DXF is plain text that opens with a
  // "SECTION" record, which the text rule below catches.
  { mime: 'image/vnd.dwg', kind: 'cad', test: (b) => /^AC1\d/.test(ascii(b, 0, 6)) },
  // Office: docx/xlsx/pptx are zips; the legacy formats are OLE containers.
  { mime: 'application/zip', kind: 'archive', test: (b) => starts(b, [0x50, 0x4b, 0x03, 0x04]) },
  { mime: 'application/x-ole-storage', kind: 'doc', test: (b) => starts(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) },
  { mime: 'application/x-rar-compressed', kind: 'archive', test: (b) => ascii(b, 0, 4) === 'Rar!' },
  { mime: 'application/x-7z-compressed', kind: 'archive', test: (b) => starts(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]) },
];

/** Plain words for the kind of file the bytes turned out to be. */
const KIND_WORDS: Record<string, string> = {
  pdf: 'a PDF',
  image: 'a picture',
  cad: 'a CAD drawing',
  sheet: 'a spreadsheet',
  doc: 'a Word/Office document',
  archive: 'a zip archive',
  text: 'a plain text file',
};

/** Extensions we accept, and the kind each one shows as. */
const EXT_KIND: Record<string, string> = {
  pdf: 'pdf',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', heic: 'image',
  dwg: 'cad', dxf: 'cad', step: 'cad', stp: 'cad', iges: 'cad', igs: 'cad',
  xlsx: 'sheet', xls: 'sheet', csv: 'sheet', ods: 'sheet',
  docx: 'doc', doc: 'doc', odt: 'doc', txt: 'text', rtf: 'doc',
  zip: 'archive', rar: 'archive', '7z': 'archive',
};

/** Things we refuse by name even if the bytes look harmless. */
const BANNED_EXT = new Set([
  'exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'pif', 'vbs', 'vbe', 'js', 'mjs', 'jse',
  'wsf', 'wsh', 'ps1', 'psm1', 'sh', 'bash', 'jar', 'apk', 'dll', 'so', 'dylib',
  'html', 'htm', 'xhtml', 'svg', 'php', 'asp', 'aspx', 'jsp', 'cgi', 'py', 'rb',
]);

export function extensionOf(filename: string): string {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(filename || '').trim());
  return m ? m[1].toLowerCase() : '';
}

/**
 * Read the bytes and say what this file is. `ok: false` always carries a reason
 * that a shop-floor user can act on, never a code.
 */
export function inspectFile(bytes: Uint8Array, filename: string, limitBytes: number): Inspect {
  const ext = extensionOf(filename);
  const fail = (reason: string, kind = 'file'): Inspect => ({
    ok: false, mime: 'application/octet-stream', kind, reason,
  });

  if (!bytes.length) return fail('That file is empty.');
  if (bytes.length > limitBytes) {
    return fail(`That file is ${(bytes.length / 1048576).toFixed(1)} MB — the limit is ${Math.round(limitBytes / 1048576)} MB.`);
  }
  if (!ext) return fail('Give the file a name with an extension, so we can tell what it is.');
  if (BANNED_EXT.has(ext)) {
    return fail(`“.${ext}” files are not accepted. Attach a drawing, a PDF, a photo, a sheet or a zip.`);
  }

  // Executables first, whatever the name says.
  if (starts(bytes, [0x4d, 0x5a])) return fail('That looks like a Windows program, not a document.');
  if (starts(bytes, [0x7f, 0x45, 0x4c, 0x46])) return fail('That looks like a program, not a document.');
  const head = ascii(bytes, 0, 400).toLowerCase();
  if (head.trimStart().startsWith('<!doctype html') || head.trimStart().startsWith('<html')) {
    return fail('That is a web page, not a document.');
  }
  if (/^\s*<svg[\s>]/.test(head)) return fail('SVG files are not accepted — save it as PNG or PDF.');

  const wantedKind = EXT_KIND[ext];
  if (!wantedKind) {
    return fail(`“.${ext}” is not a file type this workspace accepts.`);
  }

  const rule = RULES.find((r) => r.test(bytes));
  const textual = looksTextual(bytes);

  // Office files are zips or OLE containers; a .docx that is really a PNG is a
  // rename, and saying so is more useful than storing something unopenable.
  const officeByExt = ['docx', 'xlsx', 'xls', 'ods', 'odt', 'pptx'].includes(ext);
  const cadText = ['dxf', 'step', 'stp', 'iges', 'igs'].includes(ext);
  const textByExt = ['csv', 'txt', 'rtf'].includes(ext);

  if (cadText || textByExt) {
    if (!textual) return fail(`That “.${ext}” file is not text — it may have been renamed.`, wantedKind);
    const mime = ext === 'csv' ? 'text/csv' : ext === 'dxf' ? 'image/vnd.dxf' : 'text/plain';
    return { ok: true, mime, kind: wantedKind };
  }

  if (!rule) {
    // Every extension that can legitimately be plain text was answered above, so
    // a name like `.pdf` holding prose is a rename — refuse it rather than store
    // something nobody can open later.
    return fail('That file’s contents do not match its name, so we cannot confirm what it is.');
  }

  if (officeByExt && rule.kind !== 'archive' && rule.kind !== 'doc') {
    return fail(`That “.${ext}” file is not a valid Office document.`, wantedKind);
  }
  const sameKind = rule.kind === wantedKind || officeByExt;
  if (!sameKind) {
    return fail(`The name says “.${ext}”, but what is inside is ${KIND_WORDS[rule.kind] || 'a different kind of file'}.`, wantedKind);
  }
  return { ok: true, mime: rule.mime, kind: wantedKind };
}
