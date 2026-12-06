import { getScraper, getSupportedCompanies } from '@/lib/scrapers/registry';
import { getCachedJobs, setCachedJobs, getCacheAge, isCacheInFlight, markCacheInFlight, clearCacheInFlight } from '@/lib/cache';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const encoder = new TextEncoder();

const sse = (payload) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);

const sseResponse = (stream) =>
  new Response(stream, {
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

  // --- Cache hit: stream all data instantly ---
  const cached = getCachedJobs();
  if (cached && !forceRefresh) {
    console.log(`[Stream] Cache hit (${getCacheAge()}s old) — streaming instantly`);
    return cachedResponse(companies, cached);
  }

  // --- Another request is already scraping: wait briefly, then reuse its result ---
  if (isCacheInFlight()) {
    console.log('[Stream] Scrape already in flight — waiting 3s then re-checking cache');
    await new Promise((r) => setTimeout(r, 3000));
    const laterCache = getCachedJobs();
    if (laterCache) return cachedResponse(companies, laterCache);
  }

  // --- Cache miss: scrape in parallel, stream as each finishes ---
  markCacheInFlight();
  console.log('[Stream] Cache miss — starting parallel scrape');
  const freshData = {};

  return sseResponse(
    new ReadableStream({
      async start(controller) {
        // The client may disconnect mid-scrape; keep scraping so the cache still fills.
        let open = true;
        const send = (payload) => {
          if (!open) return;
          try {
            controller.enqueue(sse(payload));
          } catch {
            open = false;
          }
        };

        try {
          await Promise.allSettled(
            companies.map(async (c) => {
              console.log(`[Stream] Scraping ${c}...`);
              const { data, error, status, count } = await scrapeWithRetry(c);
              if (error) {
                console.error(`[Stream] Failed ${c}: ${error}`);
              } else {
                console.log(`[Stream] Done: ${c} — ${data.length} jobs (${status})`);
              }
              freshData[c] = data;
              send({ company: c, data, status, count, ...(error ? { error } : {}) });
            })
          );
          setCachedJobs(freshData);
          console.log('[Stream] Results cached for 15 minutes');
        } finally {
          // Never leave the in-flight flag set, or later requests stall for 3s each.
          clearCacheInFlight();
          if (open) controller.close();
        }
      },
    })
  );
}
