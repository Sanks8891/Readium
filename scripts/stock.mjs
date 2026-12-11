// Fills Readium's stock photo library from Pixabay.
//
//   PIXABAY_API_KEY=... node scripts/stock.mjs
//
// Run by the "Stock photos" workflow, never by the 3-hourly build. Photos are
// downloaded once, resized, and kept in web/stock/ so the site serves its own
// copies (Pixabay doesn't allow permanent hotlinking). Photos already in the
// library are kept, so each run only fetches what a section is missing.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { poolKeys, poolSize, poolDir } from './lib/stock.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'web', 'stock');
const LIB = join(DIR, 'library.json');
const KEY = process.env.PIXABAY_API_KEY;
if (!KEY) { console.error('PIXABAY_API_KEY is not set.'); process.exit(1); }

const config = JSON.parse(await readFile(join(ROOT, 'feeds.json'), 'utf8'));
const words = JSON.parse(await readFile(join(ROOT, 'stock.json'), 'utf8'));
let lib = { source: 'Pixabay', license: 'https://pixabay.com/service/license-summary/', pools: {} };
try { lib = JSON.parse(await readFile(LIB, 'utf8')); } catch { /* first run */ }

// Scenes and objects only. A photo of a person next to a headline reads as
// "this is the person in the story", so any photo tagged with people is skipped.
const PEOPLE = /\b(people|person|persons|man|men|woman|women|girl|girls|boy|boys|child|children|kid|kids|baby|toddler|portrait|face|faces|model|couple|family|crowd|selfie|lady|guy|human|female|male|adult|player|players|athlete|bride|groom|soldier|police|scientist|researcher|doctor|nurse|chef|cook|worker|businessman|businesswoman|student|teacher|rider|jockey|cowboy|rodeo|boxer|boxing|fighter|musician|guitarist|violinist|singer|dancer|monk|tourist|traveler|shopper|shopping|cyclist|biker|motocross|volleyball)\b/i;
const NOT_PHOTO = /\b(ai generated|ai-generated|generated|generative|artificial intelligence|illustration|digital art|render|rendering|3d|cgi|fantasy|wallpaper|logo|brand|emblem|nike|adidas|apple|iphone|netflix|samsung|starbucks|coca|pepsi|celebrity|famous|figurine|frog|frogs|redeemer|corcovado|christ)\b/i; // the Christ the Redeemer statue carries image rights
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Photos removed by hand after review: delete them and never pick them again.
const exclude = new Set((words._exclude || []).map(Number));
for (const [key, list] of Object.entries(lib.pools)) {
  for (const p of list.filter((x) => exclude.has(x.id))) {
    await rm(join(ROOT, 'web', p.src), { force: true });
    await rm(join(ROOT, 'web', p.sm), { force: true });
    console.log(`${key}: removed ${p.id}`);
  }
  lib.pools[key] = list.filter((x) => !exclude.has(x.id));
}
const used = new Set([...Object.values(lib.pools).flat().map((p) => p.id), ...exclude]);

async function search(q, page = 1) {
  const u = new URL('https://pixabay.com/api/');
  u.search = new URLSearchParams({
    key: KEY, q, image_type: 'photo', orientation: 'horizontal', safesearch: 'true',
    order: 'popular', min_width: '1280', per_page: '200', page: String(page),
  });
  const res = await fetch(u);
  if (res.status === 429) { await sleep(65000); return search(q, page); }
  if (res.status === 400 && page > 1) return []; // asked past the last page
  if (!res.ok) throw new Error(`Pixabay answered ${res.status} for "${q}"`);
  return (await res.json()).hits || [];
}

async function save(hit, key) {
  const res = await fetch(hit.largeImageURL);
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  const dir = join(DIR, poolDir(key));
  await mkdir(dir, { recursive: true });
  const big = await sharp(buf).resize({ width: 1080, withoutEnlargement: true }).webp({ quality: 72 }).toBuffer({ resolveWithObject: true });
  await writeFile(join(dir, `${hit.id}-1080.webp`), big.data);
  await sharp(buf).resize({ width: 480 }).webp({ quality: 70 }).toFile(join(dir, `${hit.id}-480.webp`));
  return {
    id: hit.id,
    src: `stock/${poolDir(key)}/${hit.id}-1080.webp`,
    sm: `stock/${poolDir(key)}/${hit.id}-480.webp`,
    w: big.info.width, h: big.info.height,
    by: hit.user, url: hit.pageURL,
  };
}

let added = 0;
for (const { key, feeds } of poolKeys(config)) {
  const want = words._size?.[key] ?? poolSize(feeds);
  const have = lib.pools[key] || [];
  if (have.length >= want) continue;
  const queries = [].concat(words[key] || key.split('/').pop().replace(/-/g, ' '));
  // Take from each search in turn so a section mixes its subjects. If the
  // first page of results doesn't hold enough suitable photos, read the next.
  const picks = [];
  for (let page = 1; page <= 2 && picks.length < want - have.length; page++) {
    const lists = [];
    for (const q of queries) { lists.push(await search(q, page)); await sleep(1500); }
    for (let i = 0; picks.length < want - have.length && lists.some((l) => i < l.length); i++) {
      for (const l of lists) {
        const h = l[i];
        if (!h || used.has(h.id) || PEOPLE.test(h.tags) || NOT_PHOTO.test(h.tags)) continue;
        if (picks.length >= want - have.length) break;
        used.add(h.id); picks.push(h);
      }
    }
  }
  const saved = [];
  for (const h of picks) {
    try { saved.push(await save(h, key)); added++; } catch (e) { console.log(`  skipped ${h.id}: ${e.message}`); }
    await sleep(300);
  }
  lib.pools[key] = [...have, ...saved];
  console.log(`${key}: ${lib.pools[key].length}/${want} photos (${saved.length} new)`);
}
lib.updatedAt = new Date().toISOString();
await mkdir(DIR, { recursive: true });
await writeFile(LIB, `${JSON.stringify(lib, null, 1)}\n`);
console.log(`Done: ${added} new photos, ${Object.values(lib.pools).flat().length} in the library.`);
