// Builds the Readium site: reads every feed in feeds.json, cleans the stories,
// keeps the photo and writer's name each publisher put in its feed, and writes
// _site/ ready for GitHub Pages. It never visits article pages.
//
//   node scripts/build.mjs                 live run (used by GitHub Actions)
//   node scripts/build.mjs --fixtures dir  offline run from saved .xml files
import { readFile, writeFile, mkdir, cp, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFeed } from './lib/parse.mjs';
import { assignStock, clearStock, pickBig, addFallbacks, tilePhoto } from './lib/stock.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '_site');
const args = process.argv.slice(2);
const FIXTURES = args.includes('--fixtures') ? args[args.indexOf('--fixtures') + 1] : null;
const PREV_BASE = (process.env.PREV_BASE || process.env.PREV_URL || '').replace(/\/data\/latest\.json$/, '').replace(/\/$/, '');
const SITE_URL = process.env.SITE_URL || '';
const UA = `Mozilla/5.0 (compatible; ReadiumBot/1.0${SITE_URL ? `; +${SITE_URL}` : ''}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36`;

const config = JSON.parse(await readFile(join(ROOT, 'feeds.json'), 'utf8'));
const PER_FEED = config.site.itemsPerFeed || 10;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 10);
const feedId = (url) => hash(url);

async function pool(list, size, fn) {
  const results = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      results[i] = await fn(list[i], i);
    }
  }));
  return results;
}

