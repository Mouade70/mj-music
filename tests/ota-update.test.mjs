import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs';
// ota.ts imports Capacitor; test the pure logic by extracting it is overkill —
// assert the contract in source + reimplement compare semantics via regex-free checks.
const s = fs.readFileSync('src/engine/ota.ts', 'utf8');
const java = fs.readFileSync('android/app/src/main/java/app/mjmusic/android/MjUpdatePlugin.java', 'utf8');
const manifest = fs.readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
test('OTA checks GitHub releases of this repo only', () => {
  assert.match(s, /Mouade70\/mj-music/);
  assert.match(s, /releases\/latest/);
  assert.match(s, /compareVersions\(rel\.version, current\) > 0/);
});
test('OTA accepts only GitHub-hosted APK assets, no drafts/prereleases', () => {
  assert.match(s, /json\.draft \|\| json\.prerelease/);
  assert.match(s, /githubusercontent/);
  assert.match(java, /githubusercontent\.com/);
  assert.match(java, /bad-redirect/);
});
test('OTA downloads in-app with progress and opens Android installer', () => {
  assert.match(java, /notifyListeners\("progress"/);
  assert.match(java, /application\/vnd\.android\.package-archive/);
  assert.match(java, /ACTION_MANAGE_UNKNOWN_APP_SOURCES/);
  assert.match(manifest, /REQUEST_INSTALL_PACKAGES/);
});
test('version bumped to 4.5.0 / 450', () => {
  assert.match(fs.readFileSync('package.json', 'utf8'), /"version": "4\.5\.0"/);
  assert.match(fs.readFileSync('android/app/build.gradle', 'utf8'), /versionCode 450/);
});

/* ---- Task C: auto OTA (SHA-256, resume, PackageInstaller) ---- */
import './ts-loader.mjs';
const ota = await import('../src/engine/ota.ts');
const HEX = '0123456789abcdef'.repeat(4);
const OTHER = 'f'.repeat(64);

test('extractSha256 prefers the GitHub asset digest', () => {
  assert.equal(ota.extractSha256(`SHA-256: ${OTHER}`, 'mj.apk', `sha256:${HEX}`), HEX);
  assert.equal(ota.extractSha256('', 'mj.apk', HEX.toUpperCase()), HEX);
  assert.equal(ota.extractSha256('', 'mj.apk', 'sha256:not-hex'), undefined);
});
test('extractSha256 reads sha256sum / labelled notes, ignores bare hashes', () => {
  assert.equal(ota.extractSha256(`${HEX}  mj-music-4.5.0.apk`, 'mj-music-4.5.0.apk'), HEX);
  assert.equal(ota.extractSha256(`SHA256 (mj.apk) = ${HEX}`, 'mj.apk'), HEX);
  assert.equal(ota.extractSha256(`**SHA-256:** \`${HEX}\``, 'mj.apk'), HEX);
  assert.equal(ota.extractSha256(`commit ${HEX} shipped`, 'mj.apk'), undefined);
  assert.equal(ota.extractSha256(`${OTHER}  other.apk`, 'mj.apk'), undefined);
});
test('releaseFromGithub carries size + sha256 from asset digest', () => {
  const rel = ota.releaseFromGithub({
    tag_name: 'v4.5.0', body: 'notes', html_url: 'https://github.com/x',
    assets: [{ name: 'mj-music-4.5.0.apk', size: 3000000, digest: `sha256:${HEX}`,
      browser_download_url: 'https://github.com/Mouade70/mj-music/releases/download/v4.5.0/mj-music-4.5.0.apk' }],
  });
  assert.equal(rel.version, '4.5.0');
  assert.equal(rel.sha256, HEX);
  assert.equal(rel.size, 3000000);
});
test('auto-download setting defaults on, persists off', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
  };
  globalThis.window = { dispatchEvent: () => true };
  assert.equal(ota.getOtaAutoDownload(), true);
  ota.setOtaAutoDownload(false);
  assert.equal(ota.getOtaAutoDownload(), false);
  ota.setOtaAutoDownload(true);
  assert.equal(ota.getOtaAutoDownload(), true);
  assert.equal(ota.otaCheckDue(Date.now()), true);
});
test('Java installs via PackageInstaller session, silent when permitted', () => {
  assert.match(java, /PackageInstaller\.SessionParams/);
  assert.match(java, /MODE_FULL_INSTALL/);
  assert.match(java, /USER_ACTION_NOT_REQUIRED/);
  assert.match(java, /session\.commit\(/);
  assert.match(java, /MjInstallReceiver/);
  const receiver = fs.readFileSync(
    'android/app/src/main/java/app/mjmusic/android/MjInstallReceiver.java', 'utf8');
  assert.match(receiver, /STATUS_PENDING_USER_ACTION/);
  assert.match(receiver, /STATUS_SUCCESS/);
  assert.match(manifest, /MjInstallReceiver/);
});
test('Java download resumes with Range and verifies SHA-256 + archive', () => {
  assert.match(java, /"Range", "bytes=" \+ offset/);
  assert.match(java, /code == 206/);
  assert.match(java, /code == 416/);
  assert.match(java, /MessageDigest\.getInstance\("SHA-256"\)/);
  assert.match(java, /sha256-mismatch/);
  assert.match(java, /getPackageArchiveInfo/);
  assert.match(java, /archiveCode > currentCode/);
  assert.match(java, /\.part"/);
});
test('banner auto-checks, auto-downloads per setting, shows progress', () => {
  const banner = fs.readFileSync('src/components/OtaUpdate.tsx', 'utf8');
  assert.match(banner, /OTA_CHECK_INTERVAL_MS/);
  assert.match(banner, /visibilitychange/);
  assert.match(banner, /getOtaAutoDownload\(\)/);
  assert.match(banner, /install\(r, true\)/);
  assert.match(banner, /ota-progress/);
  assert.match(banner, /onOtaInstallStatus/);
  const app = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(app, /setOtaAutoDownload/);
  assert.match(app, /t\.autoUpdate/);
});
