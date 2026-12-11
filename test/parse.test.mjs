import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseFeed, pickImage, authorOf, summarize, parseDuration } from '../scripts/lib/parse.mjs';
import * as parse from '../scripts/lib/parse.mjs';

const fx = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const rss = (item) => `<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>T</title><link>https://x.org</link><item><title>A</title><link>https://x.org/a</link>${item}</item></channel></rss>`;

test('Guardian: picks the widest image in the feed and leaves its address untouched', () => {
  const f = parseFeed(fx('guardian.xml'), 'https://www.theguardian.com/fashion/rss');
  const s = f.items[0];
  assert.equal(s.title, 'Couture debut reimagines a fashion house in colour');
  assert.equal(s.image, 'https://i.guim.co.uk/img/media/0f5a1b2c3d4e/0_0_5000_3000/master/5000.jpg?width=460&quality=85&auto=format&fit=max&s=def');
  assert.equal(s.imageWidth, 460);
  assert.equal(s.author, 'Fashion Desk');
  assert.equal(s.summary, 'The designer’s first show was a riot of colour.');
  assert.equal(s.date, '2026-07-08T17:50:37.000Z');
});

test('BBC: keeps the feed thumbnail as given and keeps undated stories', () => {
  const f = parseFeed(fx('bbc.xml'), 'https://feeds.bbci.co.uk/news/world/rss.xml');
  assert.equal(f.title, 'BBC News');
  assert.equal(f.items[0].image, 'https://ichef.bbci.co.uk/ace/standard/240/cpsprodpb/abcd/live/photo.jpg');
  assert.equal(f.items[0].imageWidth, 240);
  assert.equal(f.items[0].author, null);
  assert.equal(f.items[1].date, null);
  assert.equal(f.items[1].image, null);
});

test('WordPress: skips tracking pixels, uses the largest size the feed lists, reads dc:creator', () => {
  const s = parseFeed(fx('wordpress.xml'), 'https://beeculture.com/feed/').items[0];
  assert.equal(s.image, 'https://beeculture.com/wp-content/uploads/2026/12/hive-1024x683.jpg');
  assert.equal(s.imageWidth, 1024);
  assert.equal(s.author, 'Sam Rivers');
  assert.ok(!s.summary.includes('appeared first'));
  assert.ok(s.summary.startsWith('Winter is cold, dark and a time of renewal for beekeepers – a time to plan.'));
});

test('Atom: reads alternate links, published dates, inline images and author names', () => {
  const s = parseFeed(fx('atom.xml'), 'https://www.polygon.com/rss/index.xml').items[0];
  assert.equal(s.link, 'https://www.polygon.com/coyote-vs-acme-streaming/');
  assert.equal(s.date, '2026-12-09T15:58:16.000Z');
  assert.match(s.image, /^https:\/\/platform\.polygon\.com\/.*coyote\.jpg\?quality=90&strip=all/);
  assert.equal(s.author, 'Alex Kim');
  assert.equal(s.summary, 'The long-shelved film finally has a place to stream.');
});

test('Podcast: audio, duration and show artwork', () => {
  const f = parseFeed(fx('podcast.xml'), 'https://feeds.npr.org/510289/podcast.xml');
  assert.equal(f.art, 'https://media.npr.org/assets/img/pm-art.jpg');
  assert.equal(f.items[0].audio, 'https://chrt.fm/track/abc/play.podtrac.com/npr-510289/episode.mp3');
  assert.equal(f.items[0].duration, 32 * 60 + 10);
  assert.equal(f.items[1].duration, 95);
});

test('Conde Nast: keeps the size the feed offers', () => {
  const s = parseFeed(fx('conde.xml'), 'https://www.vogue.com/feed/rss').items[0];
  assert.equal(s.image, 'https://assets.vogue.com/photos/abc123/master/w_320,c_limit/street.jpg');
  assert.equal(s.imageWidth, 320);
});

test('Photo rule: no size rewriting and no article-page scraping exist any more', () => {
  assert.equal(parse.upgradeImage, undefined);
  assert.equal(parse.findShareImage, undefined);
  for (const url of [
    'https://x.org/photo-300x200.jpg',
    'https://x.org/a.jpg?w=300&h=200',
    'https://x.org/a.jpg?resize=300:*',
    'https://ichef.bbci.co.uk/news/240/cpsprodpb/x.jpg',
  ]) {
    const item = { 'media:thumbnail': [{ '@url': url, '@width': '300' }] };
    assert.equal(pickImage(item, 'https://x.org/').src, url);
  }
});

test('Bylines: RSS author emails, "By" prefixes, several creators, nothing usable', () => {
  assert.equal(parseFeed(rss('<author>news@x.org (Priya Shah)</author>'), 'https://x.org').items[0].author, 'Priya Shah');
  assert.equal(parseFeed(rss('<author>news@x.org</author>'), 'https://x.org').items[0].author, null);
  assert.equal(parseFeed(rss('<dc:creator>By Lee Wong</dc:creator>'), 'https://x.org').items[0].author, 'Lee Wong');
  assert.equal(parseFeed(rss('<dc:creator>Ana Ruiz</dc:creator><dc:creator>Ben Ode</dc:creator>'), 'https://x.org').items[0].author, 'Ana Ruiz, Ben Ode');
  assert.equal(parseFeed(rss('<itunes:author>The Show Team</itunes:author>'), 'https://x.org').items[0].author, 'The Show Team');
  assert.equal(authorOf({ author: { name: 'Mo Diaz', email: 'mo@x.org' } }), 'Mo Diaz');
  assert.equal(authorOf({}), null);
});

test('RDF 1.0 feeds work', () => {
  const s = parseFeed(fx('rdf.xml'), 'https://example.org/rss').items[0];
  assert.equal(s.title, 'An RDF story');
  assert.equal(s.date, '2026-12-08T14:00:00.000Z');
});

test('Rejects things that are not feeds', () => {
  assert.throws(() => parseFeed('<html><body>Nope</body></html>', 'https://x.org'), /Not an RSS or Atom feed/);
});

test('Helpers', () => {
  assert.equal(parseDuration('1:02:03'), 3723);
  const long = summarize('word '.repeat(100), 50);
  assert.ok(long.length <= 51 && long.endsWith('…'));
});

test('Several sizes on offer: the smallest that is at least 800px wide, else the largest', () => {
  const sizes = (ws) => ({ 'media:content': ws.map((w) => ({ '@url': `https://x.org/${w}.jpg`, '@width': String(w), '@medium': 'image' })) });
  assert.equal(pickImage(sizes([600, 1200, 2400]), 'https://x.org/').src, 'https://x.org/1200.jpg');
  assert.equal(pickImage(sizes([140, 460]), 'https://x.org/').src, 'https://x.org/460.jpg');
  const html = { description: '<img src="https://x.org/s.jpg" srcset="https://x.org/a.jpg 480w, https://x.org/b.jpg 960w, https://x.org/c.jpg 2048w">' };
  assert.equal(pickImage(html, 'https://x.org/').src, 'https://x.org/b.jpg');
});
