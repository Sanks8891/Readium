import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseFeed, findShareImage, upgradeImage, summarize, parseDuration } from '../scripts/lib/parse.mjs';

const fx = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

test('Guardian: picks the widest media:content and asks for a 1000px copy', () => {
  const f = parseFeed(fx('guardian.xml'), 'https://www.theguardian.com/fashion/rss');
  const s = f.items[0];
  assert.equal(s.title, 'Couture debut reimagines a fashion house in colour');
  assert.equal(s.image, 'https://media.guim.co.uk/0f5a1b2c3d4e/0_0_5000_3000/1000.jpg');
  assert.match(s.imageFallback, /width=460/);
  assert.equal(s.summary, 'The designer’s first show was a riot of colour.');
  assert.equal(s.date, '2026-07-08T17:50:37.000Z');
});

test('BBC: upgrades 240px thumbnails and keeps undated stories', () => {
  const f = parseFeed(fx('bbc.xml'), 'https://feeds.bbci.co.uk/news/world/rss.xml');
  assert.equal(f.title, 'BBC News');
  assert.equal(f.items[0].image, 'https://ichef.bbci.co.uk/ace/standard/976/cpsprodpb/abcd/live/photo.jpg');
  assert.equal(f.items[1].date, null);
  assert.equal(f.items[1].image, null);
});

test('WordPress: skips tracking pixels, prefers srcset, strips boilerplate', () => {
  const s = parseFeed(fx('wordpress.xml'), 'https://beeculture.com/feed/').items[0];
  assert.equal(s.image, 'https://beeculture.com/wp-content/uploads/2026/12/hive-1024x683.jpg');
  assert.ok(!s.summary.includes('appeared first'));
  assert.ok(s.summary.startsWith('Winter is cold, dark and a time of renewal for beekeepers – a time to plan.'));
});

test('Atom: reads alternate links, published dates and inline images', () => {
  const s = parseFeed(fx('atom.xml'), 'https://www.polygon.com/rss/index.xml').items[0];
  assert.equal(s.link, 'https://www.polygon.com/coyote-vs-acme-streaming/');
  assert.equal(s.date, '2026-12-09T15:58:16.000Z');
  assert.match(s.image, /^https:\/\/platform\.polygon\.com\/.*coyote\.jpg\?quality=90&strip=all/);
  assert.equal(s.summary, 'The long-shelved film finally has a place to stream.');
});

test('Podcast: audio, duration and show artwork', () => {
  const f = parseFeed(fx('podcast.xml'), 'https://feeds.npr.org/510289/podcast.xml');
  assert.equal(f.art, 'https://media.npr.org/assets/img/pm-art.jpg');
  assert.equal(f.items[0].audio, 'https://chrt.fm/track/abc/play.podtrac.com/npr-510289/episode.mp3');
  assert.equal(f.items[0].duration, 32 * 60 + 10);
  assert.equal(f.items[1].duration, 95);
});

test('Conde Nast: requests a 1280px rendition', () => {
  const s = parseFeed(fx('conde.xml'), 'https://www.vogue.com/feed/rss').items[0];
  assert.equal(s.image, 'https://assets.vogue.com/photos/abc123/master/w_1280,c_limit/street.jpg');
});

test('RDF 1.0 feeds work', () => {
  const s = parseFeed(fx('rdf.xml'), 'https://example.org/rss').items[0];
  assert.equal(s.title, 'An RDF story');
  assert.equal(s.date, '2026-12-08T14:00:00.000Z');
});

test('og:image is found whatever the attribute order', () => {
  assert.equal(findShareImage(fx('article.html'), 'https://example.org/a'), 'https://cdn.example.org/share-photo.jpg?w=1200&h=630');
});

test('Rejects things that are not feeds', () => {
  assert.throws(() => parseFeed('<html><body>Nope</body></html>', 'https://x.org'), /Not an RSS or Atom feed/);
});

test('Helpers', () => {
  assert.equal(upgradeImage('https://x.org/a.jpg').src, 'https://x.org/a.jpg');
  assert.equal(upgradeImage('https://x.org/a.jpg?w=300').src, 'https://x.org/a.jpg?w=1200');
  assert.equal(parseDuration('1:02:03'), 3723);
  const long = summarize('word '.repeat(100), 50);
  assert.ok(long.length <= 51 && long.endsWith('…'));
});
