import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignStock, clearStock, pickBig, poolKeys, poolSize, poolOf, addFallbacks, tilePhoto, MIN_FEED_W } from '../scripts/lib/stock.mjs';

const lib = {
  pools: {
    aviation: [1, 2, 3].map((id) => ({ id, src: `stock/aviation/${id}-1080.webp`, sm: `stock/aviation/${id}-480.webp`, w: 1080, by: `P${id}`, url: `https://pixabay.com/photos/${id}/` })),
    'sports/hockey': [{ id: 9, src: 'stock/sports_hockey/9-1080.webp', sm: 'stock/sports_hockey/9-480.webp', w: 1080, by: 'P9', url: 'https://pixabay.com/photos/9/' }],
  },
};
const story = (o) => ({ id: Math.random().toString(36).slice(2), cat: 'aviation', sub: null, ...o });

test('Stories without a feed photo get a stock photo, marked and credited', () => {
  const items = [story({})];
  assert.equal(assignStock(items, lib), 1);
  assert.deepEqual(
    { img: items[0].img, sm: items[0].sm, w: items[0].w, st: items[0].st, cr: items[0].cr, cu: items[0].cu },
    { img: 'stock/aviation/1-1080.webp', sm: 'stock/aviation/1-480.webp', w: 1080, st: 1, cr: 'P1', cu: 'https://pixabay.com/photos/1/' },
  );
});

test('Good feed photos are kept; small ones are swapped for stock', () => {
  const keep = story({ img: 'https://pub.example/a.jpg', w: 800 });
  const unknown = story({ img: 'https://pub.example/b.jpg', w: 0 });
  const small = story({ img: 'https://pub.example/c.jpg', w: MIN_FEED_W - 1 });
  assignStock([keep, unknown, small], lib);
  assert.equal(keep.img, 'https://pub.example/a.jpg');
  assert.equal(unknown.img, 'https://pub.example/b.jpg');
  assert.equal(small.st, 1);
});

test('No photo repeats within a section; when the set runs out, stories keep what they had', () => {
  const smallFeed = story({ img: 'https://pub.example/s.jpg', w: 200 });
  const items = [story({}), story({}), story({}), smallFeed, story({})];
  assert.equal(assignStock(items, lib), 3);
  const used = items.filter((i) => i.st).map((i) => i.img);
  assert.equal(new Set(used).size, used.length);
  assert.equal(smallFeed.img, 'https://pub.example/s.jpg'); // set used up: keeps its small feed photo
  assert.equal(items[4].img, undefined); // nothing left: shown as a text card
});

test('Sub-sections use their own set, and the starting photo moves with the day', () => {
  const hockey = story({ cat: 'sports', sub: 'hockey' });
  assert.equal(poolOf(hockey), 'sports/hockey');
  assignStock([hockey], lib);
  assert.equal(hockey.img, 'stock/sports_hockey/9-1080.webp');
  const a = story({});
  assignStock([a], lib, 1);
  assert.equal(a.img, 'stock/aviation/2-1080.webp');
  const none = story({ cat: 'poetry' });
  assignStock([none], lib);
  assert.equal(none.img, undefined);
  assert.equal(assignStock([story({})], null), 0);
});

test('Carried-over stories lose last edition\'s stock photo; feed photos stay', () => {
  const s = story({ img: 'stock/aviation/1-1080.webp', sm: 'x', w: 1080, st: 1, cr: 'P1', cu: 'u' });
  clearStock(s);
  assert.deepEqual([s.img, s.st, s.cr], [undefined, undefined, undefined]);
  const f = story({ img: 'https://pub.example/a.jpg', w: 800 });
  clearStock(f);
  assert.equal(f.img, 'https://pub.example/a.jpg');
});

test('Big slots prefer a wide real photo, then unknown size, then stock', () => {
  const stock = story({ img: 's', w: 1080, st: 1 });
  const narrow = story({ img: 'n', w: 460 });
  const unknown = story({ img: 'u', w: 0 });
  const wide = story({ img: 'w', w: 900 });
  assert.equal(pickBig([stock, narrow, unknown, wide]), wide);
  assert.equal(pickBig([stock, narrow, unknown]), unknown);
  assert.equal(pickBig([narrow, stock]), stock);
  assert.equal(pickBig([]), null);
});

test('One set per section or sub-section, sized by feed count', () => {
  const keys = poolKeys({ categories: [{ slug: 'aviation', feeds: [1, 2, 3, 4] }, { slug: 'sports', feeds: [], subs: [{ slug: 'hockey', feeds: [1, 2] }] }] });
  assert.deepEqual(keys, [{ key: 'aviation', feeds: 4 }, { key: 'sports/hockey', feeds: 2 }]);
  assert.deepEqual([poolSize(1), poolSize(3), poolSize(4), poolSize(9)], [30, 30, 40, 40]);
});

test('Real photos get a stock fallback from their own section; stock and photo-less stories do not', () => {
  const real = story({ img: 'https://pub.example/a.jpg', w: 800 });
  const stock = story({ img: 'stock/aviation/1-1080.webp', st: 1 });
  const none = story({});
  const other = story({ cat: 'poetry', img: 'https://pub.example/p.jpg', w: 800 });
  addFallbacks([real, stock, none, other], lib);
  // photo 1 is on a story and photo 3 is today's tile photo, so the spare is photo 2
  assert.equal(real.fb, 'stock/aviation/2-1080.webp');
  assert.equal(stock.fb, undefined);
  assert.equal(none.fb, undefined);
  assert.equal(other.fb, undefined);
  clearStock(real);
  assert.equal(real.fb, undefined);
});

test('A section tile uses the last photo in today\'s order', () => {
  assert.equal(tilePhoto(lib, 'aviation', 0).id, 3);
  assert.equal(tilePhoto(lib, 'aviation', 1).id, 1);
  assert.equal(tilePhoto(lib, 'poetry'), null);
});

test('Stories from feeds marked bigPhotos: false never take a big slot with their own photo', () => {
  const shot = story({ img: 'screenshot', w: 1200, nb: 1 });
  const wide = story({ img: 'w', w: 900 });
  const stock = story({ img: 's', w: 1080, st: 1 });
  assert.equal(pickBig([shot, wide]), wide);
  assert.equal(pickBig([shot, stock]), stock);
  assert.equal(pickBig([shot]), shot); // nothing else to show
});

test('Fallbacks never reuse a photo a story is showing, and differ from each other while spares last', () => {
  const big = { pools: { aviation: [1, 2, 3, 4, 5, 6].map((id) => ({ id, src: `p${id}`, sm: `s${id}`, w: 1080 })) } };
  const items = [story({}), story({ img: 'a', w: 800 }), story({ img: 'b', w: 800 }), story({ img: 'c', w: 800 })];
  assignStock(items, big);
  addFallbacks(items, big);
  const tile = tilePhoto(big, 'aviation').src;
  const fbs = items.slice(1).map((i) => i.fb);
  assert.equal(new Set(fbs).size, 3);
  for (const f of fbs) { assert.notEqual(f, items[0].img); assert.notEqual(f, tile); }
});
