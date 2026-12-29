import https from 'node:https';
import http from 'node:http';

const DEFAULT_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 NanGovDataHub/2.0';

/**
 * Fetches JSON/text from Thai government endpoints, supporting a dedicated
 * TLS option for official Thai gov servers with incomplete CA chains (e.g. PCD/TMD).
 */
export function httpGetText(
  urlStr,
  { timeoutMs = 15000, headers = {}, allowInsecureTls = false, maxRedirects = 5 } = {}
) {
  return new Promise((resolve, reject) => {
    let urlObj;
    try {
      urlObj = new URL(urlStr);
    } catch (err) {
      reject(err);
      return;
    }

    const isHttps = urlObj.protocol === 'https:';
    const lib = isHttps ? https : http;
    const reqOptions = {
      method: 'GET',
      hostname: urlObj.hostname,
      port: urlObj.port || (isHttps ? 443 : 80),
      path: `${urlObj.pathname}${urlObj.search}`,
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'application/json, text/xml, application/xml, text/html, text/csv, */*;q=0.8',
        'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
        ...headers,
      },
      timeout: timeoutMs,
    };

    if (isHttps && allowInsecureTls) {
      reqOptions.agent = new https.Agent({ rejectUnauthorized: false });
    }

    let settled = false;
    let deadlineTimer = null;
    const cleanup = () => {
      if (deadlineTimer) {
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
    };
    const settleResolve = (val) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(val);
    };
    const settleReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const req = lib.request(reqOptions, (res) => {
      // Handle redirects with hop limit and self-redirect loop guard
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        let nextUrl;
        try {
          nextUrl = new URL(res.headers.location, urlStr).toString();
        } catch (err) {
          res.resume();
          settleReject(err);
          return;
        }
        res.resume();
        cleanup();
        if (maxRedirects <= 0 || nextUrl === urlStr) {
          settleReject(new Error(`Redirect loop or too many redirects: ${urlStr}`));
          return;
        }
        settled = true;
        httpGetText(nextUrl, {
          timeoutMs,
          headers,
          allowInsecureTls,
          maxRedirects: maxRedirects - 1,
        }).then(resolve, reject);
        return;
      }

      const chunks = [];
      let totalBytes = 0;
      const maxBytes = 12 * 1024 * 1024;
      const abortBytes = 16 * 1024 * 1024;

      res.on('data', (chunk) => {
        totalBytes += chunk.length;
        if (totalBytes <= maxBytes) chunks.push(chunk);
        if (totalBytes > abortBytes) {
          req.destroy(new Error(`Response exceeded ${abortBytes} bytes: ${urlStr}`));
        }
      });
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        settleResolve({
          status: res.statusCode || 0,
          headers: res.headers,
          text: buffer.toString('utf-8'),
          buffer,
        });
      });
      res.on('error', settleReject);
    });

    deadlineTimer = setTimeout(() => {
      req.destroy(new Error(`Timeout after ${timeoutMs}ms: ${urlStr}`));
    }, timeoutMs);

    req.on('timeout', () => {
      req.destroy(new Error(`Timeout after ${timeoutMs}ms: ${urlStr}`));
    });
    req.on('error', settleReject);
    req.end();
  });
}

export async function httpGetJson(urlStr, options = {}) {
  const res = await httpGetText(urlStr, options);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HTTP ${res.status} from ${urlStr}`);
  }
  return JSON.parse(res.text);
}

export function decodeHtmlEntities(input = '') {
  return String(input)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

export function stripHtml(input = '') {
  return decodeHtmlEntities(input).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}
