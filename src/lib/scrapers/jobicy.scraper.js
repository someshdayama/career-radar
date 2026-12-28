import { BaseScraper } from './scraper.interface.js';
import { isIndiaOrStrictlyRemote } from '../classification.js';
import { cleanHtmlSnippet, fetchWithTimeout, makeJobId } from '../scraper-utils.js';

export class JobicyScraper extends BaseScraper {
  async scrape() {
    try {
      console.log('[Jobicy] Fetching remote jobs via API...');
      const res = await fetchWithTimeout('https://jobicy.com/api/v2/remote-jobs?count=50', {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        }
      });

      if (!res.ok) {
        throw new Error(`Jobicy API returned status ${res.status}`);
      }

      const json = await res.json();
      const rawJobs = json.jobs || json.data || [];

      console.log(`[Jobicy] Received ${rawJobs.length} raw jobs from API.`);

      const jobs = [];
      for (const item of rawJobs) {
        const title = item.jobTitle || item.title || 'Software Developer';
        const company = item.companyName || item.company || 'Tech Company';
        
        let location = 'Remote';
        if (item.jobGeo || item.geo) {
          location = `Remote (${item.jobGeo || item.geo})`;
        } else if (item.jobLevel) {
          location = `Remote (${item.jobLevel})`;
        }

        if (!isIndiaOrStrictlyRemote(location)) continue;

        const plainDesc = cleanHtmlSnippet(
          item.jobDescription || item.description,
          180,
          `Explore ${title} role at ${company}.`
        );

        const applyUrl = item.url || item.jobUrl || 'https://jobicy.com/';
        const parsedDate = item.pubDate ? Date.parse(item.pubDate) : NaN;
        const postedDate = Number.isNaN(parsedDate) ? undefined : new Date(parsedDate).toISOString();
        const id = item.id ? `jby-${item.id}` : makeJobId('jby', `${applyUrl}|${title}`);

        jobs.push({
          id,
          title,
          company,
          location,
          descriptionSnippet: plainDesc,
          applyUrl,
          postedDate
        });
      }

      console.log(`[Jobicy] Parsed ${jobs.length} remote jobs.`);
      return jobs;
    } catch (err) {
      console.error('[Jobicy] Scrape error:', err.message);
      return [];
    }
  }
}
