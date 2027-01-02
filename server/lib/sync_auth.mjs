import crypto from 'node:crypto';

/**
 * Constant-time UTF-8 string comparison.
 * Returns false immediately if either value is empty or byte lengths differ.
 */
export function timingSafeStringEqual(a, b) {
  const strA = String(a ?? '');
  const strB = String(b ?? '');
  if (!strA || !strB) return false;
  const bufA = Buffer.from(strA, 'utf8');
  const bufB = Buffer.from(strB, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Parses a comma-separated allowlist string into a Set of trimmed non-empty values.
 */
export function parseAdminAllowlist(raw, { lowercase = false } = {}) {
  const out = new Set();
  for (const part of String(raw ?? '').split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    out.add(lowercase ? trimmed.toLowerCase() : trimmed);
  }
  return out;
}

/**
 * Authorizes requests to POST /api/v1/sync/trigger.
 * Accepts either:
 * 1) X-Sync-Secret matching env.SYNC_API_SECRET (constant-time compare)
 * 2) Authorization: Bearer <Firebase ID token> where the verified user is in
 *    env.SYNC_ADMIN_UIDS or (with emailVerified === true) env.SYNC_ADMIN_EMAILS.
 */
export async function verifySyncAuth(
  req,
  { env = process.env, fetchImpl = fetch, apiKey = '' } = {}
) {
  const configuredSecret = String(env.SYNC_API_SECRET ?? '').trim();
  const headerSecret = String(req.get('x-sync-secret') ?? '').trim();

  if (headerSecret) {
    if (configuredSecret && timingSafeStringEqual(headerSecret, configuredSecret)) {
      return { authorized: true, by: 'sync_secret' };
    }
    return {
      authorized: false,
      status: 401,
      error: 'Unauthorized: invalid X-Sync-Secret.',
    };
  }

  const authHeader = String(req.get('authorization') ?? '');
  if (authHeader.startsWith('Bearer ')) {
    const idToken = authHeader.slice(7).trim();
    if (!idToken) {
      return {
        authorized: false,
        status: 401,
        error: 'Unauthorized: invalid or expired Firebase ID token.',
      };
    }

    const adminUids = new Set([
      ...parseAdminAllowlist(env.SYNC_ADMIN_UIDS),
      ...parseAdminAllowlist(env.ADMIN_UIDS),
    ]);
    const adminEmails = new Set([
      ...parseAdminAllowlist(env.SYNC_ADMIN_EMAILS, { lowercase: true }),
      ...parseAdminAllowlist(env.ADMIN_EMAILS, { lowercase: true }),
    ]);

    try {
      const verifyUrl = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`;
      const r = await fetchImpl(verifyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) {
        return {
          authorized: false,
          status: 401,
          error: 'Unauthorized: invalid or expired Firebase ID token.',
        };
      }
      const data = await r.json();
      const user = data?.users?.[0];
      if (!user) {
        return {
          authorized: false,
          status: 401,
          error: 'Unauthorized: invalid or expired Firebase ID token.',
        };
      }

      if (adminUids.size === 0 && adminEmails.size === 0) {
        return {
          authorized: false,
          status: 403,
          error:
            'Forbidden: Firebase Bearer sync trigger is disabled (SYNC_ADMIN_UIDS / SYNC_ADMIN_EMAILS not configured).',
        };
      }

      if (user.localId && adminUids.has(String(user.localId))) {
        return { authorized: true, by: 'firebase_admin_uid', uid: user.localId };
      }

      if (
        user.emailVerified === true &&
        user.email &&
        adminEmails.has(String(user.email).toLowerCase())
      ) {
        return {
          authorized: true,
          by: 'firebase_admin_email',
          uid: user.localId,
          email: user.email,
        };
      }

      return {
        authorized: false,
        status: 403,
        error: 'Forbidden: authenticated user is not in sync admin allowlist.',
      };
    } catch {
      return {
        authorized: false,
        status: 401,
        error: 'Unauthorized: invalid or expired Firebase ID token.',
      };
    }
  }

  return {
    authorized: false,
    status: 401,
    error: 'Unauthorized: provide X-Sync-Secret or authorized admin Firebase Bearer ID token.',
  };
}

/**
 * Authorizes admin moderation endpoints (/api/v1/admin/*).
 * Reuses verifySyncAuth with combined ADMIN_* and SYNC_ADMIN_* allowlists plus X-Sync-Secret.
 */
export async function verifyAdminAuth(req, opts = {}) {
  return verifySyncAuth(req, opts);
}
