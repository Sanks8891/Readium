// Stock photos from Readium's own library (web/stock/library.json, filled from
// Pixabay by scripts/stock.mjs). Pure functions, so they can be tested offline.

// Feed photos narrower than this look soft in Readium's layout, so the story
// gets a stock photo instead (if its section has one to spare).
export const MIN_FEED_W = 400;

// One pool of photos per section, or per sub-section where a section has them.
export function poolKeys(config) {
  return config.categories.flatMap((c) => (c.subs?.length
    ? c.subs.map((s) => ({ key: `${c.slug}/${s.slug}`, feeds: s.feeds.length }))
    : [{ key: c.slug, feeds: (c.feeds || []).length }]));
}
// 30 to 40 photos per set, so even a long page never shows the same photo twice.
export const poolSize = (feeds) => (feeds >= 4 ? 40 : 30);
export const poolDir = (key) => key.replace(/\//g, '_');
export const poolOf = (item) => (item.sub ? `${item.cat}/${item.sub}` : item.cat);

// Gives stories without a usable feed photo a stock photo from their section's
// pool. Stories must arrive newest first. Each pool is handed out in order, so
// a photo never appears twice on a section page. When a pool runs out, the
// remaining stories keep what they had (a small feed photo, or none, which the
// page draws as a text card). `day` shifts the starting photo each day.
export function assignStock(items, library, day = 0) {
  const taken = new Map();
  let count = 0;
  for (const i of items) {
    const small = i.img && i.w > 0 && i.w < MIN_FEED_W;
    if (i.img && !small) continue;
    const key = poolOf(i);
    const pool = library?.pools?.[key] || [];
    const n = taken.get(key) || 0;
    if (n >= pool.length) continue;
    const p = pool[(n + day) % pool.length];
    taken.set(key, n + 1);
    Object.assign(i, { img: p.src, sm: p.sm, w: p.w, st: 1, cr: p.by, cu: p.url });
    count++;
  }
  return count;
}

// Removes stock photo fields, so a story carried over from the last edition
// is assigned afresh.
export function clearStock(i) {
  delete i.fb;
  if (!i.st) return;
  for (const k of ['img', 'sm', 'w', 'st', 'cr', 'cu']) delete i[k];
}

// Gives each story with a real photo a stock photo to fall back on (fb), in
// case the publisher's server refuses or loses the real one. Fallbacks come
// from the photos no story in that set is using this edition (and never the
// section's tile photo), handed out in order, so a swapped-in photo doesn't
// repeat one already on the page.
export function addFallbacks(items, library, day = 0) {
  const spare = new Map();
  const spareFor = (key) => {
    if (spare.has(key)) return spare.get(key);
    const pool = library?.pools?.[key] || [];
    const inUse = new Set(items.filter((i) => i.st && poolOf(i) === key).map((i) => i.img));
    const tile = tilePhoto(library, key, day)?.src;
    const list = pool.map((_, n) => pool[(n + day) % pool.length]).filter((p) => !inUse.has(p.src) && p.src !== tile);
    const entry = { list, next: 0 };
    spare.set(key, entry);
    return entry;
  };
  for (const i of items) {
    if (!i.img || i.st) continue;
    const s = spareFor(poolOf(i));
    if (!s.list.length) continue;
    i.fb = s.list[s.next % s.list.length].src;
    s.next++;
  }
}

// The photo for a section's tile in the rack: the section's own stock photo.
// It takes the last photo in today's order, the one least likely to be on a
// story card already.
export function tilePhoto(library, key, day = 0) {
  const pool = library?.pools?.[key];
  return pool?.length ? pool[(day + pool.length - 1) % pool.length] : null;
}

// The story to put in a big slot: a real photo that is wide enough, then a real
// photo of unknown size, then a stock photo, then anything. Feeds marked
// "bigPhotos": false in feeds.json (blogs that mostly post screenshots and
// charts) never take a big slot with their own photo.
export function pickBig(list, minW = 600) {
  return list.find((i) => i.img && !i.st && !i.nb && i.w >= minW)
    || list.find((i) => i.img && !i.st && !i.nb && !i.w)
    || list.find((i) => i.img && i.st)
    || list.find((i) => i.img)
    || list[0] || null;
}
