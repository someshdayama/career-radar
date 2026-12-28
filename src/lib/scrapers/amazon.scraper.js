import { BaseScraper } from './scraper.interface';
import { cleanHtmlSnippet, fetchWithTimeout, makeJobId } from '../scraper-utils.js';

const RESULT_LIMIT = 20;
const MAX_PAGES = 3;
const BASE_QUERY =
  'DevOps OR Cloud Engineer OR SRE OR Release Engineer OR Product Manager OR Product Owner OR Scrum Master';

export class AmazonScraper extends BaseScraper {
  async scrape() {
    const allJobs = [];
    const seen = new Set();

    try {
      for (let pageNum = 0; pageNum < MAX_PAGES; pageNum++) {
        const offset = pageNum * RESULT_LIMIT;
        const params = new URLSearchParams({
          offset: String(offset),
          result_limit: String(RESULT_LIMIT),
          sort: 'recent',
          'normalized_country_code[]': 'IND',
          base_query: BASE_QUERY,
        });
        const url = `https://www.amazon.jobs/en/search.json?${params.toString()}`;
        console.log(`[Amazon] Fetching JSON offset ${offset}`);

        const res = await fetchWithTimeout(url, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            Accept: 'application/json',
          },
        });

        if (!res.ok) {
          throw new Error(`Amazon search.json returned status ${res.status}`);
        }

        const data = await res.json();
        const items = Array.isArray(data?.jobs) ? data.jobs : [];
        if (items.length === 0) break;

        let newFound = 0;
        for (const item of items) {
          const title = item.title?.trim();
          if (!title) continue;

          const jobPath = item.job_path || '';
          const applyUrl = jobPath
            ? (jobPath.startsWith('http') ? jobPath : `https://www.amazon.jobs${jobPath}`)
            : 'https://www.amazon.jobs/en/';

          const rawId = item.id_icims || item.id || '';
          const id = rawId ? `amzn-${rawId}` : makeJobId('amzn', `${applyUrl}|${title}`);
          if (seen.has(id)) continue;
          seen.add(id);

          const location = item.normalized_location || item.location || 'India';
          const rawDesc = item.description_short || item.description || item.basic_qualifications || '';
          const descriptionSnippet = cleanHtmlSnippet(
            rawDesc,
            180,
            `Explore ${title} opportunity at Amazon in ${location}.`
          );

          const parsedDate = item.posted_date ? Date.parse(item.posted_date) : NaN;
          const postedDate = Number.isNaN(parsedDate) ? undefined : new Date(parsedDate).toISOString();

          allJobs.push({
            id,
            title,
            company: 'Amazon',
            location,
            descriptionSnippet,
            applyUrl,
            postedDate,
          });
          newFound++;
        }

        if (newFound === 0 || items.length < RESULT_LIMIT) break;
      }
    } catch (err) {
      console.error('[Amazon] Scrape error:', err.message);
    }

    console.log(`[Amazon] Total unique jobs found: ${allJobs.length}`);
    return allJobs;
  }
}
