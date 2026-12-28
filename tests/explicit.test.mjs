import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { normalizeExplicitState } = await import('../src/types.ts');
const { mapSong, saavnExplicitState } = await import('../src/engine/saavn.ts');
const { itunesExplicitState, deezerExplicitState, verifyAgainstRefs } =
  await import('../src/engine/search.ts');
const { audiusExplicitState } = await import('../src/engine/audius.ts');
const { applyFilters, facetCounts } = await import('../src/engine/filters.ts');

const track = (explicit, extra = {}) => ({
  id: `saavn:${explicit ?? 'none'}-${Math.random()}`,
  source: 'saavn',
  sourceId: 'x',
  title: 'Song',
  artist: 'Artist',
  cover: '',
  duration: 200,
  explicit,
  ...extra,
});

test('MM005 normalizeExplicitState handles tri-state and legacy booleans', () => {
  assert.equal(normalizeExplicitState('explicit'), 'explicit');
  assert.equal(normalizeExplicitState('clean'), 'clean');
  assert.equal(normalizeExplicitState('unknown'), 'unknown');
  assert.equal(normalizeExplicitState(true), 'explicit'); // legacy persisted
  assert.equal(normalizeExplicitState(false), 'clean'); // legacy persisted
  assert.equal(normalizeExplicitState(undefined), 'unknown');
  assert.equal(normalizeExplicitState(null), 'unknown');
  assert.equal(normalizeExplicitState('yes'), 'unknown');
});

test('MM005 Saavn: missing explicitContent is unknown, not clean', () => {
  assert.equal(saavnExplicitState(true), 'explicit');
  assert.equal(saavnExplicitState(false), 'clean');
  assert.equal(saavnExplicitState(undefined), 'unknown');
  assert.equal(saavnExplicitState(null), 'unknown');

  const base = {
    id: 'abc',
    name: 'Song',
    duration: 200,
    downloadUrl: [{ quality: '160kbps', url: 'https://example.com/a.m4a' }],
    artists: { primary: [{ id: '1', name: 'Artist' }] },
    image: [],
  };
  assert.equal(mapSong({ ...base, explicitContent: true }).explicit, 'explicit');
  assert.equal(mapSong({ ...base, explicitContent: false }).explicit, 'clean');
  assert.equal(mapSong({ ...base }).explicit, 'unknown');
});

test('MM005 iTunes / Deezer / Audius explicit mapping', () => {
  assert.equal(itunesExplicitState('explicit'), 'explicit');
  assert.equal(itunesExplicitState('cleaned'), 'clean');
  assert.equal(itunesExplicitState('notExplicit'), 'clean');
  assert.equal(itunesExplicitState(undefined), 'unknown');
  assert.equal(itunesExplicitState('something-else'), 'unknown');

  assert.equal(deezerExplicitState(true), 'explicit');
  assert.equal(deezerExplicitState(false), 'clean');
  assert.equal(deezerExplicitState(undefined), 'unknown');

  // Audius payload has no explicit flag: unknown, never implied clean.
  assert.equal(audiusExplicitState({}), 'unknown');
  assert.equal(audiusExplicitState({ is_explicit: true }), 'explicit');
  assert.equal(audiusExplicitState({ is_explicit: false }), 'clean');
});

test('MM005 clean filter = confirmed clean only; unknown excluded from both', () => {
  const tracks = [track('explicit'), track('clean'), track('unknown'), track(undefined)];
  assert.deepEqual(
    applyFilters(tracks, { explicit: 'clean' }).map((t) => t.explicit),
    ['clean'],
  );
  assert.deepEqual(
    applyFilters(tracks, { explicit: 'explicit' }).map((t) => t.explicit),
    ['explicit'],
  );
  assert.equal(applyFilters(tracks, { explicit: 'all' }).length, 4);
  // Legacy persisted boolean false still counts as confirmed clean.
  assert.equal(applyFilters([track(false)], { explicit: 'clean' }).length, 1);
});

test('MM005 facets count unknown separately', () => {
  const facets = facetCounts([
    track('explicit'),
    track('clean'),
    track('clean'),
    track('unknown'),
    track(undefined),
  ]);
  assert.deepEqual(facets.explicit, { clean: 2, explicit: 1, unknown: 2 });
});

test('MM005 verifyAgainstRefs fills unknown but never overwrites known', () => {
  const ref = {
    title: 'Song',
    artist: 'Artist',
    cover: '',
    duration: 200,
    explicit: 'explicit',
    source: 'itunes',
  };
  const [filled] = verifyAgainstRefs([track('unknown')], [ref]);
  assert.equal(filled.verified, true);
  assert.equal(filled.explicit, 'explicit');

  const [kept] = verifyAgainstRefs([track('clean')], [ref]);
  assert.equal(kept.explicit, 'clean');

  const [keptExplicit] = verifyAgainstRefs(
    [track('explicit')],
    [{ ...ref, explicit: 'clean' }],
  );
  assert.equal(keptExplicit.explicit, 'explicit');
});
