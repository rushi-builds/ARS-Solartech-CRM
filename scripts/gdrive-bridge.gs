/*
 * ARS CRM Drive bridge. Deploy as a web app executing as the Drive owner.
 * Keep the existing secret here until it can be rotated together with the
 * Worker's GDRIVE_BRIDGE_SECRET; never commit the real secret to the repo.
 * This version supports nested paths and avoids repeat copies of identical
 * bytes (or canonical report fingerprints) within the same folder. Existing files are not moved.
 */
const ROOT_FOLDER_NAME = 'CRM_Cloud_Attachments';
const BRIDGE_SECRET = 'REPLACE_WITH_THE_EXISTING_PRIVATE_SECRET';

function getOrCreateFolder(parent, name) {
  const iter = parent.getFoldersByName(name);
  return iter.hasNext() ? iter.next() : parent.createFolder(name);
}
function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
function hex_(bytes) {
  return bytes.map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    if (data.secret !== BRIDGE_SECRET) return json_({ ok: false, error: 'unauthorized' });
    if (data.action === 'read' && data.fileId) {
      const file = DriveApp.getFileById(data.fileId);
      const blob = file.getBlob();
      return json_({ ok: true, fileName: file.getName(), name: file.getName(),
        mimeType: blob.getContentType(), base64: Utilities.base64Encode(blob.getBytes()) });
    }
    // Kept for compatibility with the existing bridge; the CRM does not use it.
    if (data.action === 'delete' && data.fileId) {
      DriveApp.getFileById(data.fileId).setTrashed(true);
      return json_({ ok: true });
    }
    const bytes = Utilities.base64Decode(data.base64);
    const folder = String(data.folder || '');
    const parts = folder.split('/').filter(Boolean);
    if (parts.some(part => part === '.' || part === '..')) return json_({ ok: false, error: 'invalid folder path' });

    // Lock folder creation and deduplication together, so two CRM requests do
    // not both create the same folder or file at the same time.
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      let target = getOrCreateFolder(DriveApp.getRootFolder(), ROOT_FOLDER_NAME);
      for (const part of parts) target = getOrCreateFolder(target, part);
      let marker = '';
      let bytesHash = '';
      const names = new Set();
      if (data.dedupeScope) {
        const fingerprint = String(data.dedupeFingerprint || '');
        if (fingerprint && !/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error('invalid report fingerprint');
        bytesHash = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes));
        const contentHash = fingerprint || bytesHash;
        const scoped = String(data.dedupeScope) + ':' + contentHash;
        marker = 'ARSCRM-SHA256:' + hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, scoped));
        const files = target.getFiles();
        while (files.hasNext()) {
          const file = files.next();
          if (file.isTrashed()) continue;
          names.add(file.getName());
          const description = String(file.getDescription() || '');
          if (description.indexOf(marker + ':') === 0 &&
              hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, file.getBlob().getBytes())) === description.slice(marker.length + 1)) {
            return json_({ ok: true, fileId: file.getId(), fileName: file.getName(),
              size: file.getSize(), mimeType: file.getMimeType(), archiveVersion: 3,
              folder: folder, deduplicated: true });
          }
        }
      }
      // Distinct documents may have the same short name on the same day.
      // Keep both without silently overwriting either one.
      let name = String(data.fileName || 'file');
      if (names.has(name)) {
        const match = /^(.*?)(\.[A-Za-z0-9]{1,8})?$/.exec(name);
        const base = match[1], ext = match[2] || '';
        let n = 2;
        while (names.has(base + ' (' + n + ')' + ext)) n++;
        name = base + ' (' + n + ')' + ext;
      }
      const blob = Utilities.newBlob(bytes, data.mimeType || 'application/octet-stream', name);
      const file = target.createFile(blob);
      if (marker) file.setDescription(marker + ':' + bytesHash);
      return json_({ ok: true, fileId: file.getId(), fileName: file.getName(),
        size: file.getSize(), mimeType: file.getMimeType(), archiveVersion: 3,
        folder: folder, deduplicated: false });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}
