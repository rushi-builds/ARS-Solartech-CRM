// Exercise the Apps Script code itself with a small in-memory Drive stand-in.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

let next = 1, locks = 0;
const all = new Map();
const iterator = values => { let i = 0; return { hasNext: () => i < values.length, next: () => values[i++] }; };
class Folder {
  constructor(name) { this.name = name; this.folders = []; this.files = []; }
  getFoldersByName(name) { return iterator(this.folders.filter(f => f.name === name)); }
  createFolder(name) { const f = new Folder(name); this.folders.push(f); return f; }
  getFiles() { return iterator(this.files); }
  createFile(blob) {
    const f = { id: String(next++), name: blob.name, bytes: blob.bytes, mime: blob.mime, description: '',
      getId() { return this.id; }, getName() { return this.name; }, getSize() { return this.bytes.length; },
      getMimeType() { return this.mime; }, getDescription() { return this.description; },
      setDescription(x) { this.description = x; },
      getBlob() { return { getBytes: () => this.bytes, getContentType: () => this.mime }; } };
    this.files.push(f); all.set(f.id, f); return f;
  }
}
const root = new Folder('root');
const context = {
  DriveApp: { getRootFolder: () => root, getFileById: id => all.get(id) },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ setMimeType: () => s }) },
  LockService: { getScriptLock: () => ({ waitLock: () => { assert.equal(locks, 0); locks++; }, releaseLock: () => { locks--; } }) },
  Utilities: { DigestAlgorithm: { SHA_256: 'sha256' }, base64Decode: s => Buffer.from(s, 'base64'),
    base64Encode: b => Buffer.from(b).toString('base64'),
    computeDigest: (_, bytes) => [...createHash('sha256').update(typeof bytes === 'string' ? bytes : Buffer.from(bytes)).digest()],
    newBlob: (bytes, mime, name) => ({ bytes, mime, name }) },
};
vm.createContext(context);
vm.runInContext(readFileSync('scripts/gdrive-bridge.gs', 'utf8'), context);
const secret = 'REPLACE_WITH_THE_EXISTING_PRIVATE_SECRET';
const call = data => JSON.parse(context.doPost({ postData: { contents: JSON.stringify({ secret, ...data }) } }));
const payload = { folder: 'ARS Software Cloud Data/OC and Imported Orders', fileName: 'OC_2026-11-21.pdf',
  base64: Buffer.from('same content').toString('base64'), mimeType: 'application/pdf', dedupeScope: 'import-original' };
const a = call(payload), b = call({ ...payload, fileName: 'OC_2026-11-22.pdf' });
assert.equal(a.ok, true); assert.equal(a.archiveVersion, 2); assert.equal(a.deduplicated, false);
assert.equal(b.fileId, a.fileId); assert.equal(b.deduplicated, true);
const folder = root.folders[0].folders[0].folders[0];
assert.equal(folder.name, 'OC and Imported Orders'); assert.equal(folder.files.length, 1);
const changed = call({ ...payload, base64: Buffer.from('new content').toString('base64') });
assert.notEqual(changed.fileId, a.fileId); assert.equal(folder.files.length, 2);
const differentScope = call({ ...payload, dedupeScope: 'different record' });
assert.notEqual(differentScope.fileId, a.fileId);
const otherFolder = call({ ...payload, folder: 'ARS Software Cloud Data/Reports/invoice' });
assert.notEqual(otherFolder.fileId, a.fileId);
assert.equal(call({ action: 'read', fileId: a.fileId }).base64, payload.base64);
assert.equal(call({ ...payload, folder: '../outside' }).ok, false);
assert.equal(call({ ...payload, secret: 'wrong' }).ok, false);
assert.equal(locks, 0);
console.log('Bridge: nested folders, exact duplicate reuse, separate versions/scopes, read and authorization passed.');
