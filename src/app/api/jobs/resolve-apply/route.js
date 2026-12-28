import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function isAllowedLinkedInUrl(raw) {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'linkedin.com' || host.endsWith('.linkedin.com');
  } catch {
    return false;
  }
}

function isSafeHttpsRedirect(raw) {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
      host.startsWith('[')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const targetUrl = searchParams.get('url');

  if (!targetUrl) {
    return NextResponse.json({ error: 'URL parameter is required' }, { status: 400 });
  }

  // Strictly restrict server-side resolution & redirects to LinkedIn HTTPS URLs
  // to prevent SSRF and open-redirect abuse.
  if (!isAllowedLinkedInUrl(targetUrl)) {
    return NextResponse.json({ error: 'Only HTTPS LinkedIn URLs may be resolved' }, { status: 400 });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    console.log(`[Resolver] Resolving: ${targetUrl}`);

    const response = await fetch(targetUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
      },
    });

    const finalUrl = response.url && isSafeHttpsRedirect(response.url) ? response.url : targetUrl;
    console.log(`[Resolver] Resolved to: ${finalUrl}`);

    return NextResponse.redirect(finalUrl);
  } catch (err) {
    console.error(`[Resolver] Error resolving ${targetUrl}:`, err.message);
    return NextResponse.redirect(targetUrl);
  } finally {
    clearTimeout(timeoutId);
  }
}
