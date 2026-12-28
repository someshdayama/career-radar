import { BaseScraper } from './scraper.interface.js';
import { isIndiaOrStrictlyRemote } from '../classification.js';
import { cleanHtmlSnippet, fetchWithTimeout, makeJobId } from '../scraper-utils.js';

export class ArbeitnowScraper extends BaseScraper {
  async scrape() {
    try {
      console.log('[Arbeitnow] Fetching jobs...');
      const response = await fetchWithTimeout('https://www.arbeitnow.com/api/job-board-api');
      if (!response.ok) {
        throw new Error(`Arbeitnow API returned status ${response.status}`);
      }
      const json = await response.json();
      
      if (!json || !Array.isArray(json.data)) {
        return [];
      }

      console.log(`[Arbeitnow] Found ${json.data.length} jobs before filtering.`);

      const eligibleJobs = json.data.filter(job => {
        const loc = job.location || (job.remote ? 'Remote' : '');
        return isIndiaOrStrictlyRemote(loc);
      });

      console.log(`[Arbeitnow] Retained ${eligibleJobs.length} eligible India/Remote jobs.`);

      const mapped = eligibleJobs.map(job => {
        const plainDesc = cleanHtmlSnippet(
          job.description,
          180,
          'Explore tech roles and application details on Arbeitnow.'
        );
        const applyUrl = job.url || 'https://www.arbeitnow.com/';

        return {
          id: job.slug ? `an-${job.slug}` : makeJobId('an', `${applyUrl}|${job.title || ''}`),
          title: job.title || 'Software Specialist',
          company: job.company_name || 'Tech Company',
          location: job.location || (job.remote ? 'Remote' : 'India / Remote'),
          descriptionSnippet: plainDesc,
          applyUrl,
          postedDate: job.created_at ? new Date(job.created_at * 1000).toISOString() : undefined
        };
      });

      return mapped;
    } catch (err) {
      console.error('[Arbeitnow] Scrape error:', err.message);
      return [];
    }
  }
}
