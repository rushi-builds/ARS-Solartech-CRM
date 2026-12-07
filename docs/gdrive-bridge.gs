/**
 * ARS Solartech - Google Apps Script bridge (reference implementation).
 *
 * Deploy: Extensions > Apps Script > Deploy > New deployment > Web app,
 *   "Execute as: me", "Who has access: anyone with the link".
 *
 * The URL is public by design - Apps Script has no other way to be called from
 * a Worker - so the secret is the only lock on this shop's entire drawing
 * archive. Everything below exists because of that one fact.
 *
 * Script properties to set (Project Settings > Script properties):
 *
 *   SECRET       the current shared secret, long and random (32+ chars)
 *   SECRET_OLD   optional, the previous secret during a rotation window
 *   ROOT_FOLDER  the Drive folder id the CRM is allowed to touch
 *
 * ROOT_FOLDER is the important one. Without it, `read` will hand back any file
 * the owning Google account can see - personal documents included - to anyone
 * who has the secret and a file id.
 */

var MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
var MAX_READ_BYTES = 25 * 1024 * 1024;

function prop_(name) {
  return PropertiesService.getScriptProperties().getProperty(name) || '';
}

/**
 * Constant-time string comparison.
 *
 * `a === b` stops at the first differing character, so the time it takes leaks
 * how much of the secret a guess got right. Comparing every character of a
 * fixed-length digest removes that signal.
 */
function safeEqual_(a, b) {
  a = String(a || '');
  b = String(b || '');
  var da = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, a);
  var db = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, b);
  var diff = 0;
  for (var i = 0; i < da.length; i++) diff |= (da[i] ^ db[i]);
  return diff === 0 && a.length === b.length;
}

function authorised_(secret) {
  if (!secret) return false;
  var current = prop_('SECRET');
  var previous = prop_('SECRET_OLD');
  if (current && safeEqual_(secret, current)) return true;
  // The rotation window: set SECRET to the new value and SECRET_OLD to the old
  // one, redeploy the Worker secret, then clear SECRET_OLD. Without this an
  // upload in flight fails the moment the secret changes.
  if (previous && safeEqual_(secret, previous)) return true;
  return false;
}

function rootFolder_() {
  var id = prop_('ROOT_FOLDER');
  if (!id) throw new Error('ROOT_FOLDER is not set on this script');
  return DriveApp.getFolderById(id);
}

/** Walks up from a file to check it really lives under the CRM root. */
function insideRoot_(file) {
  var rootId = prop_('ROOT_FOLDER');
  if (!rootId) return false;
  var seen = {};
  var queue = [];
  var parents = file.getParents();
  while (parents.hasNext()) queue.push(parents.next());
  var guard = 0;
  while (queue.length && guard++ < 200) {
    var folder = queue.shift();
    var id = folder.getId();
    if (id === rootId) return true;
    if (seen[id]) continue;
    seen[id] = true;
    var up = folder.getParents();
    while (up.hasNext()) queue.push(up.next());
  }
  return false;
}

/** `Orders/ARS-2627-001` under the root, created only inside the root. */
function folderFor_(path) {
  var folder = rootFolder_();
  var parts = String(path || '').split('/');
  for (var i = 0; i < parts.length; i++) {
    var name = String(parts[i] || '').replace(/[^A-Za-z0-9 ._()-]/g, '').trim();
    if (!name || name === '.' || name === '..') continue;
    var existing = folder.getFoldersByName(name);
    folder = existing.hasNext() ? existing.next() : folder.createFolder(name);
  }
  return folder;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad request' });
  }

  // One generic message for every rejection. "wrong secret" versus "no such
  // file" tells a prober which half they got right.
  if (!authorised_(body.secret)) return json_({ ok: false, error: 'not allowed' });

  try {
    if (body.action === 'read') {
      var fileId = String(body.fileId || '');
      if (!/^[A-Za-z0-9_-]{10,100}$/.test(fileId)) return json_({ ok: false, error: 'not allowed' });
      var file = DriveApp.getFileById(fileId);
      if (!insideRoot_(file)) return json_({ ok: false, error: 'not allowed' });
      var blob = file.getBlob();
      if (blob.getBytes().length > MAX_READ_BYTES) return json_({ ok: false, error: 'file too large' });
      return json_({
        ok: true,
        base64: Utilities.base64Encode(blob.getBytes()),
        mimeType: file.getMimeType(),
        name: file.getName()
      });
    }

    var base64 = String(body.base64 || '');
    if (!base64) return json_({ ok: false, error: 'no file' });
    // base64 inflates by about 4/3; check before decoding so an oversized
    // payload is refused without being materialised.
    if (base64.length * 0.75 > MAX_UPLOAD_BYTES) return json_({ ok: false, error: 'file too large' });

    var name = String(body.fileName || 'file').replace(/[\\/\r\n\t]/g, '_').slice(0, 180);
    var target = folderFor_(body.folder);
    var decoded = Utilities.base64Decode(base64);
    var created = target.createFile(
      Utilities.newBlob(decoded, String(body.mimeType || 'application/octet-stream'), name)
    );
    return json_({ ok: true, fileId: created.getId() });
  } catch (err) {
    // Never return err.message: it carries Drive internals and sometimes paths.
    console.error(err);
    return json_({ ok: false, error: 'archive error' });
  }
}

function doGet() {
  return json_({ ok: false, error: 'not allowed' });
}
