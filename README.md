# Readium

A free magazine built entirely from public feeds, created by Sankul Suri. Readium reads 250 RSS and Atom feeds and 15 podcast feeds, sorts them into 36 sections and 36 sub-sections (from world news, Bollywood and eleven city pages to beekeeping and paranormal research), shows the photo and writer's name each publisher includes in its feed (with a labelled stock photo from Pixabay when a feed has none), and republishes itself every 3 hours.

It has no server, no database and no monthly bill.

**Live site:** https://sanks8891.github.io/Readium/

## How it works

```mermaid
flowchart LR
  A[265 public feeds<br/>news, magazines, blogs, podcasts] --> B[GitHub Actions<br/>every 3 hours]
  B --> C[Clean text, keep feed photos<br/>and bylines, drop duplicates,<br/>check health]
  C --> D[Edition files<br/>a small index plus one file per section]
  D --> E[GitHub Pages<br/>free hosting]
  E --> F[Your browser<br/>search, sections, podcast player]
```

1. **Collect.** `scripts/build.mjs` downloads every feed listed in `feeds.json`, ten at a time.
2. **Clean.** `scripts/lib/parse.mjs` understands RSS 2.0, Atom and RDF. It strips HTML and boilerplate, fixes dates and time zones, and trims summaries to a couple of sentences.
3. **Photos.** If the publisher put more than one size of image in a feed item, Readium picks the smallest that is still 800 pixels wide (or the largest, if none is), and shows it exactly as offered, loaded from the publisher's own server. It never asks for a bigger copy and never opens the article page to look for one. A feed photo that doesn't fit its frame (a screenshot, a small picture) is shown whole on a blurred copy of itself instead of being cropped. A story with no feed photo, or one narrower than 400 pixels, gets a stock photo from its section's set in `web/stock/`, marked "Stock photo". Each section's set is handed out in order, so no photo repeats on a page; if a set runs out, the story shows as a text card. Feeds whose photos are mostly screenshots or charts can be marked `"bigPhotos": false` in `feeds.json`; their stories still show their photo in the grid but never take a big lead or cover slot. The writer's name is shown whenever the feed includes it.
4. **Stock photos.** `scripts/stock.mjs` fills each section's set from [Pixabay](https://pixabay.com/) using the search words in `stock.json`, skipping photos of people, illustrations and AI images. It downloads each photo once and keeps resized copies in `web/stock/`, because Pixabay doesn't allow permanent hotlinking. Run it from the **Stock photos** workflow; it needs a `PIXABAY_API_KEY` repository secret and only fetches what a section is missing.
5. **Stay up when feeds fail.** Each run loads the previous edition. A feed that times out or blocks the robot keeps its last good stories (up to 14 days old) instead of leaving a hole, and the run refuses to publish if fewer than 30% of feeds answer.
6. **Stay fast.** The cover photo and each section's lead photo load first, every other photo loads as you scroll, and long sections show 40 stories at a time with a **Show more stories** button.
7. **Publish.** The workflow uploads `_site/` to GitHub Pages. A second workflow makes one small commit a month so GitHub never pauses the schedule.

## What's on the site

- **Cover:** the home page is a fresh magazine cover each edition, with the lead story and three cover lines.
- **The rack:** every section shown as a cover, with its newest photo.
- **Section pages:** a lead story, a grid of the rest, sub-section tabs (for example Sports: Hockey, Soccer, Cricket) and filters by publisher.
- **Cities:** Toronto, New York City, London, Paris, Delhi, Mumbai, Tokyo, Sydney, Rio de Janeiro, Casablanca and Islamabad, each with its own page.
- **Fast on phones:** the home page loads a small index; each section's stories load only when someone opens it.
- **Podcasts:** 15 shows with a player that keeps playing while you browse. Audio streams from each show's own host, so Readium stores nothing.
- **Search:** instant, in the browser, across every story and episode. Press `/` to open it.
- **Sources and feed health:** every feed, whether it answered this run, and how many stories it sent.
- Works on phones, follows the device's dark mode, and respects reduced-motion settings.

## Run it yourself

Requires Node 20 or newer.

```bash
npm ci
npm test          # parser and stock-photo tests
npm run build     # reads every live feed and writes _site/
npm run serve     # open http://localhost:8080
```

## Add or remove a feed

Edit `feeds.json`, commit, and the site rebuilds within a few minutes:

```json
{ "name": "Publisher name", "url": "https://example.com/feed/" }
```

Podcasts go in the `podcasts` list with a `cat` matching a section slug.

## Cost

| Piece | Service | Price |
| --- | --- | --- |
| Scheduled refresh | GitHub Actions (public repo) | Free |
| Hosting and HTTPS | GitHub Pages | Free |
| Fonts | Google Fonts | Free |
| Feeds and podcast audio | Publishers' own public feeds | Free |

A custom domain is optional and costs roughly US$8 to $12 a year for a `.ca`.

## Respecting publishers' work

Readium shows only what publishers put in their public feeds: the headline, a summary trimmed to 200 characters, the feed's own photo and the writer's name when the feed gives one. Every story links to the original article, so readers finish it on the publisher's site. Photos load from the publisher's server exactly as the feed offers them, and Readium never visits article pages. Stock photos come from Pixabay under the [Pixabay Content License](https://pixabay.com/service/license-summary/), are labelled "Stock photo", and never show people. Podcasts play from each show's own host, so the show's ads and download counts stay with the show. Readium is free and carries no ads. To remove a source, delete it from `feeds.json`.

## Project layout

```
feeds.json                 sections, feeds and podcasts
scripts/build.mjs          fetch, clean, write the edition
scripts/lib/parse.mjs      feed parsing and photo rules (pure functions)
scripts/lib/stock.mjs      handing out stock photos (pure functions)
scripts/stock.mjs          fills the stock photo sets from Pixabay
stock.json                 Pixabay search words for each section
web/stock/                 the stock photos and library.json
test/                      tests and sample feeds
web/                       the site: index.html, assets/app.css, assets/app.js
.github/workflows/         publish every 3 hours, monthly keepalive
```
