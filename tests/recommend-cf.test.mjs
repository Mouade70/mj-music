import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Implicit-feedback CF: item-item cosine + SGD matrix factorization,
// hybridised with the content taste vector and MMR diversity.
// Core relevance claim: seed favorites -> similar tracks rank above
// unrelated ones, including graph neighbours whose metadata shares
// nothing with the seeds, and including very popular unrelated tracks.

const {
  buildImplicitModel, implicitInteractions, buildTasteVector, rankByTaste, scoreCandidate,
} = await import('../src/engine/taste.ts');

const tr = (title, artist, extra = {}) => ({
  id: `${title}|${artist}`, source: 'saavn', sourceId: 'x', title, artist,
  cover: '', duration: 200, ...extra,
});
const HOUR = 3600_000;
const NOW = 1_800_000_000_000;

// Raï/arabic favorites, listened in one session.
const seeds = [
  tr('Didi', 'Cheb Khaled', { language: 'arabic' }),
  tr('Aicha', 'Cheb Khaled', { language: 'arabic' }),
  tr('Ya Rayah', 'Cheb Mami', { language: 'arabic' }),
  tr('Abdel Kader', 'Cheb Khaled', { language: 'arabic' }),
];
const favSignals = seeds.map((track, i) => ({ track, weight: 6, at: NOW - i * HOUR }));

// Graph neighbour: no shared artist/tag/language with the seeds; its only
// link is co-occurring in the seed's suggestion neighbourhood.
const graphNeighbour = tr('Sahara Nights', 'Nour', { language: 'english' });
const graph = [{
  anchor: seeds[0], label: 'suggestions:seed', weight: 1.2,
  tracks: [graphNeighbour, tr('Desert Wind', 'Lina', { language: 'english' })],
}];
const unrelatedPopular = tr('Metal Storm', 'Rock Band', { language: 'english', playCount: 50_000_000 });
const unrelatedJazz = tr('Blue Note', 'Jazz Trio', { language: 'english' });

function hybrid(signals, graphLists = graph) {
  return {
    vector: buildTasteVector(signals),
    model: buildImplicitModel(implicitInteractions(signals, graphLists)),
  };
}

test('item-item cosine: graph neighbour and same-artist beat unrelated', () => {
  const { model } = hybrid(favSignals);
  const sameArtist = tr('New Rai Song', 'Cheb Khaled', { language: 'arabic' });
  assert.ok(model.itemItem(sameArtist) > model.itemItem(graphNeighbour));
  assert.ok(model.itemItem(graphNeighbour) > model.itemItem(unrelatedPopular),
    `graph ${model.itemItem(graphNeighbour)} vs unrelated ${model.itemItem(unrelatedPopular)}`);
  assert.ok(model.similarity(seeds[0], graphNeighbour) > model.similarity(seeds[0], unrelatedJazz));
  assert.equal(model.positives, 4);
  assert.ok(model.confidence > 0 && model.confidence < 0.5, 'thin history = low confidence');
});

test('matrix factorization: learned factors rank similar above unrelated', () => {
  const { model } = hybrid(favSignals);
  const sameArtist = tr('New Rai Song', 'Cheb Khaled', { language: 'arabic' });
  assert.ok(model.matrixFactor(sameArtist) > model.matrixFactor(graphNeighbour));
  assert.ok(model.matrixFactor(graphNeighbour) > model.matrixFactor(unrelatedPopular),
    `mf graph ${model.matrixFactor(graphNeighbour)} vs unrelated ${model.matrixFactor(unrelatedPopular)}`);
  assert.ok(model.score(graphNeighbour).combined > model.score(unrelatedJazz).combined);
});

test('hybrid ranking: seed favorites -> similar above popular unrelated', () => {
  const { vector, model } = hybrid(favSignals);
  const pool = [unrelatedPopular, unrelatedJazz, graphNeighbour,
    tr('New Rai Song', 'Cheb Khaled', { language: 'arabic' }),
    tr('Rai Nights', 'Cheb Hasni', { language: 'arabic' })];
  const ranked = rankByTaste(pool, vector, 5, { hour: 14, model }).map((x) => x.track.title);
  assert.equal(ranked[0], 'New Rai Song');
  assert.ok(ranked.indexOf('Rai Nights') < ranked.indexOf('Metal Storm'), ranked.join(','));
  assert.ok(ranked.indexOf('Sahara Nights') < ranked.indexOf('Metal Storm'),
    `graph neighbour must beat 50M-play unrelated: ${ranked.join(',')}`);
  const scored = scoreCandidate(graphNeighbour, vector, { hour: 14, model });
  assert.ok(scored.reasons.includes('similar'));
});

