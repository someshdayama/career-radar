import { getScraper, getSupportedCompanies } from '@/lib/scrapers/registry';
import {
  getCachedJobs,
  setCachedJobs,
  getCacheAge,
  isCacheInFlight,
  markCacheInFlight,
  clearCacheInFlight,
} from '@/lib/cache';
import { runWithConcurrency } from '@/lib/scraper-utils';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const BROWSER_SCRAPERS = new Set(['microsoft', 'google', 'apple', 'nvidia']);
const REFRESH_COOLDOWN_S = 30;
const IN_FLIGHT_WAIT_MS = 15_000;

const encoder = new TextEncoder();

const sse = (payload) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);

const sseResponse = (stream, status = 200) =>
  new Response(stream, {
    status,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });

/** Streams every company's cached jobs at once, then closes. */
function cachedResponse(companies, cached) {
  const cacheAge = getCacheAge();
  return sseResponse(
    new ReadableStream({
      start(controller) {
        for (const company of companies) {
          const data = Array.isArray(cached[company]) ? cached[company].filter(Boolean) : [];
          controller.enqueue(sse({ company, data, cached: true, cacheAge }));
        }
        controller.close();
      },
    })
  );
}

/**
 * Scrape one company with a single automatic retry.
 * Empty results and failures return real empty data + status.
 */
async function scrapeWithRetry(companyId, attempt = 1) {
  const scraper = getScraper(companyId);
  if (!scraper) {
    return { data: [], status: 'error', error: 'Scraper not found', count: 0 };
  }

  try {
    const raw = await scraper.scrape();
    const data = Array.isArray(raw) ? raw.filter(Boolean) : [];
    if (data.length > 0) {
      return { data, status: 'ok', count: data.length };
    }
    console.warn(`[Stream] Scraper for ${companyId} returned 0 jobs`);
    return { data: [], status: 'empty', count: 0 };
  } catch (err) {
    if (attempt < 2) {
      console.warn(`[Stream] Retrying ${companyId} (attempt ${attempt + 1})...`);
      return scrapeWithRetry(companyId, attempt + 1);
    }
    console.error(`[Stream] Failed scraping ${companyId} after retries: ${err.message}.`);
    return { data: [], status: 'error', error: err.message, count: 0 };
  }
}

// Next.js streaming endpoint using Server-Sent Events (SSE).
export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const forceRefresh = searchParams.get('refresh') === 'true';
  const companies = getSupportedCompanies();

  // --- Cache hit (or refresh cooldown): stream all data instantly ---
  const cached = getCachedJobs();
  const age = getCacheAge();
  const withinCooldown = forceRefresh && cached && age !== null && age < REFRESH_COOLDOWN_S;
  if (cached && (!forceRefresh || withinCooldown)) {
    console.log(`[Stream] Cache hit (${age}s old${withinCooldown ? ', cooldown' : ''}) — streaming instantly`);
    return cachedResponse(companies, cached);
  }

  // --- Stampede guard: wait for active scrape rather than launching a duplicate ---
  if (isCacheInFlight()) {
    console.log('[Stream] Scrape already in flight — waiting for completion');
    const deadline = Date.now() + IN_FLIGHT_WAIT_MS;
    while (isCacheInFlight() && Date.now() < deadline && !request.signal?.aborted) {
      await new Promise((r) => setTimeout(r, 500));
    }
    const laterCache = getCachedJobs();
    if (laterCache) return cachedResponse(companies, laterCache);
    if (isCacheInFlight()) {
      return sseResponse(
        sse({ company: null, data: [], status: 'error', error: 'Scrape already in progress, please retry shortly.' }),
        429
      );
    }
  }

  markCacheInFlight();
  console.log('[Stream] Cache miss — starting scrape (API parallel, browser concurrency=2)');
  const freshData = {};
  const apiCompanies = companies.filter((c) => !BROWSER_SCRAPERS.has(c));
  const browserCompanies = companies.filter((c) => BROWSER_SCRAPERS.has(c));

  return sseResponse(
    new ReadableStream({
      async start(controller) {
        // The client may disconnect mid-scrape; keep scraping so the cache still fills.
        let open = true;
        const send = (payload) => {
          if (!open || request.signal?.aborted) return;
          try {
            controller.enqueue(sse(payload));
          } catch {
            open = false;
          }
        };

        const runOne = async (c) => {
          console.log(`[Stream] Scraping ${c}...`);
          const { data, error, status, count } = await scrapeWithRetry(c);
          if (error) {
            console.error(`[Stream] Failed ${c}: ${error}`);
          } else {
            console.log(`[Stream] Done: ${c} — ${data.length} jobs (${status})`);
          }
          freshData[c] = data;
          send({ company: c, data, status, count, ...(error ? { error } : {}) });
        };

        try {
          await Promise.allSettled([
            Promise.allSettled(apiCompanies.map(runOne)),
            runWithConcurrency(browserCompanies, 2, runOne),
          ]);
          setCachedJobs(freshData);
          console.log('[Stream] Results cached (where non-empty)');
        } finally {
          clearCacheInFlight();
          if (open) {
            open = false;
            try { controller.close(); } catch {}
          }
        }
      },
    })
  );
}
