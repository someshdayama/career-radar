# Career Radar

[![CI](https://github.com/someshdayama/career-radar/actions/workflows/ci.yml/badge.svg)](https://github.com/someshdayama/career-radar/actions/workflows/ci.yml)

**A live job-search dashboard that streams listings from company career sites and remote job boards as they arrive.**

**Live:** <https://career-radar-smoky.vercel.app>

## What it does

- Pulls from 12 sources in parallel: Microsoft, Google, Amazon, Apple and NVIDIA career sites, plus LinkedIn, Arbeitnow, Remotive, RemoteOK, Jobicy, HN Jobs and We Work Remotely.
- Results stream to the browser over Server-Sent Events, so cards appear as each source finishes instead of waiting for the slowest one.
- Filter by IT role, location (all / remote / India), and posting date; sort by title or company.
- Save jobs in `localStorage` as full snapshots, so bookmarks survive a refresh and jobs dropping out of the live set.
- In-memory server cache (15 minutes) with stampede protection: a cache hit streams immediately; concurrent requests share one scrape.

## Tech stack

- Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4
- Cheerio for HTML job boards; Puppeteer + `@sparticuz/chromium` (one shared browser) for the JavaScript career sites
- Vitest + Testing Library (45 tests)
- GitHub Actions: typecheck, lint, test, build
- Hosted on Vercel

## Architecture

```
src/
├── app/page.jsx                 dashboard (filters, saved jobs, SSE client)
├── app/api/jobs/stream          SSE: cache hit, or scrape all sources in parallel
├── app/api/jobs/resolve-apply   resolve apply URLs
├── lib/scrapers/                one module per source, plus a registry
├── lib/browser-manager.js       shared Chromium for the career-site scrapers
├── lib/cache.js                 15-minute in-memory cache
├── lib/classification.js        role and India/remote filters
├── lib/saved-jobs.js            localStorage snapshots
└── components/                  JobCard, JobDetailModal, Header
```

On a cache miss, `GET /api/jobs/stream` scrapes every source concurrently (one automatic retry on failure) and emits an SSE event per company. Failed or empty scrapes do not wipe previously cached jobs for that source. A `refresh=true` query forces a new scrape.

Locally, the five career-site scrapers need Chrome or Chromium installed. The HTML job boards do not.

## Run locally

Requires Node 20+.

```bash
npm ci
npm run dev       # http://localhost:3000
npm test          # Vitest
npx tsc --noEmit
npm run lint
npm run build
```

No environment variables are required.
