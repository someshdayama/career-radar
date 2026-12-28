import { acquireBrowser } from '@/lib/browser-manager';
import { makeJobId } from '../scraper-utils.js';
import { BaseScraper } from './scraper.interface';

// Limit pagination on Netlify free tier to prevent 10s execution timeout
const MAX_PAGES = process.env.NETLIFY ? 1 : 3;

export class MicrosoftScraper extends BaseScraper {
  async scrape() {
    const baseUrl = 'https://jobs.careers.microsoft.com/global/en/search?q=devops+OR+cloud+engineer+OR+site+reliability+OR+release+engineer+OR+product+manager+OR+scrum+master+OR+product+owner&lc=India&l=en_us&pg=1&pgSz=20&o=Relevance';
    const { page, release } = await acquireBrowser();
    let allJobs = [];
    const seen = new Set();

    try {
      for (let pageNum = 1; pageNum <= MAX_PAGES; pageNum++) {
        const url = baseUrl.replace(/([?&])pg=1(&|$)/, `$1pg=${pageNum}$2`);
        console.log(`[Microsoft] Page ${pageNum}`);
        await page.goto(url, { waitUntil: 'networkidle2', timeout: 15000 }).catch(() => {});
        await page.waitForSelector('a[href*="/job"]', { timeout: 8000 }).catch(() => {});

        const jobs = await page.evaluate(() => {
          const results = [];
          const links = Array.from(document.querySelectorAll('a')).filter(a => a.href.includes('/job'));
          links.forEach(link => {
            const rawText = link.innerText.trim();
            if (!rawText || rawText.length < 5 || rawText.toLowerCase().includes('navigating here') || link.href.includes('actioncenter')) return;
            const parts = rawText.split('\n');
            const title = parts[0]?.trim() || 'Software Engineer';
            const location = parts[1]?.trim() || 'India';
            const posted = parts[2]?.trim() || '';
            const urlParts = link.href.split('/job/');
            const rawId = urlParts.length > 1 ? urlParts[1].split('?')[0] : '';
            let postedDate = null;
            if (posted && posted.match(/\d+/)) {
              postedDate = posted;
            }
            results.push({
              rawId,
              title,
              company: 'Microsoft',
              location,
              descriptionSnippet: posted ? `${location}. ${posted}.` : `Software Engineering opportunity in ${location}.`,
              applyUrl: link.href,
              postedDate: postedDate || undefined,
            });
          });
          return results;
        });

        let newFound = 0;
        for (const { rawId, ...job } of jobs) {
          const id = rawId ? `msft-${rawId}` : makeJobId('msft', job.applyUrl || `${job.company}|${job.title}`);
          if (!seen.has(id)) {
            seen.add(id);
            allJobs.push({ id, ...job });
            newFound++;
          }
        }
        if (newFound === 0) break;
      }
    } catch (err) {
      console.error('[Microsoft] Scrape error:', err.message);
    } finally {
      await release();
    }
    return allJobs;
  }
}
