// Photographs the preview build (after) beside the live site (before).
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';

const OUT = 'shots';
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const sites = { after: 'http://localhost:8080/' };
const devices = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, cap: 6500 },
  laptop: { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, cap: 8000 },
};
const pages = [['home', ''], ['cities', '#cities'], ['tokyo', '#cities/tokyo'], ['sydney', '#cities/sydney'], ['rio', '#cities/rio'], ['casablanca', '#cities/casablanca'], ['islamabad', '#cities/islamabad'], ['sports', '#sports']];
const report = [];

async function settle(pg) {
  await pg.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await pg.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 150)); }
    window.scrollTo(0, 0);
  });
  await pg.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await pg.waitForTimeout(2000);
}

for (const [site, base] of Object.entries(sites)) {
  for (const [dev, { cap, ...opts }] of Object.entries(devices)) {
    const ctx = await browser.newContext(opts);
    for (const [name, hash] of pages) {
      const pg = await ctx.newPage();
      try {
        await pg.goto(base + hash, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await pg.waitForSelector('#view article, #view .show, #view .empty', { timeout: 30000 }).catch(() => {});
        await settle(pg);
        const stats = await pg.evaluate(() => {
          const imgs = [...document.querySelectorAll('#view .ph img')];
          const ok = imgs.filter((i) => i.complete && i.naturalWidth > 0);
          return {
            photos: ok.length,
            stock: ok.filter((i) => i.nextElementSibling?.classList.contains('ph-stock')).length,
            fitted: document.querySelectorAll('#view .ph-fit').length,
            emptyCovers: document.querySelectorAll('#view .ph.ph-none').length,
            textCards: document.querySelectorAll('#view .card-text').length,
            bylines: document.querySelectorAll('#view .by').length,
            repeatedStock: (() => {
              const srcs = ok.filter((i) => i.closest('.ph')?.querySelector('.ph-stock') || /\/stock\//.test(i.getAttribute('src'))).map((i) => i.getAttribute('src'));
              return srcs.length - new Set(srcs).size;
            })(),
          };
        });
        // Long pages: check the Show more button adds the next stories.
        const more = await pg.evaluate(async () => {
          const before = document.querySelectorAll('#view article').length;
          const btn = document.querySelector('#view .more-btn');
          if (!btn) return { before, button: false };
          const label = btn.textContent;
          btn.click();
          await new Promise((r) => setTimeout(r, 400));
          return { before, button: true, label, after: document.querySelectorAll('#view article').length };
        });
        const hero = await pg.evaluate(() => {
          const img = document.querySelector('#view .cover-ph img, #view .lead-main-card img');
          return img ? `${img.getAttribute('loading')}/${img.getAttribute('fetchpriority') || '-'}` : 'none';
        });
        report.push({ site, dev, name, ...stats, more, hero });
        await pg.screenshot({ path: `${OUT}/${site}-${dev}-${name}-top.jpg`, type: 'jpeg', quality: 82 });
        const h = Math.min(await pg.evaluate(() => document.documentElement.scrollHeight), cap);
        await pg.screenshot({ path: `${OUT}/${site}-${dev}-${name}-full.jpg`, type: 'jpeg', quality: 72, fullPage: true, clip: { x: 0, y: 0, width: opts.viewport.width, height: h } });
      } catch (e) {
        report.push({ site, dev, name, error: String(e.message || e).slice(0, 200) });
      }
      await pg.close();
    }
    await ctx.close();
  }
}
await writeFile(`${OUT}/report.json`, JSON.stringify(report, null, 2));
await browser.close();
console.log(JSON.stringify(report, null, 2));
