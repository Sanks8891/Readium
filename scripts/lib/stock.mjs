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
export const poolSize = (feeds) => Math.max(5, Math.min(10, 2 * feeds + 1));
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
  if (!i.st) return;
  for (const k of ['img', 'sm', 'w', 'st', 'cr', 'cu']) delete i[k];
}

// The story to put in a big slot: a real photo that is wide enough, then a real
// photo of unknown size, then a stock photo, then anything.
export function pickBig(list, minW = 600) {
  return list.find((i) => i.img && !i.st && i.w >= minW)
    || list.find((i) => i.img && !i.st && !i.w)
    || list.find((i) => i.img && i.st)
    || list.find((i) => i.img)
    || list[0] || null;
}