function decodeBody(buf, contentType) {
  const head = Buffer.from(buf.slice(0, 300)).toString('latin1');
  const declared = (head.match(/encoding=["']([\w-]+)["']/i) || [])[1]
    || ((contentType || '').match(/charset=([\w-]+)/i) || [])[1] || 'utf-8';
  try { return new TextDecoder(declared.toLowerCase()).decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}

async function get(url, { timeout = 20000, accept, maxBytes = 4e7 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeout * (attempt + 1)); // second try waits longer
    try {
      const res = await fetch(url, {
        signal: ctl.signal,
        redirect: 'follow',
        headers: {
          'user-agent': UA,
          accept: accept || 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5',
          'accept-language': 'en-CA,en;q=0.9',
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length > maxBytes) throw new Error('Response too large');
      return decodeBody(buf, res.headers.get('content-type'));
    } catch (e) {
      lastErr = e.name === 'AbortError' ? new Error('Timed out') : e;
      if (/HTTP 4\d\d/.test(lastErr.message)) break; // no point retrying a 404 or 403
      await sleep(1500);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

async function loadFeed(url) {
  if (!FIXTURES) return get(url);
  const file = join(FIXTURES, `${feedId(url)}.xml`);
  return readFile(file, 'utf8');
}

// The site that is live right now. Used to carry stories from feeds that fail
// this run. Reads the split format, or the older single-file format from
// before sections were split.
async function loadPrevious() {
  if (!PREV_BASE || FIXTURES) return null;
  const json = async (path) => JSON.parse(await get(`${PREV_BASE}/${path}`, { accept: 'application/json', timeout: 15000 }));
  try {
    const index = await json('data/index.json');
    const parts = await pool(index.categories, 8, async (c) => {
      try { return (await json(`data/s/${c.slug}.json`)).items || []; } catch { return []; }
    });
    let podcasts = [];
    try { podcasts = (await json('data/podcasts.json')).podcasts || []; } catch { /* none yet */ }
    console.log(`Loaded previous edition from ${index.generatedAt}`);
    return { items: parts.flat(), podcasts, feedPhotosOnly: index.photos === 'feed' };
  } catch {
    try {
      const data = await json('data/latest.json');
      console.log(`Loaded previous single-file edition from ${data.generatedAt}`);
      return data;
    } catch (e) {
      console.log(`No previous edition (${e.message}), starting fresh`);
      return null;
    }
  }
}

const started = Date.now();
const previous = await loadPrevious();
// Editions built before the feed-photos-only rule could hold photos taken from
// article pages or enlarged copies. Never carry those forward.
for (const i of previous?.items || []) {
  delete i.img0;
  clearStock(i); // stock photos are handed out afresh every edition
  if (!previous.feedPhotosOnly) { delete i.img; delete i.w; }
}
const prevByFeed = new Map();
for (const i of previous?.items || []) {
  if (!prevByFeed.has(i.f)) prevByFeed.set(i.f, []);
  prevByFeed.get(i.f).push(i);
}

// ---------- 1. read every article feed ----------
const jobs = config.categories.flatMap((c) => [
  ...(c.feeds || []).map((f) => ({ ...f, cat: c.slug, sub: null })),
  ...(c.subs || []).flatMap((sb) => sb.feeds.map((f) => ({ ...f, cat: c.slug, sub: sb.slug }))),
]).map((j) => ({ ...j, id: feedId(j.url) }));
const health = [];
const seen = new Set();
let items = [];

await pool(jobs, 10, async (job, order) => {
  const t0 = Date.now();
  try {
    const feed = parseFeed(await loadFeed(job.url), job.url);
    const fresh = feed.items
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
      .slice(0, PER_FEED);
    if (!fresh.length) throw new Error('Feed had no stories');
    for (const s of fresh) {
      items.push({
        o: order, id: hash(s.link), f: job.id, cat: job.cat, sub: job.sub, src: job.name,
        t: s.title, u: s.link, d: s.date, s: s.summary, by: s.author, nb: job.bigPhotos === false ? 1 : 0,
        img: s.image, w: s.imageWidth,
      });
    }
    health.push({ id: job.id, name: job.name, cat: job.cat, sub: job.sub, url: job.url, ok: true, n: fresh.length, ms: Date.now() - t0 });
  } catch (e) {
    const fortnight = Date.now() - 14 * 864e5;
    const carried = (prevByFeed.get(job.id) || [])
      .filter((i) => !i.d || Date.parse(i.d) > fortnight)
      .map((i) => ({ ...i, o: order, cat: job.cat, sub: job.sub, nb: job.bigPhotos === false ? 1 : 0, stale: true }));
    items.push(...carried);
    health.push({ id: job.id, name: job.name, cat: job.cat, sub: job.sub, url: job.url, ok: false, n: carried.length, error: String(e.message || e).slice(0, 120), ms: Date.now() - t0 });
  }
});

// Same story in two feeds: keep it in the first section listed in feeds.json.
items.sort((a, b) => a.o - b.o);
items = items.filter((i) => (seen.has(i.u) ? false : seen.add(i.u)));

// Stories whose feed had no photo get a typeset cover in the browser. Nothing
// is fetched from article pages.

// ---------- 2. podcasts ----------
const podcasts = [];
await pool(config.podcasts, 6, async (p) => {
  const id = feedId(p.url);
  const t0 = Date.now();
  try {
    const feed = parseFeed(await loadFeed(p.url), p.url);
    const eps = feed.items.filter((e) => e.audio)
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
      .slice(0, 8)
      .map((e) => ({ t: e.title, u: e.link, d: e.date, s: e.summary, a: e.audio, dur: e.duration || 0 }));
    if (!eps.length) throw new Error('No playable episodes');
    podcasts.push({ id, name: p.name, cat: p.cat, site: feed.link, art: feed.art, about: '', eps });
    health.push({ id, name: p.name, cat: 'podcasts', url: p.url, ok: true, n: eps.length, ms: Date.now() - t0 });
  } catch (e) {
    const old = previous?.podcasts?.find((x) => x.id === id);
    if (old) podcasts.push({ ...old, stale: true });
    health.push({ id, name: p.name, cat: 'podcasts', url: p.url, ok: false, n: old?.eps?.length || 0, error: String(e.message || e).slice(0, 120), ms: Date.now() - t0 });
  }
});
podcasts.sort((a, b) => (b.eps[0]?.d || '').localeCompare(a.eps[0]?.d || ''));

// ---------- 3. stock photos for stories without a usable feed photo ----------
// The library lives in web/stock/ and is filled from Pixabay by scripts/stock.mjs.
items.sort((a, b) => (b.d || '').localeCompare(a.d || ''));
let library = null;
try { library = JSON.parse(await readFile(join(ROOT, 'web', 'stock', 'library.json'), 'utf8')); } catch { /* no library yet */ }
const TODAY = Math.floor(Date.now() / 864e5);
const stocked = assignStock(items, library, TODAY);
addFallbacks(items, library, TODAY);

// ---------- 4. write the edition ----------
const order = new Map(config.categories.map((c, i) => [c.slug, i]));
health.sort((a, b) => (order.get(a.cat) ?? 99) - (order.get(b.cat) ?? 99) || (a.sub || '').localeCompare(b.sub || '') || a.name.localeCompare(b.name));

const clean = (o) => Object.fromEntries(Object.entries(o).filter(([k, v]) => k !== 'o' && v !== null && v !== undefined && v !== '' && v !== 0));
const out = items.map(clean);
const byCat = new Map(config.categories.map((c) => [c.slug, []]));
for (const i of out) byCat.get(i.cat)?.push(i);

const DAY = Date.now() - 864e5;
const fresh = (list) => list.filter((i) => i.d && Date.parse(i.d) > DAY).length;
// Big spots (the home cover) go to a wide real photo first.
const coverOf = (list) => pickBig(list);
const brief = (i) => i && clean({ id: i.id, cat: i.cat, sub: i.sub, src: i.src, by: i.by, t: i.t, u: i.u, d: i.d, s: i.s, img: i.img, sm: i.sm, w: i.w, st: i.st, cr: i.cr, cu: i.cu, fb: i.fb, nb: i.nb, stale: i.stale });
// A tile in the rack shows its section's own stock photo, so the rack always
// looks consistent; the line under it is still the section's newest story.
const tileOf = (list, key) => {
  const p = tilePhoto(library, key, TODAY);
  if (!p || !list[0]) return brief(coverOf(list));
  return brief({ ...list[0], img: p.src, sm: p.sm, w: p.w, st: 1, cr: p.by, cu: p.url, fb: null });
};

// The home page is put together here, so a visitor downloads one small file first.
const COVER_CATS = new Set(['world', 'canada', 'cities', 'business', 'politics', 'tech', 'science', 'space', 'fashion', 'sports', 'film', 'music', 'travel', 'nature', 'arts', 'food']);
const withPhoto = out.filter((i) => i.img);
const recent = withPhoto.filter((i) => COVER_CATS.has(i.cat) && i.d && Date.parse(i.d) > DAY);
const hero = recent.find((i) => !i.st && i.w >= 900) || (recent.length ? pickBig(recent) : null) || withPhoto[0] || out[0];
const used = new Set([hero?.id]);
const usedCats = new Set([hero?.cat]);
const lines = [];
for (const i of out) {
  if (lines.length === 3) break;
  if (COVER_CATS.has(i.cat) && !usedCats.has(i.cat)) { lines.push(i); usedCats.add(i.cat); used.add(i.id); }
}
const latest = [];
const perCat = new Set();
for (const i of withPhoto) {
  if (latest.length === 9) break;
  if (used.has(i.id) || perCat.has(i.cat)) continue;
  perCat.add(i.cat); latest.push(i); used.add(i.id);
}

const generatedAt = new Date().toISOString();
const stats = {
  feeds: health.length,
  working: health.filter((h) => h.ok).length,
  stories: out.length,
  withPhotos: out.filter((i) => i.img).length,
  withStock: stocked,
  sections: config.categories.length,
  subsections: config.categories.reduce((n, c) => n + (c.subs?.length || 0), 0),
  buildSeconds: Math.round((Date.now() - started) / 1000),
};
const index = {
  site: config.site,
  generatedAt,
  photos: 'feed', // every news photo came from the publisher's own feed; the rest are marked stock (st)
  stats,
  categories: config.categories.map((c) => {
    const list = byCat.get(c.slug);
    return {
      slug: c.slug, name: c.name, color: c.color, blurb: c.blurb,
      count: list.length, fresh: fresh(list),
      cover: tileOf(list, c.subs?.length ? `${c.slug}/${list[0]?.sub || c.subs[0].slug}` : c.slug),
      sources: (c.feeds?.length || 0) + (c.subs || []).reduce((n, sb) => n + sb.feeds.length, 0),
      subs: (c.subs || []).map((sb) => {
        const sl = list.filter((i) => i.sub === sb.slug);
        return { slug: sb.slug, name: sb.name, count: sl.length, fresh: fresh(sl), cover: tileOf(sl, `${c.slug}/${sb.slug}`) };
      }),
    };
  }),
  home: { hero: brief(hero), lines: lines.map(brief), latest: latest.map(brief) },
  podcasts: podcasts.map((p) => ({ id: p.id, name: p.name, cat: p.cat, art: p.art, stale: p.stale, eps: p.eps.slice(0, 1) })),
};

await mkdir(join(OUT, 'data', 's'), { recursive: true });
await cp(join(ROOT, 'web'), OUT, { recursive: true });
for (const f of await readdir(OUT)) {
  if (!f.endsWith('.html')) continue;
  const p = join(OUT, f);
  const html = (await readFile(p, 'utf8'))
    .replaceAll('{{SITE_NAME}}', config.site.name)
    .replaceAll('{{TAGLINE}}', config.site.tagline);
  await writeFile(p, html);
}
const write = (path, data) => writeFile(join(OUT, 'data', path), JSON.stringify(data));
await write('index.json', index);
for (const [slug, list] of byCat) await write(`s/${slug}.json`, { slug, items: list });
await write('podcasts.json', { generatedAt, podcasts });
await write('health.json', { generatedAt, stats, health });
await write('search.json', out.map((i) => clean({ t: i.t, u: i.u, src: i.src, cat: i.cat, sub: i.sub, d: i.d })));
await writeFile(join(OUT, '.nojekyll'), '');
const edition = { stats };

const bad = health.filter((h) => !h.ok);
console.log(`Feeds working: ${edition.stats.working}/${edition.stats.feeds}`);
console.log(`Stories: ${out.length} (${edition.stats.withPhotos - stocked} with a feed photo, ${stocked} with a stock photo, ${out.length - edition.stats.withPhotos} with none, ${out.filter((i) => i.by).length} with a writer's name)`);
console.log(`Podcasts: ${podcasts.length}`);
if (bad.length) {
  console.log('\nFeeds that failed this run (older stories kept where possible):');
  for (const h of bad) console.log(`  - ${h.name} [${h.cat}] ${h.url}: ${h.error}`);
}
console.log(`\nDone in ${edition.stats.buildSeconds}s -> _site/`);
if (edition.stats.working < edition.stats.feeds * 0.3 && !FIXTURES) {
  console.error('Fewer than 30% of feeds worked. Not publishing this edition.');
  process.exit(1);
}
