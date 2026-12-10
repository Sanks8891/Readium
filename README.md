# Readium

A free magazine built entirely from public feeds, created by Sankul Suri. Readium reads 232 RSS and Atom feeds and 16 podcast feeds, sorts them into 36 sections and 31 sub-sections (from world news, Bollywood and six city pages to beekeeping and paranormal research), finds a photo for every story, and republishes itself every 3 hours.

It has no server, no database and no monthly bill.

**Live site:** https://sanks8891.github.io/Readium/

## How it works

```mermaid
flowchart LR
  A[248 public feeds<br/>news, magazines, blogs, podcasts] --> B[GitHub Actions<br/>every 3 hours]
  B --> C[Clean text, find photos,<br/>drop duplicates, check health]
  C --> D[Edition files<br/>a small index plus one file per section]
  D --> E[GitHub Pages<br/>free hosting]
  E --> F[Your browser<br/>search, sections, podcast player]
```

1. **Collect.** `scripts/build.mjs` downloads every feed listed in `feeds.json`, ten at a time.
2. **Clean.** `scripts/lib/parse.mjs` understands RSS 2.0, Atom and RDF. It strips HTML and boilerplate, fixes dates and time zones, and trims summaries to a couple of sentences.
3. **Find photos.** It takes the largest image a feed offers, asks publisher image servers (BBC, Guardian, Condé Nast, WordPress) for a sharper size when it can, and reads the article's share image when the feed has none. If a bigger guess fails in the browser, the page falls back to the original, then to a typeset cover in the section's colour.
4. **Stay up when feeds fail.** Each run loads the previous edition. A feed that times out or blocks the robot keeps its last good stories (up to 14 days old) instead of leaving a hole, and the run refuses to publish if fewer than 30% of feeds answer.
5. **Publish.** The workflow uploads `_site/` to GitHub Pages. A second workflow makes one small commit a month so GitHub never pauses the schedule.

## What's on the site

- **Cover:** the home page is a fresh magazine cover each edition, with the lead story and three cover lines.
- **The rack:** every section shown as a cover, with its newest photo.
- **Section pages:** a lead story, a grid of the rest, sub-section tabs (for example Sports: Hockey, Soccer, Cricket) and filters by publisher.
- **Cities:** Toronto, New York City, London, Paris, Delhi and Mumbai, each with its own page.
- **Fast on phones:** the home page loads a small index; each section's stories load only when someone opens it.
- **Podcasts:** 15 shows with a player that keeps playing while you browse. Audio streams from each show's own host, so Readium stores nothing.
- **Search:** instant, in the browser, across every story and episode. Press `/` to open it.
- **Sources and feed health:** every feed, whether it answered this run, and how many stories it sent.
- Works on phones, follows the device's dark mode, and respects reduced-motion settings.

## Run it yourself

Requires Node 20 or newer.

```bash
npm ci
npm test          # parser tests for RSS, Atom, RDF, podcasts and photo rules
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

## Fair use of publishers' work

Readium shows only what publishers put in their public feeds (headline, short summary and feed photo) and links every story to the original article. Podcasts play from the publisher's own audio files. To remove a source, delete it from `feeds.json`.

## Project layout

```
feeds.json                 sections, feeds and podcasts
scripts/build.mjs          fetch, enrich, write the edition
scripts/lib/parse.mjs      feed parsing and photo rules (pure functions)
test/                      tests and sample feeds
web/                       the site: index.html, assets/app.css, assets/app.js
.github/workflows/         publish every 3 hours, monthly keepalive
```
