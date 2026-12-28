/**
 * Shared Puppeteer browser manager.
 *
 * Instead of each scraper launching its own Chromium instance (~2-3s overhead each),
 * this module keeps a single browser alive and lets scrapers open individual pages/tabs.
 * Saves ~10-15s for a batch scrape.
 *
 * Usage:
 *   const { page, release } = await acquireBrowser();
 *   try {
 *     // ... do scraping ...
 *   } finally {
 *     await release();
 *   }
 */

import puppeteer from 'puppeteer-core';
import fs from 'fs';
import os from 'os';
import path from 'path';

function getSystemChromePath() {
  const platform = os.platform();
  if (platform === 'darwin') {
    const paths = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
    for (const p of paths) {
      if (fs.existsSync(p)) return p;
    }
  } else if (platform === 'win32') {
    const programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
    const programFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (X86)';
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData\\Local');
    const paths = [
      path.join(programFiles, 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(programFilesX86, 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(localAppData, 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(programFiles, 'Microsoft\\Edge\\Application\\msedge.exe'),
    ];
    for (const p of paths) {
      if (fs.existsSync(p)) return p;
    }
  } else if (platform === 'linux') {
    const paths = [
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/snap/bin/chromium',
    ];
    for (const p of paths) {
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

if (!globalThis.__browserManager) {
  globalThis.__browserManager = {
    instance: null,
    refCount: 0,
    launchPromise: null,
  };
}

const mgr = globalThis.__browserManager;

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const BLOCKED_RESOURCE_TYPES = new Set(['image', 'media', 'font']);

function isServerlessEnv() {
  return Boolean(
    process.env.VERCEL ||
    process.env.VERCEL_ENV ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.NETLIFY
  );
}

async function ensureBrowser() {
  if (mgr.instance && mgr.instance.connected) {
    return mgr.instance;
  }
  if (mgr.launchPromise) {
    return mgr.launchPromise;
  }

  mgr.launchPromise = (async () => {
    try {
      const chromePath = isServerlessEnv() ? null : getSystemChromePath();
      let b;

      if (isServerlessEnv() || (!chromePath && os.platform() === 'linux')) {
        const chromiumModule = await import('@sparticuz/chromium');
        const chromium = chromiumModule.default || chromiumModule;

        b = await puppeteer.launch({
          args: chromium.args,
          defaultViewport: chromium.defaultViewport,
          executablePath: await chromium.executablePath(),
          headless: chromium.headless,
        });
        console.log('[BrowserManager] Serverless Chromium launched');
      } else {
        if (!chromePath) {
          throw new Error(
            '[BrowserManager] Google Chrome or Microsoft Edge was not found on your system. ' +
            'Please install Google Chrome or specify its path.'
          );
        }

        b = await puppeteer.launch({
          executablePath: chromePath,
          headless: 'new',
          args: ['--no-sandbox', '--disable-setuid-sandbox'],
        });
        console.log(`[BrowserManager] Local System Chrome launched: ${chromePath}`);
      }

      b.on('disconnected', () => {
        if (mgr.instance === b) {
          mgr.instance = null;
          console.log('[BrowserManager] Browser disconnected — instance cleared');
        }
      });

      mgr.instance = b;
      return b;
    } finally {
      // Clear on both success and failure so a failed launch never poisons later requests.
      mgr.launchPromise = null;
    }
  })();

  return mgr.launchPromise;
}

/**
 * Acquires a shared browser page and returns it along with a release() function.
 * When all callers have called release(), the browser is closed.
 */
export async function acquireBrowser() {
  const browser = await ensureBrowser();
  const page = await browser.newPage();

  try {
    await page.setUserAgent(USER_AGENT);
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      if (BLOCKED_RESOURCE_TYPES.has(req.resourceType())) {
        req.abort().catch(() => {});
      } else {
        req.continue().catch(() => {});
      }
    });
  } catch (err) {
    await page.close().catch(() => {});
    throw err;
  }

  mgr.refCount += 1;
  let released = false;

  const release = async () => {
    if (released) return;
    released = true;
    try {
      if (page && !page.isClosed()) await page.close();
    } catch {}
    mgr.refCount = Math.max(0, mgr.refCount - 1);
    if (mgr.refCount === 0 && mgr.instance) {
      const toClose = mgr.instance;
      mgr.instance = null;
      try {
        await toClose.close();
      } catch {}
      console.log('[BrowserManager] Chromium closed (all scrapers done)');
    }
  };

  return { page, release };
}
