import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs';
import './ts-loader.mjs';
const { nativeIntentToLaunch } = await import('../src/engine/nativeIntents.ts');
const manifest = fs.readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
const read = (p) => fs.readFileSync(p, 'utf8');

test('shortcut tabs map to in-app routes, junk is dropped', () => {
  assert.deepEqual(nativeIntentToLaunch({ tab: 'search' }), { tab: 'search' });
  assert.deepEqual(nativeIntentToLaunch({ tab: 'library' }), { tab: 'library' });
  assert.deepEqual(nativeIntentToLaunch({ tab: 'downloads' }), { tab: 'downloads' });
  assert.equal(nativeIntentToLaunch({ tab: 'admin' }), null);
  assert.equal(nativeIntentToLaunch({}), null);
  assert.equal(nativeIntentToLaunch(null), null);
});
test('shared link goes to import, shared text becomes search', () => {
  const link = nativeIntentToLaunch({ text: 'listen https://open.spotify.com/playlist/abc now' });
  assert.equal(link.tab, 'import');
  assert.equal(link.sharedUrl, 'https://open.spotify.com/playlist/abc');
  assert.deepEqual(nativeIntentToLaunch({ text: '  Fairuz  ' }),
    { tab: 'search', search: 'Fairuz' });
});
test('manifest declares shortcuts, share target, widget, install receiver', () => {
  assert.match(manifest, /android\.app\.shortcuts/);
  assert.match(manifest, /android\.intent\.action\.SEND/);
  assert.match(manifest, /text\/plain/);
  assert.match(manifest, /NowPlayingWidgetProvider/);
  assert.match(manifest, /APPWIDGET_UPDATE/);
  const shortcuts = read('android/app/src/main/res/xml/shortcuts.xml');
  for (const tab of ['search', 'library', 'downloads'])
    assert.match(shortcuts, new RegExp(`app\\.mjmusic\\.android://tab/${tab}`));
});
test('MainActivity captures cold + warm intents, plugin drains once', () => {
  const main = read('android/app/src/main/java/app/mjmusic/android/MainActivity.java');
  assert.match(main, /registerPlugin\(MjNativePlugin\.class\)/);
  assert.match(main, /NativeIntents\.capture\(getIntent\(\)\)/);
  assert.match(main, /onNewIntent/);
  const holder = read('android/app/src/main/java/app/mjmusic/android/NativeIntents.java');
  assert.match(holder, /ACTION_SEND/);
  assert.match(holder, /drain\(\)/);
  const app = read('src/App.tsx');
  assert.match(app, /startNativeIntents/);
});
test('widget shows now playing and controls PlaybackService', () => {
  const widget = read('android/app/src/main/java/app/mjmusic/android/NowPlayingWidgetProvider.java');
  assert.match(widget, /PlaybackService\.instance/);
  assert.match(widget, /player\.pause\(\)/);
  assert.match(widget, /player\.play\(\)/);
  assert.match(widget, /seekToNextMediaItem/);
  const service = read('android/app/src/main/java/app/mjmusic/android/PlaybackService.java');
  assert.match(service, /publishWidgetState/);
  assert.match(service, /NowPlayingWidgetProvider\.updateAll/);
  const layout = read('android/app/src/main/res/layout/widget_now_playing.xml');
  assert.match(layout, /widget_title/);
  assert.match(layout, /widget_play_pause/);
});
test('removed features stay removed (no sleep/karaoke/expressive)', () => {
  const all = [manifest,
    read('src/engine/ota.ts'), read('src/engine/nativeIntents.ts'),
    read('android/app/src/main/java/app/mjmusic/android/NowPlayingWidgetProvider.java'),
  ].join('\n').toLowerCase();
  assert.doesNotMatch(all, /sleep|karaoke|expressive/);
});
