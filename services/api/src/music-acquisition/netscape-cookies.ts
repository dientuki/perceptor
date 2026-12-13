const FLAG = /^(TRUE|FALSE)$/i;
const EXPIRY = /^\d+$/;
const HTTP_ONLY_PREFIX = '#HttpOnly_';

function isYoutubeDomain(domain: string): boolean {
  const host = domain.replace(/^\./, '').toLowerCase();
  return host === 'youtube.com' || host.endsWith('.youtube.com');
}

// Spec 126, REQ-14
export function isYoutubeNetscapeCookies(content: string): boolean {
  let cookies = 0;
  let youtube = false;

  for (const raw of content.replace(/^﻿/, '').split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line.trim() === '') continue;

    let body = line;
    if (body.startsWith(HTTP_ONLY_PREFIX))
      body = body.slice(HTTP_ONLY_PREFIX.length);
    else if (body.startsWith('#')) continue;

    const fields = body.split('\t');
    if (fields.length !== 7) return false;
    const [domain, includeSubdomains, path, secure, expiry] = fields;
    if (domain === '' || !FLAG.test(includeSubdomains) || !path.startsWith('/'))
      return false;
    if (!FLAG.test(secure) || !EXPIRY.test(expiry)) return false;

    cookies += 1;
    if (isYoutubeDomain(domain)) youtube = true;
  }

  return cookies > 0 && youtube;
}
