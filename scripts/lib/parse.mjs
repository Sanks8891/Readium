// Turns RSS 2.0, Atom and RDF feeds into small, clean story records.
// Pure functions only, so they can be tested without the network.
import { XMLParser } from 'fast-xml-parser';

const ARRAY_TAGS = new Set([
  'item', 'entry', 'link', 'enclosure', 'category',
  'media:content', 'media:thumbnail', 'media:group',
]);

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  // Big news feeds use thousands of ordinary entities (&amp; and friends). Keep the
  // parser's protection against entity bombs, but don't cap normal use.
  processEntities: { enabled: true, maxTotalExpansions: 1e6, maxExpandedLength: 5e7 },
  htmlEntities: true,
  isArray: (name) => ARRAY_TAGS.has(name),
});

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…',
  mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  eacute: 'é', egrave: 'è', aacute: 'á', oacute: 'ó', uacute: 'ú', iacute: 'í',
  ntilde: 'ñ', ccedil: 'ç', uuml: 'ü', ouml: 'ö', auml: 'ä', copy: '©',
  reg: '®', trade: '™', bull: '•', middot: '·', laquo: '«', raquo: '»',
};

export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return Number.isFinite(n) ? String.fromCodePoint(n) : m; } catch { return m; }
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

export function text(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return text(v[0]);
  if (typeof v === 'object') return text(v['#text'] ?? '');
  return String(v);
}

