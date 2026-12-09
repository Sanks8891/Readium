// Builds the Readium site: reads every feed in feeds.json, cleans the stories,
// finds a photo for each one and writes _site/ ready for GitHub Pages.
//
//   node scripts/build.mjs                 live run (used by GitHub Actions)
//   node scripts/build.mjs --fixtures dir  offline run from saved .xml files
import { readFile, writeFile, mkdir, cp, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFeed, findShareImage } from './lib/parse.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '_site');
const args = process.argv.slice(2);
const FIXTURES = args.includes('--fixtures') ? args[args.indexOf('--fixtures') + 1] : null;
const PREV_URL = process.env.PREV_URL || '';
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

async function loadPrevious() {
  if (!PREV_URL || FIXTURES) return null;
  try {
    const data = JSON.parse(await get(PREV_URL, { accept: 'application/json', timeout: 15000 }));
    console.log(`Loaded previous edition from ${data.generatedAt}`);
    return data;
  } catch (e) {
    console.log(`No previous edition (${e.message}), starting fresh`);
    return null;
  }
}

const started = Date.now();
const previous = await loadPrevious();
const prevByLink = new Map((previous?.items || []).map((i) => [i.u, i]));
const prevByFeed = new Map();
for (const i of previous?.items || []) {
  if (!prevByFeed.has(i.f)) prevByFeed.set(i.f, []);
  prevByFeed.get(i.f).push(i);
}

// ---------- 1. read every article feed ----------
const jobs = config.categories.flatMap((c) => c.feeds.map((f) => ({ ...f, cat: c.slug, id: feedId(f.url) })));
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
        o: order, id: hash(s.link), f: job.id, cat: job.cat, src: job.name,
        t: s.title, u: s.link, d: s.date, s: s.summary,
        img: s.image, img0: s.imageFallback, w: s.imageWidth,
      });
    }
    health.push({ id: job.id, name: job.name, cat: job.cat, url: job.url, ok: true, n: fresh.length, ms: Date.now() - t0 });
  } catch (e) {
    const fortnight = Date.now() - 14 * 864e5;
    const carried = (prevByFeed.get(job.id) || [])
      .filter((i) => !i.d || Date.parse(i.d) > fortnight)
      .map((i) => ({ ...i, o: order, stale: true }));
    items.push(...carried);
    health.push({ id: job.id, name: job.name, cat: job.cat, url: job.url, ok: false, n: carried.length, error: String(e.message || e).slice(0, 120), ms: Date.now() - t0 });
  }
});

// Same story in two feeds: keep it in the first section listed in feeds.json.
items.sort((a, b) => a.o - b.o);
items = items.filter((i) => (seen.has(i.u) ? false : seen.add(i.u)));

// ---------- 2. find photos for stories whose feed had none ----------
let reused = 0; let fetched = 0;
for (const i of items) {
  if (!i.img && prevByLink.get(i.u)?.img) { i.img = prevByLink.get(i.u).img; i.w = prevByLink.get(i.u).w; reused++; }
}
const needPhoto = items.filter((i) => !i.img && !FIXTURES);
await pool(needPhoto, 12, async (i) => {
  try {
    const html = await get(i.u, { timeout: 12000, accept: 'text/html,application/xhtml+xml', maxBytes: 3e6 });
    const img = findShareImage(html.slice(0, 400000), i.u);
    if (img) { i.img = img; i.w = 1200; fetched++; }
  } catch { /* some sites refuse bots; the page draws a cover instead */ }
});

// ---------- 3. podcasts ----------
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

// ---------- 4. write the edition ----------
items.sort((a, b) => (b.d || '').localeCompare(a.d || ''));
const order = new Map(config.categories.map((c, i) => [c.slug, i]));
health.sort((a, b) => (order.get(a.cat) ?? 99) - (order.get(b.cat) ?? 99) || a.name.localeCompare(b.name));

const edition = {
  site: config.site,
  generatedAt: new Date().toISOString(),
  stats: {
    feeds: health.length,
    working: health.filter((h) => h.ok).length,
    stories: items.length,
    withPhotos: items.filter((i) => i.img).length,
    buildSeconds: Math.round((Date.now() - started) / 1000),
  },
  categories: config.categories.map(({ slug, name, color, blurb, feeds }) => ({ slug, name, color, blurb, sources: feeds.length })),
  items: items.map(({ noimg, o, ...rest }) => Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== 0))),
  podcasts,
  health,
};

await mkdir(join(OUT, 'data'), { recursive: true });
await cp(join(ROOT, 'web'), OUT, { recursive: true });
for (const f of await readdir(OUT)) {
  if (!f.endsWith('.html')) continue;
  const p = join(OUT, f);
  const html = (await readFile(p, 'utf8'))
    .replaceAll('{{SITE_NAME}}', config.site.name)
    .replaceAll('{{TAGLINE}}', config.site.tagline);
  await writeFile(p, html);
}
await writeFile(join(OUT, 'data', 'latest.json'), JSON.stringify(edition));
await writeFile(join(OUT, '.nojekyll'), '');

const bad = health.filter((h) => !h.ok);
console.log(`Feeds working: ${edition.stats.working}/${edition.stats.feeds}`);
console.log(`Stories: ${items.length} (${edition.stats.withPhotos} with photos; ${fetched} photos found on article pages, ${reused} reused)`);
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
