import { BaseScraper } from './scraper.interface';
import { fetchWithTimeout, makeJobId, runWithConcurrency } from '../scraper-utils.js';
import * as cheerio from 'cheerio';

const LINKEDIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const LINKEDIN_CONCURRENCY = 2;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function fetchHtml(url, attempt = 1) {
  const res = await fetchWithTimeout(url, {
    headers: { 'User-Agent': LINKEDIN_UA },
    redirect: 'follow',
  }, 10_000);
  if (res.status === 429 && attempt < 2) {
    await sleep(1500 + Math.floor(Math.random() * 500));
    return fetchHtml(url, attempt + 1);
  }
  if (!res.ok) {
    throw new Error(`LinkedIn returned status ${res.status}`);
  }
  return res.text();
}

export class LinkedinScraper extends BaseScraper {
  async scrape() {
    const roles = [
      'Software Engineer',
      'Full Stack',
      'Frontend Engineer',
      'Backend Engineer',
      'DevOps',
      'SRE',
      'Cloud Engineer',
      'Data Engineer',
      'AI Engineer',
      'QA Engineer',
      'DBA',
      'Solutions Architect',
      'Product Manager',
      'Scrum Master'
    ];

    const offsets = [0, 25];

    const scrapeRoleOffset = async (roleName, start) => {
      try {
        await sleep(300 + Math.floor(Math.random() * 350));
        const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent(roleName)}&location=India&start=${start}`;
        const html = await fetchHtml(url);
        const $ = cheerio.load(html);
        const jobs = [];

        $('li').each((_, li) => {
          const $li = $(li);
          const titleEl = $li.find('.base-search-card__title');
          const companyEl = $li.find('.base-search-card__subtitle, .hidden-nested-link').first();
          const locationEl = $li.find('.job-search-card__location');
          const linkEl = $li.find('a.base-card__full-link, a[data-tracking-control-name="public_jobs_jserp-result_search-card"]');

          if (!titleEl.length || !linkEl.length) return;

          const title = titleEl.text().trim();
          let company = companyEl.text().trim() || 'LinkedIn';
          company = company.replace(/\s+/g, ' ');
          const location = locationEl.text().trim() || 'India';
          let applyUrl = linkEl.attr('href') || '';
          if (applyUrl) applyUrl = applyUrl.split('?')[0];

          const baseCard = $li.find('.base-card');
          const urn = baseCard.attr('data-entity-urn') || '';
          const id = urn ? 'li-' + urn.split(':').pop() : makeJobId('li', applyUrl || `${company}|${title}`);

          const timeEl = $li.find('time');
          const postedDate = timeEl.attr('datetime') || null;

          jobs.push({
            id,
            title,
            company,
            location,
            descriptionSnippet: `Explore ${roleName} opportunities on LinkedIn.`,
            applyUrl,
            postedDate: postedDate || undefined
          });
        });

        return jobs;
      } catch (err) {
        console.error(`[LinkedIn] Error scraping ${roleName} (start=${start}):`, err.message);
        return [];
      }
    };

    try {
      console.log('[LinkedIn] Fetching expanded roles across multiple pages...');
      const scrapeTasks = [];
      for (const role of roles) {
        for (const start of offsets) {
          scrapeTasks.push(() => scrapeRoleOffset(role, start));
        }
      }

      const results = await runWithConcurrency(scrapeTasks, LINKEDIN_CONCURRENCY, (task) => task());
      const combinedJobs = results.flat();

      const seen = new Set();
      const uniqueJobs = [];
      for (const job of combinedJobs) {
        if (!seen.has(job.id)) {
          seen.add(job.id);
          uniqueJobs.push(job);
        }
      }

      console.log(`[LinkedIn] Successfully scraped and merged ${uniqueJobs.length} unique jobs.`);
      return uniqueJobs;
    } catch (err) {
      console.error('[LinkedIn] Scrape error:', err.message);
      return [];
    }
  }
}