export function stripHtml(html) {
  return decodeEntities(
    String(html)
      .replace(/<(script|style|figcaption|iframe)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  ).replace(/\s+/g, ' ').trim();
}

const BOILERPLATE = [
  /The post .{0,300}? appeared first on .{0,120}?\.?$/i,
  /Continue reading\.{0,3}$/i,
  /\[(?:…|\.\.\.|&hellip;)\]\s*$/,
  /Read more\s*$/i,
  /\(Read more\)$/i,
];

export function summarize(html, max = 200) {
  let s = stripHtml(html);
  for (const re of BOILERPLATE) s = s.replace(re, '').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const at = cut.lastIndexOf(' ');
  return cut.slice(0, at > max * 0.6 ? at : max).replace(/[\s,;:.–—-]+$/, '') + '…';
}

export function parseDate(v) {
  const s = text(v).trim();
  if (!s) return null;
  let d = new Date(s);
  if (Number.isNaN(d.getTime())) {
    // Some feeds write "Wed, 09 Dec 2026 10:00:00 EST" style zones Date can't read.
    const fixed = s.replace(/\b(EST|EDT|CST|CDT|MST|MDT|PST|PDT)\b/, (z) => ({
      EST: '-0500', EDT: '-0400', CST: '-0600', CDT: '-0500',
      MST: '-0700', MDT: '-0600', PST: '-0800', PDT: '-0700',
    })[z]);
    d = new Date(fixed);
  }
  if (Number.isNaN(d.getTime())) return null;
  const now = Date.now();
  return d.getTime() > now + 3600e3 ? new Date(now) : d;
}

const IMG_EXT = /\.(jpe?g|png|webp|gif|avif)(\?|#|$)/i;
const JUNK_IMG = /(feedburner|pixel|tracking|gravatar|s\.w\.org\/images\/core\/emoji|\/emoji\/|doubleclick|spacer|1x1|blank\.gif|share-button|badge)/i;

function attr(o, k) { return o && typeof o === 'object' ? o['@' + k] : undefined; }

function looksLikeImage(url, type, medium) {
  if (!url) return false;
  if (medium === 'image') return true;
  if (type && /^image\//i.test(type)) return true;
  if (medium || (type && !/^image\//i.test(type))) return false;
  return IMG_EXT.test(url) || /\/(img|image|images|photos?|media)\//i.test(url);
}

// The first real picture inside the feed item's own HTML. When the publisher
// lists several sizes in srcset, the largest one they listed is used.
function firstImgInHtml(html) {
  if (!html) return null;
  const re = /<img\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const pick = (name) => (tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, 'i')) || [])[1];
    let src = pick('data-src') || pick('src');
    let w = parseInt(pick('width'), 10) || 0;
    const srcset = pick('srcset') || pick('data-srcset');
    if (srcset) {
      const list = srcset.split(',').map((p) => p.trim().split(/\s+/))
        .map(([u, sw]) => ({ u, w: parseInt(sw, 10) || 0 })).filter((x) => x.u);
      // The smallest listed size that is still 800px wide keeps pages fast.
      const best = list.filter((x) => x.w >= 800).sort((a, b) => a.w - b.w)[0]
        || list.sort((a, b) => b.w - a.w)[0];
      if (best?.u && best.w >= 400) { src = best.u; w = best.w; }
    }
    if (!src || src.startsWith('data:') || JUNK_IMG.test(src)) continue;
    if (w && w < 80) continue;
    return { url: decodeEntities(src), w };
  }
  return null;
}

function absolute(url, base) {
  if (!url) return null;
  try { return new URL(decodeEntities(url.trim()), base).href; } catch { return null; }
}

function mediaCandidates(node, out) {
  if (!node || typeof node !== 'object') return;
  for (const c of node['media:content'] || []) {
    const url = attr(c, 'url');
    if (looksLikeImage(url, attr(c, 'type'), attr(c, 'medium'))) {
      out.push({ url, w: parseInt(attr(c, 'width'), 10) || 0, rank: 3 });
    }
    // Some feeds nest the thumbnail inside media:content
    for (const t of c['media:thumbnail'] || []) {
      if (attr(t, 'url')) out.push({ url: attr(t, 'url'), w: parseInt(attr(t, 'width'), 10) || 0, rank: 2 });
    }
  }
  for (const t of node['media:thumbnail'] || []) {
    if (attr(t, 'url')) out.push({ url: attr(t, 'url'), w: parseInt(attr(t, 'width'), 10) || 0, rank: 2 });
  }
  for (const g of node['media:group'] || []) mediaCandidates(g, out);
}

// Photo rule: use only an image the publisher put in this feed item, at an
// address and size they gave. Readium never rewrites the address to ask for a
// bigger copy and never takes pictures from the article page itself.
export function pickImage(item, base) {
  const cands = [];
  mediaCandidates(item, cands);
  for (const e of item.enclosure || []) {
    const url = attr(e, 'url');
    if (looksLikeImage(url, attr(e, 'type'))) cands.push({ url, w: 0, rank: 2 });
  }
  const it = item['itunes:image'];
  if (attr(it, 'href')) cands.push({ url: attr(it, 'href'), w: 0, rank: 1 });
  if (item.image && text(item.image.url || item.image)) {
    const u = text(item.image.url || item.image);
    if (/^https?:/i.test(u)) cands.push({ url: u, w: 0, rank: 1 });
  }
  const html = text(item['content:encoded']) + ' ' + text(item.content) + ' ' + text(item.description) + ' ' + text(item.summary);
  const inHtml = firstImgInHtml(html);
  if (inHtml) cands.push({ url: inHtml.url, w: inHtml.w, rank: 1 });

  const usable = cands
    .map((c) => ({ ...c, url: absolute(c.url, base) }))
    .filter((c) => c.url && /^https?:/i.test(c.url) && !JUNK_IMG.test(c.url));
  if (!usable.length) return null;
  // When the publisher offers several sizes, take the smallest that is still
  // at least 800px wide (sharp on phones and in cards, light to download);
  // otherwise the largest on offer.
  const best = usable.filter((c) => c.w >= 800).sort((a, b) => a.w - b.w)[0]
    || usable.sort((a, b) => (b.w - a.w) || (b.rank - a.rank))[0];
  return { src: best.url, w: best.w || 0 };
}

// The writer's name, when the feed gives one. RSS <author> is usually
// "email (Name)"; Atom nests it in <author><name>; podcasts use itunes:author.
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
function cleanAuthor(v) {
  let s = stripHtml(text(v));
  const inBrackets = s.match(/\(([^)]+)\)\s*$/);
  if (EMAIL.test(s) && inBrackets) s = inBrackets[1];
  return s.replace(new RegExp(EMAIL.source, 'g'), '').replace(/^\s*by\s+/i, '').replace(/[()]/g, '').replace(/\s+/g, ' ').trim();
}
export function authorOf(item) {
  const names = [];
  const add = (v) => {
    for (const x of Array.isArray(v) ? v : [v]) {
      if (x == null) continue;
      const raw = typeof x === 'object' && x.name !== undefined ? x.name : x;
      const s = cleanAuthor(raw);
      if (s && s.length <= 80 && !names.some((n) => n.toLowerCase() === s.toLowerCase())) names.push(s);
    }
  };
  add(item['dc:creator']);
  if (!names.length) add(item.author);
  if (!names.length) add(item['itunes:author']);
  return names.length ? names.slice(0, 3).join(', ') : null;
}

function atomLink(links) {
  if (!links) return '';
  const list = Array.isArray(links) ? links : [links];
  const alt = list.find((l) => typeof l === 'object' && (!attr(l, 'rel') || attr(l, 'rel') === 'alternate') && attr(l, 'href'))
    || list.find((l) => typeof l === 'object' && attr(l, 'href'));
  if (alt) return attr(alt, 'href');
  const plain = list.find((l) => typeof l === 'string' && /^https?:/i.test(l.trim()));
  return plain ? plain.trim() : '';
}

export function parseDuration(v) {
  const s = text(v).trim();
  if (!s) return 0;
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  const parts = s.split(':').map((p) => parseInt(p, 10) || 0);
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

function audioOf(item) {
  for (const e of item.enclosure || []) {
    const url = attr(e, 'url');
    const type = attr(e, 'type') || '';
    if (url && (/^audio\//i.test(type) || /\.(mp3|m4a|aac|ogg)(\?|$)/i.test(url))) return url;
  }
  for (const c of item['media:content'] || []) {
    const url = attr(c, 'url');
    if (url && /^audio\//i.test(attr(c, 'type') || '')) return url;
  }
  return null;
}

function cleanTitle(t) {
  return stripHtml(t).replace(/\s+/g, ' ').trim();
}

export function parseFeed(xmlText, feedUrl) {
  const doc = xml.parse(xmlText);
  let channel; let items;
  if (doc.rss) {
    channel = Array.isArray(doc.rss.channel) ? doc.rss.channel[0] : doc.rss.channel;
    items = channel?.item || [];
  } else if (doc.feed) {
    channel = doc.feed;
    items = channel.entry || [];
  } else if (doc['rdf:RDF']) {
    channel = doc['rdf:RDF'].channel || {};
    items = doc['rdf:RDF'].item || [];
  } else {
    throw new Error('Not an RSS or Atom feed');
  }

  const siteLink = atomLink(channel.link) || text(channel.link) || feedUrl;
  const art = attr(channel['itunes:image'], 'href')
    || text(channel.image?.url) || text(channel.logo) || text(channel.icon) || null;

  const out = [];
  for (const it of items) {
    const link = absolute(atomLink(it.link) || text(it.link) || (/^https?:/i.test(text(it.guid)) ? text(it.guid) : ''), siteLink);
    const title = cleanTitle(text(it.title));
    if (!link || !title) continue;
    const date = parseDate(it.pubDate ?? it['dc:date'] ?? it.published ?? it.updated ?? it.issued);
    const body = text(it.description) || text(it.summary) || text(it['media:group']?.[0]?.['media:description'])
      || text(it['itunes:summary']) || text(it['content:encoded']) || text(it.content);
    const img = pickImage(it, link);
    const rec = {
      title,
      link,
      date: date ? date.toISOString() : null,
      summary: summarize(body),
      author: authorOf(it),
      image: img?.src || null,
      imageWidth: img?.w || 0,
    };
    const audio = audioOf(it);
    if (audio) {
      rec.audio = absolute(audio, link);
      rec.duration = parseDuration(it['itunes:duration']);
    }
    out.push(rec);
  }
  return {
    title: cleanTitle(text(channel.title)),
    link: siteLink,
    art: art ? absolute(art, siteLink) : null,
    items: out,
  };
}
