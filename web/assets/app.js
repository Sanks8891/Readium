{
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const view = $('#view');
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

  let DATA = null;
  const CATS = new Map();
  const BYCAT = new Map();
  const PODS = new Map();

  // ---------- small helpers ----------
  function ago(iso) {
    if (!iso) return '';
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return '';
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 2) return 'Just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} h ago`;
    if (h < 48) return 'Yesterday';
    const d = new Date(t);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  }
  const clock = (sec) => {
    sec = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(sec / 3600); const m = Math.floor((sec % 3600) / 60); const s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  };
  const mins = (sec) => (sec ? `${Math.max(1, Math.round(sec / 60))} min` : '');
  const ext = (u) => `href="${esc(u)}" target="_blank" rel="noopener"`;
  const plural = (n, one, many) => `${n.toLocaleString('en-CA')} ${n === 1 ? one : many}`;

  // A photo that falls back to a larger-guess original, then to a typeset cover.
  window.rdImg = (img) => {
    const fb = img.getAttribute('data-fb');
    if (fb) { img.removeAttribute('data-fb'); img.src = fb; return; }
    img.closest('.ph')?.classList.add('ph-none');
    img.remove();
  };
  function photo(item, cls = '', label) {
    const color = CATS.get(item.cat)?.color || '#3a1840';
    const img = item.img
      ? `<img src="${esc(item.img)}"${item.img0 ? ` data-fb="${esc(item.img0)}"` : ''} alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="rdImg(this)">`
      : '';
    return `<div class="ph ${item.img ? '' : 'ph-none'} ${cls}" style="--c:${esc(color)}"><span class="ph-src" aria-hidden="true">${esc(label || item.src)}</span>${img}</div>`;
  }
  function meta(item, withCat) {
    const c = CATS.get(item.cat);
    return `<div class="meta">${withCat && c ? `<span class="cat" style="--c:${esc(c.color)}">${esc(c.name)}</span>` : ''}<span class="src">${esc(item.src)}</span><time datetime="${esc(item.d || '')}">${esc(ago(item.d))}</time>${item.stale ? '<span class="stale">From the last good copy</span>' : ''}</div>`;
  }
  function card(item, { withCat = false, summary = true, cls = '' } = {}) {
    return `<article class="card ${cls}"><a ${ext(item.u)}>${photo(item)}${meta(item, withCat)}<h3>${esc(item.t)}</h3>${summary && item.s ? `<p>${esc(item.s)}</p>` : ''}</a></article>`;
  }
  const firstWithPhoto = (list, minW = 0) => list.find((i) => i.img && (i.w || 0) >= minW) || list.find((i) => i.img);

  // ---------- navigation ----------
  function buildNav() {
    const links = [['', 'Top stories'], ['podcasts', 'Podcasts'], ...DATA.categories.map((c) => [c.slug, c.name]), ['sources', 'Sources'], ['about', 'About']];
    $('#sections').innerHTML = links.map(([h, n]) => `<a href="#${h}" data-h="${h}">${esc(n)}</a>`).join('');
    const nav = $('#sections');
    const steps = $$('.nav-step');
    const sync = () => {
      const can = nav.scrollWidth > nav.clientWidth + 4;
      nav.classList.toggle('scrolled', nav.scrollLeft > 4);
      nav.classList.toggle('at-start', nav.scrollLeft <= 4);
      nav.classList.toggle('at-end', nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 4);
      steps.forEach((b) => { b.hidden = !can; });
      if (can) {
        steps[0].disabled = nav.scrollLeft < 4;
        steps[1].disabled = nav.scrollLeft + nav.clientWidth > nav.scrollWidth - 4;
      }
    };
    steps.forEach((b) => b.addEventListener('click', () => nav.scrollBy({ left: +b.dataset.step * nav.clientWidth * 0.7 })));
    nav.addEventListener('scroll', sync, { passive: true });
    const ro = new ResizeObserver(sync); ro.observe(nav);
  }
  function markNav(h) {
    $$('#sections a').forEach((a) => {
      const on = a.dataset.h === h;
      if (on) { a.setAttribute('aria-current', 'page'); a.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); } else a.removeAttribute('aria-current');
    });
  }

  let coverObserver = null;
  function watchCover() {
    coverObserver?.disconnect();
    document.body.classList.remove('past-cover');
    const plate = $('.nameplate');
    if (!plate) return;
    coverObserver = new IntersectionObserver(([e]) => document.body.classList.toggle('past-cover', !e.isIntersecting), { rootMargin: '-60px 0px 0px 0px' });
    coverObserver.observe(plate);
  }

  function setPage(name, title, flushFoot = false) {
    document.body.dataset.page = name;
    document.title = title ? `${title} | ${DATA.site.name}` : `${DATA.site.name}: ${DATA.site.tagline}`;
    $('.foot').classList.toggle('flush', flushFoot);
  }

  // ---------- home ----------
  const COVER_CATS = new Set(['world', 'canada', 'business', 'politics', 'tech', 'science', 'space', 'fashion', 'sports', 'film', 'music', 'travel', 'nature', 'arts', 'food']);

  function renderHome() {
    setPage('home', '', true);
    const items = DATA.items;
    const dayAgo = Date.now() - 864e5;
    const pool = items.filter((i) => i.img && COVER_CATS.has(i.cat) && i.d && Date.parse(i.d) > dayAgo);
    const hero = pool.find((i) => (i.w || 0) >= 900) || pool[0] || firstWithPhoto(items) || items[0];
    if (!hero) { view.innerHTML = '<div class="wrap empty"><strong>No stories yet.</strong>The first edition is still being gathered.</div>'; return; }

    const used = new Set([hero.id]);
    const usedCats = new Set([hero.cat]);
    const lines = [];
    for (const i of items) {
      if (lines.length === 3) break;
      if (COVER_CATS.has(i.cat) && !usedCats.has(i.cat)) { lines.push(i); usedCats.add(i.cat); used.add(i.id); }
    }
    const latest = [];
    const perCat = new Map();
    for (const i of items) {
      if (latest.length === 9) break;
      if (used.has(i.id) || !i.img || perCat.get(i.cat)) continue;
      perCat.set(i.cat, 1); latest.push(i); used.add(i.id);
    }
    const hc = CATS.get(hero.cat);
    const when = new Date(DATA.generatedAt);
    const issue = `${when.toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' })} edition, updated ${ago(DATA.generatedAt).toLowerCase()}`;
    const lineHtml = (i) => {
      const c = CATS.get(i.cat);
      return `<li><a ${ext(i.u)}><span class="cl-cat" style="--c:${esc(c.color)}">${esc(c.name)}</span><strong>${esc(i.t)}</strong></a></li>`;
    };

    // Each section is a magazine cover on the rack: its freshest big photo, its name on top.
    const tiles = DATA.categories.map((c) => {
      const list = BYCAT.get(c.slug) || [];
      if (!list.length) return '';
      const top = firstWithPhoto(list, 600) || list[0];
      const fresh = list.filter((i) => i.d && Date.parse(i.d) > dayAgo).length;
      const count = fresh ? `${fresh} new today` : plural(list.length, 'story', 'stories');
      const ph = photo({ ...top, cat: c.slug }, '', ' ').replace(/<\/div>$/, `<span class="tile-name">${esc(c.name)}<span class="tile-count">${esc(count)}</span></span></div>`);
      return `<article class="tile"><a href="#${esc(c.slug)}">${ph}<p class="tile-line">${esc(top.t)}</p></a></article>`;
    }).join('');

    view.innerHTML = `
      <section class="cover" aria-label="Cover story">
        <div class="cover-ph">${photo(hero, '', hc?.name)}</div>
        <header class="cover-top">
          <p class="issue">${esc(issue)}</p>
          <h1 class="nameplate">${esc(DATA.site.name)}</h1>
          <p class="cover-tag">${esc(DATA.site.tagline)}</p>
        </header>
        <div></div>
        <div class="cover-body">
          <a class="cover-story" ${ext(hero.u)}>
            <span class="kicker">${esc(hc?.name || 'Top story')}</span>
            <h2>${esc(hero.t)}</h2>
            ${hero.s ? `<p>${esc(hero.s)}</p>` : ''}
            <span class="cover-by">${esc(hero.src)}, ${esc(ago(hero.d).toLowerCase())}</span>
          </a>
          <ul class="cover-lines">${lines.map(lineHtml).join('')}</ul>
        </div>
      </section>
      <div class="lines-mobile wrap"><ul>${lines.map(lineHtml).join('')}</ul></div>

      <section class="band"><div class="wrap">
        <div class="band-head"><div><h2>Latest from every corner</h2><p>The newest story from each section, as of this edition.</p></div></div>
        <div class="grid">${latest.map((i) => card(i, { withCat: true })).join('')}</div>
      </div></section>

      <section class="band" style="padding-top:0"><div class="wrap">
        <div class="band-head"><div><h2>Browse the rack</h2><p>${plural(DATA.categories.length, 'section', 'sections')}, from world news to beekeeping. Pick a cover.</p></div><a class="more" href="#sources">See all ${DATA.stats.feeds} sources</a></div>
        <div class="rack">${tiles}</div>
      </div></section>

      ${podShelf(DATA.podcasts, 'Listen', 'Fresh episodes from public podcast feeds. They stream from each show’s own host.')}
    `;
    watchCover();
  }

  // ---------- podcasts ----------
  const PLAY = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
  function podArt(p) {
    return `<div class="ph ${p.art ? '' : 'ph-none'}" style="--c:${esc(CATS.get(p.cat)?.color || '#3a1840')};aspect-ratio:1;border-radius:6px"><span class="ph-src" aria-hidden="true">${esc(p.name)}</span>${p.art ? `<img src="${esc(p.art)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="rdImg(this)">` : ''}</div>`;
  }
  function podShelf(list, title, sub) {
    if (!list?.length) return '';
    return `<section class="band pods-band"><div class="wrap">
      <div class="band-head"><div><h2>${esc(title)}</h2><p>${esc(sub)}</p></div><a class="more" href="#podcasts">All podcasts</a></div>
      <div class="shelf">${list.map((p) => {
        const e = p.eps[0];
        return `<div class="pod"><div class="pod-art">${podArt(p)}<button class="play" data-play="${esc(p.id)}:0" aria-label="Play ${esc(e.t)}">${PLAY}</button></div>
          <p class="pod-name">${esc(p.name)}</p><p class="pod-ep">${esc(e.t)}</p></div>`;
      }).join('')}</div>
    </div></section>`;
  }
  function showBlock(p, open = false) {
    const c = CATS.get(p.cat);
    return `<details class="show"${open ? ' open' : ''}>
      <summary><div class="pod-art">${podArt(p)}</div>
        <div><h2>${esc(p.name)}</h2><p class="sub">${c ? `<span class="cat" style="--c:${esc(c.color)}">${esc(c.name)}</span> ` : ''}Latest episode ${esc(ago(p.eps[0]?.d).toLowerCase())}${p.stale ? ', from the last good copy' : ''}</p></div>
        <span class="chev" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18"><path d="M5 9l7 7 7-7" fill="none" stroke="currentColor" stroke-width="2"/></svg></span>
      </summary>
      <ol class="eps">${p.eps.map((e, n) => `<li class="ep">
        <button class="play" data-play="${esc(p.id)}:${n}" aria-label="Play ${esc(e.t)}">${PLAY}</button>
        <div><h3>${e.u ? `<a ${ext(e.u)}>${esc(e.t)}</a>` : esc(e.t)}</h3>
          <div class="meta"><time>${esc(ago(e.d))}</time>${e.dur ? `<span>${esc(mins(e.dur))}</span>` : ''}</div>
          ${e.s ? `<p>${esc(e.s)}</p>` : ''}</div></li>`).join('')}</ol>
    </details>`;
  }
  function renderPodcasts() {
    setPage('podcasts', 'Podcasts');
    const list = DATA.podcasts;
    view.innerHTML = `<div class="wrap">
      <header class="page-head"><h1>Podcasts</h1>
        <p class="lede">${plural(list.length, 'show', 'shows')} with their newest episodes. Press play and keep reading; the player stays with you.</p></header>
      <div class="shows band" style="padding-top:24px">${list.map((p, n) => showBlock(p, n === 0)).join('') || '<p class="empty">No podcast feeds answered this time. They will be checked again soon.</p>'}</div>
    </div>`;
  }

  // ---------- section page ----------
  function renderCategory(slug) {
    const c = CATS.get(slug);
    const list = BYCAT.get(slug) || [];
    setPage('section', c.name);
    const sources = [...new Set(list.map((i) => i.src))];
    const pods = DATA.podcasts.filter((p) => p.cat === slug);
    view.innerHTML = `
      <section class="sec-head" style="--c:${esc(c.color)}"><div class="wrap">
        <h1>${esc(c.name)}</h1>
        <p class="blurb">${esc(c.blurb)}</p>
        <p class="count">${plural(list.length, 'story', 'stories')} from ${plural(sources.length, 'publisher', 'publishers')}, updated ${esc(ago(DATA.generatedAt).toLowerCase())}</p>
        ${sources.length > 1 ? `<div class="chips" role="group" aria-label="Filter by publisher">
          <button class="chip" aria-pressed="true" data-src="">All</button>
          ${sources.map((s) => `<button class="chip" aria-pressed="false" data-src="${esc(s)}">${esc(s)}</button>`).join('')}
        </div>` : ''}
      </div></section>
      <section class="band"><div class="wrap" id="secBody"></div></section>
      ${pods.length ? `<section class="band" style="padding-top:0"><div class="wrap"><div class="band-head"><div><h2>Listen</h2><p>Podcasts about ${esc(c.name.toLowerCase())}.</p></div></div><div class="shows">${pods.map((p) => showBlock(p)).join('')}</div></div></section>` : ''}
    `;
    const body = $('#secBody');
    const draw = (src) => {
      const shown = src ? list.filter((i) => i.src === src) : list;
      if (!shown.length) {
        body.innerHTML = `<div class="empty"><strong>Nothing here right now.</strong>This section's feeds didn't send stories in the latest edition. They are checked again every ${esc(DATA.site.refreshHours)} hours. <a href="#sources" style="border-bottom:2px solid var(--rouge)">See feed health</a></div>`;
        return;
      }
      const lead = firstWithPhoto(shown) || shown[0];
      const rest = shown.filter((i) => i !== lead);
      const side = rest.slice(0, 2);
      const more = rest.slice(2);
      body.innerHTML = `<div class="lead"><div class="lead-main">${card(lead, { cls: 'lead-main-card' })}</div>
        <div class="lead-side">${side.map((i) => card(i, { summary: false })).join('')}</div></div>
        <div class="grid">${more.map((i) => card(i)).join('')}</div>`;
    };
    draw('');
    $$('.chip', view).forEach((b) => b.addEventListener('click', () => {
      $$('.chip', view).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      draw(b.dataset.src);
    }));
  }

  // ---------- sources ----------
  function renderSources() {
    setPage('sources', 'Sources');
    const h = DATA.health;
    const ok = h.filter((x) => x.ok).length;
    const groups = [...DATA.categories.map((c) => [c.slug, c.name, c.color]), ['podcasts', 'Podcasts', '#3a1840']];
    const status = (x) => (x.ok ? '<span class="status ok">Working</span>'
      : x.n ? '<span class="status warn">Showing last good copy</span>' : '<span class="status bad">Not responding</span>');
    view.innerHTML = `<div class="wrap">
      <header class="page-head"><h1>Sources and feed health</h1>
        <p class="lede">Every story on ${esc(DATA.site.name)} comes from a public feed a publisher chose to share. This page shows how each one did in the latest edition.</p>
        <div class="health-sum">
          <div><b>${ok} of ${h.length}</b>feeds working</div>
          <div><b>${DATA.stats.stories.toLocaleString('en-CA')}</b>stories in this edition</div>
          <div><b>${Math.round((DATA.stats.withPhotos / Math.max(1, DATA.stats.stories)) * 100)}%</b>with a photo</div>
          <div><b>${esc(new Date(DATA.generatedAt).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }))}</b>last refreshed, ${esc(new Date(DATA.generatedAt).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }))}</div>
        </div>
      </header>
      ${groups.map(([slug, name, color]) => {
        const rows = h.filter((x) => x.cat === slug);
        if (!rows.length) return '';
        return `<section class="src-group" style="--c:${esc(color)}"><h2>${esc(name)}</h2>
          <table class="src-table"><thead><tr><th>Publisher</th><th>Status</th><th class="num">Stories</th><th>Feed</th></tr></thead><tbody>
          ${rows.map((x) => `<tr><td class="c-name">${esc(x.name)}</td><td class="c-status">${status(x)}${x.error ? `<span class="err">${esc(x.error)}</span>` : ''}</td><td class="num">${x.n}</td><td class="c-feed"><a ${ext(x.url)}>${esc(new URL(x.url).hostname.replace(/^www\./, ''))}</a></td></tr>`).join('')}
          </tbody></table></section>`;
      }).join('')}
      <div class="band"></div>
    </div>`;
  }

  // ---------- about ----------
  function renderAbout() {
    setPage('about', 'About');
    const s = DATA.stats;
    view.innerHTML = `<div class="wrap">
      <header class="page-head"><h1>About ${esc(DATA.site.name)}</h1><p class="lede">Created by Sankul Suri</p></header>
      <div class="about band" style="padding-top:28px">
        <div class="about-text">
          <p>I'm Sankul Suri, a voracious reader and a lifelong knowledge seeker. I built ${esc(DATA.site.name)} so that the best free, public writing in the world sits on one platform, open to everyone.</p>
          <p>I hold an engineering degree in electronics and an MBA in marketing, and I have worked with multinational companies across the world. Engineering taught me how systems fit together. Marketing taught me what makes a person stop and read.</p>
          <p>By temperament I'm an enigmatic observer with an analytical bent of mind, and one question keeps drawing me back: how do people find what is worth their time? I first answered it by hand in 2017, when I built the content library for an audio and text platform from publishers' public RSS feeds, long before AI tools were part of everyday work.</p>
          <p>Since then I've spent almost five years in Canadian consumer lending. I started in underwriting and moved into fraud analysis, then quality assurance. Checking sources is second nature now, which is why this site has a public Sources page showing the health of every feed.</p>
          <p>${esc(DATA.site.name)} is that 2017 idea rebuilt with free tools. It costs nothing to run, asks nothing of its readers, and every story links back to the publisher who wrote it.</p>
        </div>
        <div>
          <h2 style="font-size:30px;margin-bottom:16px">How it works</h2>
          <ol class="flow">
            <li><b>${s.feeds} public feeds</b><span>RSS and Atom feeds that publishers and podcasters share openly, grouped into ${DATA.categories.length} sections.</span></li>
            <li><b>A robot wakes up every ${esc(DATA.site.refreshHours)} hours</b><span>GitHub Actions reads every feed, cleans the text and finds a photo for each story. This edition took ${s.buildSeconds} seconds.</span></li>
            <li><b>One edition file</b><span>${s.stories.toLocaleString('en-CA')} stories and ${DATA.podcasts.length} podcasts saved together. If a feed fails, its last good stories are kept.</span></li>
            <li><b>Published free</b><span>GitHub Pages serves the site. Your browser does the rest, including search and the podcast player.</span></li>
          </ol>
          <div class="cost"><b>$0</b><span>a month to run. No servers to rent and no paid plugins.</span></div>
        </div>
      </div>
    </div>`;
  }

  // ---------- search ----------
  const dlg = $('#search');
  const q = $('#q');
  let lastFocus = null;
  function openSearch(text = '') {
    lastFocus = document.activeElement;
    dlg.hidden = false; q.value = text; runSearch(); q.focus();
    document.documentElement.style.overflow = 'hidden';
  }
  function closeSearch() {
    dlg.hidden = true; document.documentElement.style.overflow = '';
    lastFocus?.focus?.();
  }
  function mark(text, words) {
    let out = esc(text);
    for (const w of words) out = out.replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'), '<mark>$1</mark>');
    return out;
  }
  function runSearch() {
    const box = $('#results');
    if (!DATA) { box.innerHTML = '<p class="hint">Still loading the edition.</p>'; return; }
    const words = q.value.trim().toLowerCase().split(/\s+/).filter((w) => w.length > 1).map((w) => esc(w));
    if (!words.length) { box.innerHTML = `<p class="hint">Search ${DATA.items.length.toLocaleString('en-CA')} stories and ${DATA.podcasts.length} podcasts by headline, summary or publisher.</p>`; return; }
    const raw = q.value.trim().toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    const hits = [];
    for (const i of DATA.items) {
      const hay = `${i.t} ${i.s || ''} ${i.src} ${CATS.get(i.cat)?.name || ''}`.toLowerCase();
      if (raw.every((w) => hay.includes(w))) hits.push({ ...i, score: raw.reduce((a, w) => a + (i.t.toLowerCase().includes(w) ? 2 : 1), 0) });
    }
    for (const p of DATA.podcasts) {
      p.eps.forEach((e, n) => {
        const hay = `${e.t} ${e.s || ''} ${p.name}`.toLowerCase();
        if (raw.every((w) => hay.includes(w))) hits.push({ pod: p, n, t: e.t, d: e.d, score: 1 });
      });
    }
    hits.sort((a, b) => b.score - a.score || (b.d || '').localeCompare(a.d || ''));
    box.innerHTML = hits.length
      ? `<p class="hint">${plural(hits.length, 'result', 'results')}</p>${hits.slice(0, 60).map((h) => (h.pod
        ? `<div class="hit"><a href="#podcasts" data-play-link="${esc(h.pod.id)}:${h.n}">${podArt(h.pod)}<div><div class="meta"><span class="cat">Podcast</span><span class="src">${esc(h.pod.name)}</span><time>${esc(ago(h.d))}</time></div><h3>${mark(h.t, words)}</h3></div></a></div>`
        : `<div class="hit"><a ${ext(h.u)}>${photo(h)}<div>${meta(h, true)}<h3>${mark(h.t, words)}</h3></div></a></div>`)).join('')}`
      : `<p class="hint">Nothing matches "${esc(q.value.trim())}". Try fewer or different words.</p>`;
  }
  $('#searchBtn').addEventListener('click', () => openSearch());
  $('#searchClose').addEventListener('click', closeSearch);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeSearch(); });
  q.addEventListener('input', runSearch);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !dlg.hidden) closeSearch();
    if (e.key === '/' && dlg.hidden && !/input|textarea/i.test(document.activeElement.tagName)) { e.preventDefault(); openSearch(); }
  });

  // ---------- player ----------
  const audio = $('#audio');
  const player = $('#player');
  const toggle = $('#plToggle');
  const seek = $('#plSeek');
  let current = null;
  let seeking = false;
  function syncButtons() {
    $$('[data-play]').forEach((b) => {
      const on = current && b.dataset.play === current && !audio.paused;
      b.classList.toggle('is-on', !!on);
      b.innerHTML = on ? '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>' : PLAY;
    });
    toggle.classList.toggle('paused', audio.paused);
    toggle.setAttribute('aria-label', audio.paused ? 'Play' : 'Pause');
  }
  async function play(key) {
    if (key === current) { audio.paused ? audio.play().catch(() => {}) : audio.pause(); return; }
    const [id, n] = key.split(':');
    const p = PODS.get(id); const e = p?.eps[+n];
    if (!e) return;
    current = key;
    audio.src = e.a;
    $('#plTitle').textContent = e.t;
    $('#plShow').textContent = p.name;
    const art = $('#plArt');
    if (p.art) { art.src = p.art; art.hidden = false; } else art.hidden = true;
    player.hidden = false; document.body.classList.add('has-player');
    seek.value = 0; $('#plTime').textContent = e.dur ? `0:00 / ${clock(e.dur)}` : '0:00';
    try { await audio.play(); } catch { /* the browser wants another tap */ }
    syncButtons();
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: e.t, artist: p.name, artwork: p.art ? [{ src: p.art, sizes: '512x512' }] : [] });
    }
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-play]');
    if (b) { e.preventDefault(); play(b.dataset.play); return; }
    const l = e.target.closest('[data-play-link]');
    if (l) { closeSearch(); play(l.dataset.playLink); }
  });
  toggle.addEventListener('click', () => (audio.paused ? audio.play().catch(() => {}) : audio.pause()));
  $('#plClose').addEventListener('click', () => { audio.pause(); player.hidden = true; current = null; document.body.classList.remove('has-player'); syncButtons(); });
  audio.addEventListener('play', syncButtons);
  audio.addEventListener('pause', syncButtons);
  audio.addEventListener('timeupdate', () => {
    if (seeking || !audio.duration) return;
    seek.value = Math.round((audio.currentTime / audio.duration) * 1000);
    $('#plTime').textContent = `${clock(audio.currentTime)} / ${clock(audio.duration)}`;
  });
  seek.addEventListener('input', () => { seeking = true; });
  seek.addEventListener('change', () => { if (audio.duration) audio.currentTime = (seek.value / 1000) * audio.duration; seeking = false; });

  // ---------- router ----------
  function route() {
    if (!DATA) return;
    const h = decodeURIComponent(location.hash.slice(1));
    markNav(CATS.has(h) || ['podcasts', 'sources', 'about'].includes(h) ? h : '');
    if (!h) renderHome();
    else if (h === 'podcasts') renderPodcasts();
    else if (h === 'sources') renderSources();
    else if (h === 'about') renderAbout();
    else if (CATS.has(h)) renderCategory(h);
    else { location.replace('#'); return; }
    if (h) { coverObserver?.disconnect(); document.body.classList.remove('past-cover'); }
    window.scrollTo(0, 0);
    syncButtons();
  }
  window.addEventListener('hashchange', route);

  // ---------- load ----------
  const embedded = window.__READIUM__;
  (embedded ? Promise.resolve(embedded) : fetch('data/latest.json', { cache: 'no-cache' }).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  })).then((data) => {
    DATA = data;
    for (const c of data.categories) { CATS.set(c.slug, c); BYCAT.set(c.slug, []); }
    for (const i of data.items) BYCAT.get(i.cat)?.push(i);
    for (const p of data.podcasts) PODS.set(p.id, p);
    $('#footStamp').textContent = `Refreshed every ${data.site.refreshHours} hours. Latest edition ${new Date(data.generatedAt).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}, with ${data.stats.working} of ${data.stats.feeds} feeds answering.`;
    buildNav();
    route();
  }).catch((err) => {
    $('#loadMsg').textContent = `The edition couldn't be loaded (${err.message}). Refresh the page to try again.`;
  });
}