test('relevance benchmark: precision@5 on a clustered candidate pool', () => {
  // 5 raï/arabic (relevant), 5 rock/metal, 5 jazz — shuffled deterministically.
  const relevant = [
    tr('Rai One', 'Cheb Khaled', { language: 'arabic' }),
    tr('Rai Two', 'Cheb Mami', { language: 'arabic' }),
    tr('Rai Three', 'Cheb Hasni', { language: 'arabic' }),
    tr('Arabic Love', 'Amr Diab', { language: 'arabic' }),
    graphNeighbour,
  ];
  const irrelevant = [
    tr('Metal One', 'Rock Band', { language: 'english', playCount: 9_000_000 }),
    tr('Metal Two', 'Iron Wolves', { language: 'english', playCount: 8_000_000 }),
    tr('Rock Three', 'Stone Field', { language: 'english' }),
    tr('Jazz One', 'Jazz Trio', { language: 'english', playCount: 7_000_000 }),
    tr('Jazz Two', 'Blue Quartet', { language: 'english' }),
    tr('Classical Piano', 'Orchestra Hall', { language: 'english' }),
  ];
  const pool = [irrelevant[0], relevant[2], irrelevant[3], relevant[0], irrelevant[1],
    relevant[4], irrelevant[4], relevant[1], irrelevant[2], relevant[3], irrelevant[5]];
  const { vector, model } = hybrid(favSignals);
  const ranked = rankByTaste(pool, vector, pool.length, { hour: 14, model }).map((x) => x.track.title);
  const relTitles = new Set(relevant.map((t) => t.title));
  const precisionAt5 = ranked.slice(0, 5).filter((t) => relTitles.has(t)).length / 5;
  assert.ok(precisionAt5 >= 0.8, `precision@5=${precisionAt5}: ${ranked.join(',')}`);
  const meanRank = (titles) => titles.reduce((s, t) => s + ranked.indexOf(t), 0) / titles.length;
  assert.ok(meanRank([...relTitles]) < meanRank(irrelevant.map((t) => t.title)));
});

test('skips are negative implicit feedback', () => {
  const skipped = tr('Trap King', 'Rapper X', { language: 'english' });
  const signals = [...favSignals,
    { track: skipped, weight: -2.5, at: NOW }, { track: skipped, weight: -2.5, at: NOW - HOUR }];
  const { model } = hybrid(signals, []);
  const bySkippedArtist = tr('Trap Queen', 'Rapper X', { language: 'english' });
  const neutral = tr('Quiet Song', 'Unknown Artist', { language: 'english' });
  assert.ok(model.score(bySkippedArtist).combined < model.score(neutral).combined,
    `skipped-artist ${model.score(bySkippedArtist).combined} vs neutral ${model.score(neutral).combined}`);
});

test('session co-listening raises item-item similarity', () => {
  const a = tr('Alpha', 'Artist A', { language: 'english' });
  const b = tr('Beta', 'Artist B', { language: 'french' }); // same session as a
  const c = tr('Gamma', 'Artist C', { language: 'spanish' }); // a month later
  const model = buildImplicitModel(implicitInteractions([
    { track: a, weight: 4, at: NOW }, { track: b, weight: 4, at: NOW + HOUR },
    { track: c, weight: 4, at: NOW + 30 * 24 * HOUR },
  ]));
  assert.ok(model.similarity(a, b) > model.similarity(a, c),
    `co-session ${model.similarity(a, b)} vs far ${model.similarity(a, c)}`);
});

test('deterministic training and cold start safety', () => {
  const one = hybrid(favSignals).model;
  const two = hybrid(favSignals).model;
  assert.equal(one.score(graphNeighbour).combined, two.score(graphNeighbour).combined);
  assert.equal(one.matrixFactor(unrelatedPopular), two.matrixFactor(unrelatedPopular));

  const empty = buildImplicitModel([]);
  assert.equal(empty.confidence, 0);
  assert.equal(empty.score(graphNeighbour).combined, 0);
  const vector = buildTasteVector([]);
  assert.equal(rankByTaste([graphNeighbour, unrelatedJazz], vector, 2, { hour: 14, model: empty }).length, 2);
});

test('confidence grows with support; MMR keeps diversity under CF', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({
    track: tr(`Seed ${i}`, `Cheb Artist ${i % 5}`, { language: 'arabic' }),
    weight: 4, at: NOW - i * HOUR,
  }));
  assert.ok(hybrid(many, []).model.confidence > hybrid(favSignals).model.confidence);

  const { vector, model } = hybrid(favSignals);
  const pool = [
    ...Array.from({ length: 8 }, (_, i) => tr(`Khaled Cut ${i}`, 'Cheb Khaled', { language: 'arabic' })),
    tr('Rai Nights', 'Cheb Hasni', { language: 'arabic' }),
    tr('Mami Cut', 'Cheb Mami', { language: 'arabic' }),
    graphNeighbour,
  ];
  const out = rankByTaste(pool, vector, 6, { hour: 14, model });
  assert.equal(out[0].track.artist, 'Cheb Khaled', 'most relevant first');
  const sameArtist = out.filter((x) => x.track.artist === 'Cheb Khaled').length;
  assert.ok(sameArtist < 6, `MMR diversity under CF: ${sameArtist}/6 same artist`);
});
