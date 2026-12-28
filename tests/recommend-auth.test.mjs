import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { inferTags, buildTasteVector, scoreCandidate, mmrRerank, rankByTaste, sessionTagBoost } =
  await import('../src/engine/taste.ts');

const tr = (title, artist, extra = {}) => ({
  id: `${title}|${artist}`, source: 'saavn', sourceId: 'x', title, artist,
  cover: '', duration: 200, ...extra,
});

test('tags inferred from metadata + language', () => {
  assert.ok(inferTags(tr('Didi', 'Cheb Khaled', { language: 'arabic' })).includes('rai'));
  assert.ok(inferTags(tr('Trap King', 'X')).includes('hiphop'));
  assert.ok(inferTags(tr('Song', 'Y', { language: 'hindi' })).includes('bollywood'));
});

test('taste vector + scoring: loved artist/tag beats unrelated', () => {
  const vector = buildTasteVector([
    { track: tr('Didi', 'Cheb Khaled', { language: 'arabic' }), weight: 6 },
    { track: tr('Aicha', 'Cheb Khaled', { language: 'arabic' }), weight: 4 },
  ]);
  const loved = scoreCandidate(tr('Abdel Kader', 'Cheb Khaled', { language: 'arabic' }), vector, { hour: 14 });
  const other = scoreCandidate(tr('Metal Storm', 'Rock Band', { language: 'english' }), vector, { hour: 14 });
  assert.ok(loved.score > other.score);
  assert.ok(loved.reasons.includes('artist'));
});

test('MMR diversity: one artist cannot fill the shelf', () => {
  const vector = buildTasteVector([{ track: tr('A', 'Same Artist'), weight: 6 }]);
  const pool = [
    ...Array.from({ length: 8 }, (_, i) => tr(`Song ${i}`, 'Same Artist')),
    tr('Other One', 'Artist B'), tr('Other Two', 'Artist C'), tr('Other Three', 'Artist D'),
  ];
  const out = rankByTaste(pool, vector, 6, { hour: 14 });
  const same = out.filter((x) => x.track.artist === 'Same Artist').length;
  assert.ok(same < 6, `expected diversity, got ${same}/6 same artist`);
  assert.equal(mmrRerank([], 5).length, 0);
});

test('session context: night boosts chill, morning boosts energy', () => {
  assert.ok(sessionTagBoost(23).chill > 0);
  assert.ok(sessionTagBoost(8).workout > 0);
});

test('supabase schema: RLS everywhere, admin pinned, no service_role', () => {
  const sql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  for (const table of ['profiles', 'libraries', 'app_config']) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
  }
  assert.match(sql, /is_admin\(\)/);
  assert.match(sql, /role = 'admin'/);
  assert.match(sql, /avatars_write_own/);
  const client = readFileSync(new URL('../src/engine/supabase.ts', import.meta.url), 'utf8');
  assert.ok(!client.includes('service_role') || client.includes('NEVER'));
  assert.ok(!/service_role['"]?\s*[:=]\s*['"][A-Za-z0-9]/.test(client));
});
