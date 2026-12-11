{
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const view = $('#view');
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

  let DATA = null;
  const CATS = new Map();
  const PODS = new Map();

  // Data is split: index.json first, then each section's stories only when opened.
  const loaded = new Map();
  function load(path) {
    if (!loaded.has(path)) {
      loaded.set(path, fetch(`data/${path}`, { cache: 'no-cache' }).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      }).catch((e) => { loaded.delete(path); throw e; }));
    }
    return loaded.get(path);
  }
  const section = (slug) => load(`s/${slug}.json`).then((d) => d.items || []);
  async function allPodcasts() {
    const d = await load('podcasts.json');
    for (const p of d.podcasts) PODS.set(p.id, p);
    return d.podcasts;
  }
  let routeId = 0; // ignores slow answers for a page the reader already left
  const loadingHtml = '<p class="loading-line">Loading stories</p>';
  const failHtml = (e) => `<div class="empty"><strong>That didn't load.</strong>${esc(e.message)}. Check your connection and refresh the page.</div>`;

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
  const PAGE_STEP = 40;
  const plural = (n, one, many) => `${n.toLocaleString('en-CA')} ${n === 1 ? one : many}`;

  // Photos are the publisher's own feed image, loaded from the publisher as an
  // ordinary request. If one fails or the publisher blocks it, a typeset cover shows.
  // A photo that won't load (the publisher blocked or lost it) is swapped for
  // the section's stock photo; if there is none, the typeset cover shows.
  // A stock photo is never shown twice on one page: if the fallback is already
  // on the page, a story card turns into a text card instead.
  window.rdImg = (img) => {
    const box = img.closest('.ph');
    const fb = img.getAttribute('data-fb');
    const onPage = fb && [...document.querySelectorAll('#view img')].some((x) => x !== img && x.getAttribute('src') === fb);
    if (fb && !onPage) {
      img.removeAttribute('data-fb');
      img.removeAttribute('onload');
      box?.classList.remove('ph-fit');
      img.src = fb;
      if (box && !box.querySelector('.ph-stock')) box.insertAdjacentHTML('beforeend', '<span class="ph-stock">Stock photo</span>');
      return;
    }
    const card = img.closest('.card');
    if (card && box) {
      const color = box.style.getPropertyValue('--c');
      box.remove();
      card.classList.add('card-text');
      if (color) card.style.setProperty('--c', color);
      return;
    }
    box?.classList.add('ph-none');
    box?.querySelector('.ph-stock')?.remove();
    img.remove();
  };
  // A feed photo of an odd shape (a banner, a wide screenshot, a tall portrait),
  // or one much smaller than a large frame, is shown whole on a blurred copy of
  // itself. Ordinary photos fill their frame as usual.
  window.rdFit = (img) => {
    const box = img.parentElement;
    if (!box || !img.naturalWidth || !box.clientWidth) return;
    const ratio = img.naturalWidth / img.naturalHeight;
    const odd = ratio > 2.2 || ratio < 0.72;
    const small = box.clientWidth > 160 && img.naturalWidth < box.clientWidth * 0.6;
    if (odd || small) {
      box.style.setProperty('--bg', `url(${JSON.stringify(img.currentSrc || img.src)})`);
      box.classList.add('ph-fit');
    }
  };
  // eager: the photo is the first thing on screen, so it loads first.
  function photo(item, cls = '', label, eager = false) {
    const load = eager ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
    const color = item.color || CATS.get(item.cat)?.color || '#3a1840';
    let img = '';
    if (item.img && item.st) {
      // Stock photos are Readium's own copies, in two sizes.
      img = `<img src="${esc(item.img)}"${item.sm ? ` srcset="${esc(item.sm)} 480w, ${esc(item.img)} 1080w" sizes="(max-width: 700px) 60vw, 50vw"` : ''} alt="" ${load} decoding="async" onerror="rdImg(this)"><span class="ph-stock" title="${esc(item.cr ? `Photo by ${item.cr} on Pixabay` : 'Pixabay')}">Stock photo</span>`;
    } else if (item.img) {
      img = `<img src="${esc(item.img)}"${item.fb ? ` data-fb="${esc(item.fb)}"` : ''} alt="" ${load} decoding="async" onload="rdFit(this)" onerror="rdImg(this)">`;
    }
    return `<div class="ph ${item.img ? '' : 'ph-none'} ${cls}" style="--c:${esc(color)}"><span class="ph-src" aria-hidden="true">${esc(label || item.src)}</span>${img}</div>`;
  }
  // The writer's name, unless the feed only repeats the publisher's name.
  const byline = (item) => {
    const by = (item.by || '').trim();
    const src = (item.src || '').toLowerCase();
    return by && !src.includes(by.toLowerCase()) ? by : '';
  };
  function meta(item, withCat) {
    const c = CATS.get(item.cat);
    const by = byline(item);
    return `<div class="meta">${withCat && c ? `<span class="cat" style="--c:${esc(c.color)}">${esc(c.name)}</span>` : ''}<span class="src">${esc(item.src)}</span>${by ? `<span class="by">By ${esc(by)}</span>` : ''}<time datetime="${esc(item.d || '')}">${esc(ago(item.d))}</time>${item.stale ? '<span class="stale">From the last good copy</span>' : ''}</div>`;
  }
  function card(item, { withCat = false, summary = true, cls = '', eager = false } = {}) {
    // A story with no photo at all is set as a text card in its section's colour.
    if (!item.img) {
      const color = CATS.get(item.cat)?.color || '#3a1840';
      return `<article class="card card-text ${cls}" style="--c:${esc(color)}"><a ${ext(item.u)}>${meta(item, withCat)}<h3>${esc(item.t)}</h3>${item.s ? `<p>${esc(item.s)}</p>` : ''}</a></article>`;
    }
    return `<article class="card ${cls}"><a ${ext(item.u)}>${photo(item, '', '', eager)}${meta(item, withCat)}<h3>${esc(item.t)}</h3>${summary && item.s ? `<p>${esc(item.s)}</p>` : ''}</a></article>`;
  }
  // The big lead slot: a wide real photo, then a real photo of unknown size,
  // then a stock photo, then any story. Stories marked nb come from feeds whose
  // photos are mostly screenshots, so they never lead with their own photo.
  const pickLead = (list) => list.find((i) => i.img && !i.st && !i.nb && i.w >= 600)
    || list.find((i) => i.img && !i.st && !i.nb && !i.w)
    || list.find((i) => i.img) || list[0];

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
    h = h.split('/')[0];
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
  function tile(href, name, cover, count, color, line) {
    const item = cover ? { ...cover } : { src: name };
    const ph = photo({ ...item, cat: null, color }, '', ' ')
      .replace(/<\/div>$/, `<span class="tile-name">${esc(name)}<span class="tile-count">${esc(count)}</span></span></div>`);
    return `<article class="tile"><a href="#${esc(href)}">${ph}${line && cover ? `<p class="tile-line">${esc(cover.t)}</p>` : ''}</a></article>`;
  }
  const countLabel = (x) => (x.fresh ? `${x.fresh} new today` : plural(x.count, 'story', 'stories'));

  function renderHome() {
    setPage('home', '', true);
    const { hero, lines, latest } = DATA.home;
    if (!hero) { view.innerHTML = '<div class="wrap empty"><strong>No stories yet.</strong>The first edition is still being gathered.</div>'; return; }
    const hc = CATS.get(hero.cat);
    const when = new Date(DATA.generatedAt);
    const issue = `${when.toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' })} edition, updated ${ago(DATA.generatedAt).toLowerCase()}`;
    const lineHtml = (i) => {
      const c = CATS.get(i.cat);
      return `<li><a ${ext(i.u)}><span class="cl-cat" style="--c:${esc(c.color)}">${esc(c.name)}</span><strong>${esc(i.t)}</strong></a></li>`;
    };
    const cities = CATS.get('cities');
    const cityTiles = (cities?.subs || []).filter((x) => x.count)
      .map((x) => tile(`cities/${x.slug}`, x.name, x.cover, countLabel(x), cities.color, false)).join('');
    const tiles = DATA.categories.filter((c) => c.slug !== 'cities' && c.count)
      .map((c) => tile(c.slug, c.name, c.cover, countLabel(c), c.color, true)).join('');

    view.innerHTML = `
      <section class="cover" aria-label="Cover story">
        <div class="cover-ph">${photo(hero, '', hc?.name, true)}</div>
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
            <span class="cover-by">${byline(hero) ? `By ${esc(byline(hero))}, ` : ''}${esc(hero.src)}, ${esc(ago(hero.d).toLowerCase())}</span>
          </a>
          <ul class="cover-lines">${lines.map(lineHtml).join('')}</ul>
        </div>
      </section>
      <div class="lines-mobile wrap"><ul>${lines.map(lineHtml).join('')}</ul></div>

      <section class="band"><div class="wrap">
        <div class="band-head"><div><h2>Latest from every corner</h2><p>The newest story from each section, as of this edition.</p></div></div>
        <div class="grid">${latest.map((i) => card(i, { withCat: true })).join('')}</div>
      </div></section>

      ${cityTiles ? `<section class="band" style="padding-top:0"><div class="wrap">
        <div class="band-head"><div><h2>Cities</h2><p>Local news, food and culture from ${plural(cities.subs.length, 'city', 'cities')}.</p></div><a class="more" href="#cities">All city news</a></div>
        <div class="rack city-rack">${cityTiles}</div>
      </div></section>` : ''}

      <section class="band" style="padding-top:0"><div class="wrap">
        <div class="band-head"><div><h2>Browse the rack</h2><p>${plural(DATA.stats.sections, 'section', 'sections')} and ${DATA.stats.subsections} sub-sections, from world news to beekeeping. Pick a cover.</p></div><a class="more" href="#sources">See all ${DATA.stats.feeds} sources</a></div>
        <div class="rack">${tiles}</div>
      </div></section>

      ${podShelf(DATA.podcasts, 'Listen', 'Fresh episodes from public podcast feeds. They stream from each show’s own host.')}
    `;
    watchCover();
  }

  // ---------- podcasts ----------
  const PLAY = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
  function podArt(p) {
    return `<div class="ph ${p.art ? '' : 'ph-none'}" style="--c:${esc(CATS.get(p.cat)?.color || '#3a1840')};aspect-ratio:1;border-radius:6px"><span class="ph-src" aria-hidden="true">${esc(p.name)}</span>${p.art ? `<img src="${esc(p.art)}" alt="" loading="lazy" onerror="rdImg(this)">` : ''}</div>`;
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
    const id = routeId;
    view.innerHTML = `<div class="wrap">
      <header class="page-head"><h1>Podcasts</h1>
        <p class="lede">${plural(DATA.podcasts.length, 'show', 'shows')} with their newest episodes. Press play and keep reading; the player stays with you.</p></header>
      <div class="shows band" style="padding-top:24px" id="shows">${loadingHtml}</div>
    </div>`;
    allPodcasts().then((list) => {
      if (id !== routeId) return;
      $('#shows').innerHTML = list.map((p, n) => showBlock(p, n === 0)).join('') || '<p class="empty">No podcast feeds answered this time. They will be checked again soon.</p>';
      syncButtons();
    }).catch((e) => { if (id === routeId) $('#shows').innerHTML = failHtml(e); });
  }

  // ---------- section page ----------
  function renderCategory(slug, subSlug) {
    const c = CATS.get(slug);
    const sub = c.subs?.find((x) => x.slug === subSlug) || null;
    const id = routeId;
    setPage('section', sub ? `${sub.name}, ${c.name}` : c.name);
    const counts = sub || c;
    const tabs = c.subs?.length ? `<nav class="subtabs" aria-label="${esc(c.name)} sub-sections">
        <a href="#${esc(slug)}"${sub ? '' : ' aria-current="page"'}>All</a>
        ${c.subs.map((x) => `<a href="#${esc(slug)}/${esc(x.slug)}"${sub === x ? ' aria-current="page"' : ''}>${esc(x.name)}</a>`).join('')}
      </nav>` : '';
    view.innerHTML = `
      <section class="sec-head" style="--c:${esc(c.color)}"><div class="wrap">
        ${sub ? `<p class="crumb"><a href="#${esc(slug)}">${esc(c.name)}</a></p>` : ''}
        <h1>${esc(sub ? sub.name : c.name)}</h1>
        ${sub ? '' : `<p class="blurb">${esc(c.blurb)}</p>`}
        <p class="count">${plural(counts.count, 'story', 'stories')}, updated ${esc(ago(DATA.generatedAt).toLowerCase())}</p>
        ${tabs}
        <div class="chips" role="group" aria-label="Filter by publisher" id="chips"></div>
      </div></section>
      <section class="band"><div class="wrap" id="secBody">${loadingHtml}</div></section>
      <div id="secPods"></div>
    `;
    $('.subtabs [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    const body = $('#secBody');
    section(slug).then((all) => {
      if (id !== routeId) return;
      const list = sub ? all.filter((i) => i.sub === sub.slug) : all;
      const sources = [...new Set(list.map((i) => i.src))];
      const chips = $('#chips');
      if (sources.length > 1) {
        chips.innerHTML = `<button class="chip" aria-pressed="true" data-src="">All</button>${sources.map((s) => `<button class="chip" aria-pressed="false" data-src="${esc(s)}">${esc(s)}</button>`).join('')}`;
      }
      const draw = (src) => {
        const shown = src ? list.filter((i) => i.src === src) : list;
        if (!shown.length) {
          body.innerHTML = `<div class="empty"><strong>Nothing here right now.</strong>These feeds didn't send stories in the latest edition. They are checked again every ${esc(DATA.site.refreshHours)} hours. <a href="#sources" style="border-bottom:2px solid var(--rouge)">See feed health</a></div>`;
          return;
        }
        const lead = pickLead(shown);
        const rest = shown.filter((i) => i !== lead);
        const more = rest.slice(2);
        // Long pages draw 40 stories at a time, so phones are not asked to lay
        // out 180 cards at once.
        let drawn = Math.min(PAGE_STEP, more.length);
        const moreBtn = () => drawn < more.length
          ? `<div class="more-wrap"><button class="more-btn" type="button">Show more stories <span>(${plural(more.length - drawn, 'more', 'more')})</span></button></div>` : '';
        body.innerHTML = `<div class="lead"><div class="lead-main">${card(lead, { cls: 'lead-main-card', eager: true })}</div>
          <div class="lead-side">${rest.slice(0, 2).map((i) => card(i, { summary: false })).join('')}</div></div>
          <div class="grid">${more.slice(0, drawn).map((i) => card(i)).join('')}</div>${moreBtn()}`;
        // One handler per draw (a publisher chip redraws the page and replaces it).
        body.onclick = (e) => {
          const btn = e.target.closest('.more-btn');
          if (!btn) return;
          const next = more.slice(drawn, drawn + PAGE_STEP);
          drawn += next.length;
          $('.grid', body).insertAdjacentHTML('beforeend', next.map((i) => card(i)).join(''));
          const wrap = btn.closest('.more-wrap');
          if (drawn < more.length) btn.querySelector('span').textContent = `(${plural(more.length - drawn, 'more', 'more')})`;
          else wrap.remove();
        };
      };
      draw('');
      $$('.chip', chips).forEach((b) => b.addEventListener('click', () => {
        $$('.chip', chips).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        draw(b.dataset.src);
      }));
    }).catch((e) => { if (id === routeId) body.innerHTML = failHtml(e); });

    if (!sub && DATA.podcasts.some((p) => p.cat === slug)) {
      allPodcasts().then((list) => {
        if (id !== routeId) return;
        const pods = list.filter((p) => p.cat === slug);
        $('#secPods').innerHTML = `<section class="band" style="padding-top:0"><div class="wrap"><div class="band-head"><div><h2>Listen</h2><p>Podcasts about ${esc(c.name.toLowerCase())}.</p></div></div><div class="shows">${pods.map((p) => showBlock(p)).join('')}</div></div></section>`;
        syncButtons();
      }).catch(() => {});
    }
  }

  // ---------- sources ----------
  function renderSources() {
    setPage('sources', 'Sources');
    const id = routeId;
    const st = DATA.stats;
    view.innerHTML = `<div class="wrap">
      <header class="page-head"><h1>Sources and feed health</h1>
        <p class="lede">Every story on ${esc(DATA.site.name)} comes from a public feed a publisher chose to share. This page shows how each one did in the latest edition.</p>
        <div class="health-sum">
          <div><b>${st.working} of ${st.feeds}</b>feeds working</div>
          <div><b>${st.stories.toLocaleString('en-CA')}</b>stories in this edition</div>
          <div><b>${Math.round((st.withPhotos / Math.max(1, st.stories)) * 100)}%</b>with a photo</div>
          <div><b>${esc(new Date(DATA.generatedAt).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }))}</b>last refreshed, ${esc(new Date(DATA.generatedAt).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }))}</div>
        </div>
      </header>
      <div id="srcBody">${loadingHtml}</div>
      <div class="band"></div>
    </div>`;
    const status = (x) => (x.ok ? '<span class="status ok">Working</span>'
      : x.n ? '<span class="status warn">Showing last good copy</span>' : '<span class="status bad">Not responding</span>');
    const table = (rows) => `<table class="src-table"><thead><tr><th>Publisher</th><th>Status</th><th class="num">Stories</th><th>Feed</th></tr></thead><tbody>
      ${rows.map((x) => `<tr><td class="c-name">${esc(x.name)}</td><td class="c-status">${status(x)}${x.error ? `<span class="err">${esc(x.error)}</span>` : ''}</td><td class="num">${x.n}</td><td class="c-feed"><a ${ext(x.url)}>${esc(new URL(x.url).hostname.replace(/^www\./, ''))}</a></td></tr>`).join('')}
      </tbody></table>`;
    load('health.json').then(({ health }) => {
      if (id !== routeId) return;
      const groups = [...DATA.categories, { slug: 'podcasts', name: 'Podcasts', color: '#3a1840', subs: [] }];
      $('#srcBody').innerHTML = groups.map((c) => {
        const rows = health.filter((x) => x.cat === c.slug);
        if (!rows.length) return '';
        const parts = c.subs?.length
          ? [rows.filter((x) => !x.sub), ...c.subs.map((sb) => rows.filter((x) => x.sub === sb.slug))]
            .map((r, n) => (r.length ? `${n ? `<h3 class="src-sub">${esc(c.subs[n - 1].name)}</h3>` : ''}${table(r)}` : '')).join('')
          : table(rows);
        return `<section class="src-group" style="--c:${esc(c.color)}"><h2>${esc(c.name)}</h2>${parts}</section>`;
      }).join('');
    }).catch((e) => { if (id === routeId) $('#srcBody').innerHTML = failHtml(e); });
  }

  // ---------- about ----------
  function renderAbout() {
    setPage('about', 'About');
    const mail = ['surisankul7', 'gmail.com'].join('@'); // kept out of plain HTML to slow down spam bots
    view.innerHTML = `<div class="wrap">
      <header class="page-head"><h1>About ${esc(DATA.site.name)}</h1><p class="lede">Created by Sankul Suri</p></header>
      <div class="about band" style="padding-top:28px">
        <div class="about-text">
          <p>I'm Sankul Suri, an aspiring Canadian writer, an insatiably curious mind with an analytical bent, and a keen observer of the world around me. I'm fascinated by human behaviour, by ideas that question conventional thinking, and by stories that help explain how the world works.</p>
          <p>I hold an engineering degree in electronics and an MBA in marketing. Earlier in my career I held management roles at multinational organizations in customer success, client retention and pre-sales, where I also coached the teams around me.</p>
          <p>Since moving to Canada in 2021, I have made a name for myself in consumer lending through my work in fraud and quality assurance. I started out as an underwriter and was promoted to fraud analyst. Today I audit fraud and underwriting files on the quality assurance team. Each move sharpened my ability to scrutinize evidence and spot the patterns other people miss.</p>
          <p>That instinct for verification carries into ${esc(DATA.site.name)}. Its public Sources page lets anyone check the status of every content feed. The idea itself goes back to 2017, when I built a content library for an audio and text platform from public RSS feeds and worked with engineers to automate it through Zapier and AWS. ${esc(DATA.site.name)} is that idea reimagined for a new era.</p>
          <p>Its principle is simple: make exceptional publicly available content easier to discover, and lead every reader back to the original publisher and the voices behind the words.</p>
        </div>
        <aside class="contact" aria-label="Contact">
          <h2>Let's collaborate</h2>
          <p>For partnerships, new sections, publisher questions or a conversation about ${esc(DATA.site.name)}, get in touch.</p>
          <a class="contact-row" href="mailto:${mail}"><span>Email</span><b>${mail}</b></a>
        </aside>
        </div>
      </div>
    </div>`;
  }

  // ---------- search ----------
  const dlg = $('#search');
  const q = $('#q');
  let lastFocus = null;
  let SEARCH = null;
  function openSearch(text = '') {
    lastFocus = document.activeElement;
    dlg.hidden = false; q.value = text; runSearch(); q.focus();
    document.documentElement.style.overflow = 'hidden';
    if (!SEARCH) {
      Promise.all([load('search.json'), allPodcasts()]).then(([items]) => { SEARCH = items; runSearch(); })
        .catch((e) => { $('#results').innerHTML = `<p class="hint">Search couldn't load (${esc(e.message)}).</p>`; });
    }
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
    if (!DATA || !SEARCH) { box.innerHTML = '<p class="hint">Loading the search index</p>'; return; }
    const words = q.value.trim().toLowerCase().split(/\s+/).filter((w) => w.length > 1).map((w) => esc(w));
    if (!words.length) { box.innerHTML = `<p class="hint">Search ${SEARCH.length.toLocaleString('en-CA')} stories and ${DATA.podcasts.length} podcasts by headline, summary or publisher.</p>`; return; }
    const raw = q.value.trim().toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    const hits = [];
    for (const i of SEARCH) {
      const c = CATS.get(i.cat);
      const hay = `${i.t} ${i.src} ${c?.name || ''} ${c?.subs?.find((x) => x.slug === i.sub)?.name || ''}`.toLowerCase();
      if (raw.every((w) => hay.includes(w))) hits.push({ ...i, score: raw.reduce((a, w) => a + (i.t.toLowerCase().includes(w) ? 2 : 1), 0) });
    }
    for (const p of PODS.values()) {
      p.eps.forEach((e, n) => {
        const hay = `${e.t} ${e.s || ''} ${p.name}`.toLowerCase();
        if (raw.every((w) => hay.includes(w))) hits.push({ pod: p, n, t: e.t, d: e.d, score: 1 });
      });
    }
    hits.sort((a, b) => b.score - a.score || (b.d || '').localeCompare(a.d || ''));
    box.innerHTML = hits.length
      ? `<p class="hint">${plural(hits.length, 'result', 'results')}</p>${hits.slice(0, 60).map((h) => (h.pod
        ? `<div class="hit"><a href="#podcasts" data-play-link="${esc(h.pod.id)}:${h.n}">${podArt(h.pod)}<div><div class="meta"><span class="cat">Podcast</span><span class="src">${esc(h.pod.name)}</span><time>${esc(ago(h.d))}</time></div><h3>${mark(h.t, words)}</h3></div></a></div>`
        : `<div class="hit hit-text"><a ${ext(h.u)}><div>${meta(h, true)}<h3>${mark(h.t, words)}</h3></div></a></div>`)).join('')}`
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
    routeId++;
    const h = decodeURIComponent(location.hash.slice(1));
    const [top, sub] = h.split('/');
    markNav(CATS.has(top) || ['podcasts', 'sources', 'about'].includes(top) ? top : '');
    if (!h) renderHome();
    else if (h === 'podcasts') renderPodcasts();
    else if (h === 'sources') renderSources();
    else if (h === 'about') renderAbout();
    else if (CATS.has(top) && (!sub || CATS.get(top).subs?.some((x) => x.slug === sub))) renderCategory(top, sub);
    else { location.replace('#'); return; }
    if (h) { coverObserver?.disconnect(); document.body.classList.remove('past-cover'); }
    window.scrollTo(0, 0);
    syncButtons();
  }
  window.addEventListener('hashchange', route);

  // ---------- load ----------
  load('index.json').then((data) => {
    DATA = data;
    for (const c of data.categories) CATS.set(c.slug, c);
    for (const p of data.podcasts) PODS.set(p.id, p);
    $('#footStamp').textContent = `Refreshed every ${data.site.refreshHours} hours. Latest edition ${new Date(data.generatedAt).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}, with ${data.stats.working} of ${data.stats.feeds} feeds answering.`;
    buildNav();
    route();
  }).catch((err) => {
    $('#loadMsg').textContent = `The edition couldn't be loaded (${err.message}). Refresh the page to try again.`;
  });
}
