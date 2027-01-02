import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  timingSafeStringEqual,
  parseAdminAllowlist,
  verifySyncAuth,
} from '../server/lib/sync_auth.mjs';

function makeReq(headers = {}) {
  const normalized = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
  );
  return {
    get(name) {
      return normalized[String(name).toLowerCase()] ?? '';
    },
  };
}

function makeMockFetch({ ok = true, status = 200, body = {} } = {}) {
  return async () => ({
    ok,
    status,
    async json() {
      return body;
    },
  });
}

describe('timingSafeStringEqual', () => {
  it('returns true for identical non-empty strings', () => {
    assert.equal(timingSafeStringEqual('secret-token-123', 'secret-token-123'), true);
  });

  it('returns false for mismatching same-length strings', () => {
    assert.equal(timingSafeStringEqual('secret-token-123', 'secret-token-124'), false);
  });

  it('returns false for mismatching different-length strings', () => {
    assert.equal(timingSafeStringEqual('short', 'much-longer-secret'), false);
  });

  it('returns false for empty strings', () => {
    assert.equal(timingSafeStringEqual('', ''), false);
    assert.equal(timingSafeStringEqual('', 'abc'), false);
    assert.equal(timingSafeStringEqual('abc', ''), false);
  });
});

describe('parseAdminAllowlist', () => {
  it('trims whitespace and drops empty entries', () => {
    const set = parseAdminAllowlist(' uid1 , , uid2 ,  ');
    assert.deepEqual([...set], ['uid1', 'uid2']);
  });

  it('lowercases emails when lowercase option is true', () => {
    const set = parseAdminAllowlist('Admin@Example.com, OPS@GOV.TH ', { lowercase: true });
    assert.deepEqual([...set], ['admin@example.com', 'ops@gov.th']);
  });
});

describe('verifySyncAuth', () => {
  it('authorizes valid X-Sync-Secret', async () => {
    const res = await verifySyncAuth(
      makeReq({ 'X-Sync-Secret': 'top-secret-42' }),
      { env: { SYNC_API_SECRET: 'top-secret-42' } }
    );
    assert.equal(res.authorized, true);
    assert.equal(res.by, 'sync_secret');
  });

  it('rejects invalid X-Sync-Secret with 401', async () => {
    const res = await verifySyncAuth(
      makeReq({ 'X-Sync-Secret': 'wrong-secret' }),
      { env: { SYNC_API_SECRET: 'top-secret-42' } }
    );
    assert.equal(res.authorized, false);
    assert.equal(res.status, 401);
  });

  it('rejects missing credentials with 401', async () => {
    const res = await verifySyncAuth(makeReq({}), { env: { SYNC_API_SECRET: 'top-secret-42' } });
    assert.equal(res.authorized, false);
    assert.equal(res.status, 401);
  });

  it('rejects valid Firebase token with 403 when allowlists are not configured', async () => {
    const res = await verifySyncAuth(
      makeReq({ Authorization: 'Bearer valid-token' }),
      {
        env: {},
        apiKey: 'fake-key',
        fetchImpl: makeMockFetch({
          ok: true,
          body: { users: [{ localId: 'uid-1', email: 'user@example.com', emailVerified: true }] },
        }),
      }
    );
    assert.equal(res.authorized, false);
    assert.equal(res.status, 403);
  });

  it('authorizes Firebase token when UID is in SYNC_ADMIN_UIDS', async () => {
    const res = await verifySyncAuth(
      makeReq({ Authorization: 'Bearer valid-token' }),
      {
        env: { SYNC_ADMIN_UIDS: 'uid-other, uid-admin' },
        apiKey: 'fake-key',
        fetchImpl: makeMockFetch({
          ok: true,
          body: { users: [{ localId: 'uid-admin', email: 'a@example.com', emailVerified: false }] },
        }),
      }
    );
    assert.equal(res.authorized, true);
    assert.equal(res.by, 'firebase_admin_uid');
    assert.equal(res.uid, 'uid-admin');
  });

  it('authorizes Firebase token when verified email matches SYNC_ADMIN_EMAILS case-insensitively', async () => {
    const res = await verifySyncAuth(
      makeReq({ Authorization: 'Bearer valid-token' }),
      {
        env: { SYNC_ADMIN_EMAILS: 'Admin@Example.COM' },
        apiKey: 'fake-key',
        fetchImpl: makeMockFetch({
          ok: true,
          body: { users: [{ localId: 'uid-2', email: 'admin@example.com', emailVerified: true }] },
        }),
      }
    );
    assert.equal(res.authorized, true);
    assert.equal(res.by, 'firebase_admin_email');
    assert.equal(res.email, 'admin@example.com');
  });

  it('rejects Firebase token with 403 when email is unverified even if in allowlist', async () => {
    const res = await verifySyncAuth(
      makeReq({ Authorization: 'Bearer valid-token' }),
      {
        env: { SYNC_ADMIN_EMAILS: 'admin@example.com' },
        apiKey: 'fake-key',
        fetchImpl: makeMockFetch({
          ok: true,
          body: { users: [{ localId: 'uid-3', email: 'admin@example.com', emailVerified: false }] },
        }),
      }
    );
    assert.equal(res.authorized, false);
    assert.equal(res.status, 403);
  });

  it('rejects valid Firebase token for non-admin user with 403', async () => {
    const res = await verifySyncAuth(
      makeReq({ Authorization: 'Bearer valid-token' }),
      {
        env: { SYNC_ADMIN_UIDS: 'uid-admin', SYNC_ADMIN_EMAILS: 'admin@example.com' },
        apiKey: 'fake-key',
        fetchImpl: makeMockFetch({
          ok: true,
          body: { users: [{ localId: 'uid-random', email: 'user@example.com', emailVerified: true }] },
        }),
      }
    );
    assert.equal(res.authorized, false);
    assert.equal(res.status, 403);
  });

  it('rejects invalid Firebase token with 401 when lookup fails', async () => {
    const res = await verifySyncAuth(
      makeReq({ Authorization: 'Bearer bad-token' }),
      {
        env: { SYNC_ADMIN_UIDS: 'uid-admin' },
        apiKey: 'fake-key',
        fetchImpl: makeMockFetch({ ok: false, status: 400, body: { error: { message: 'INVALID_ID_TOKEN' } } }),
      }
    );
    assert.equal(res.authorized, false);
    assert.equal(res.status, 401);
  });
});
