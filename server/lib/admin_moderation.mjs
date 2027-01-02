import { adminPostgrest as defaultAdminPostgrest, upsertRows as defaultUpsertRows, clearReadCaches as defaultClearReadCaches } from './db.mjs';

const VALID_STATUSES = new Set(['pending', 'approved', 'rejected']);

function isUnknownColumnError(err) {
  const msg = String(err?.message || '');
  return /column .* does not exist|PGRST204|Could not find the .* column/i.test(msg);
}

/**
 * Lists all user-submitted data sources across all users (service_role bypasses owner RLS).
 */
export async function listAllSubmissions({ status = 'all', limit = 50 } = {}, deps = {}) {
  const { adminPostgrest = defaultAdminPostgrest } = deps;
  const safeLimit = Math.max(1, Math.min(Number(limit) || 50, 200));
  const cleanStatus = String(status || 'all').trim().toLowerCase();
  const filter = VALID_STATUSES.has(cleanStatus) ? `&status=eq.${encodeURIComponent(cleanStatus)}` : '';
  const pathStr = `source_submissions?select=*${filter}&order=created_at.desc&limit=${safeLimit}`;
  const rows = await adminPostgrest(pathStr, { method: 'GET' });
  return Array.isArray(rows) ? rows : [];
}

/**
 * Approves, rejects, or resets a source_submission. Optionally registers approved submissions
 * directly into public.data_sources as community sources.
 */
export async function reviewSubmission(
  rawId,
  { status, review_notes = '', register_source = false, reviewer = 'admin' } = {},
  deps = {}
) {
  const {
    adminPostgrest = defaultAdminPostgrest,
    upsertRows = defaultUpsertRows,
    clearReadCaches = defaultClearReadCaches,
  } = deps;

  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    const err = new Error('Invalid submission id');
    err.status = 400;
    throw err;
  }

  const cleanStatus = String(status || '').trim().toLowerCase();
  if (!VALID_STATUSES.has(cleanStatus)) {
    const err = new Error('Invalid status: must be pending, approved, or rejected');
    err.status = 400;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const cleanNotes = String(review_notes || '').trim().slice(0, 500);
  const cleanReviewer = String(reviewer || 'admin').trim().slice(0, 120);

  let updated;
  try {
    updated = await adminPostgrest(`source_submissions?id=eq.${id}`, {
      method: 'PATCH',
      body: {
        status: cleanStatus,
        review_notes: cleanNotes,
        reviewed_by: cleanReviewer,
        reviewed_at: nowIso,
      },
      prefer: 'return=representation',
    });
  } catch (err) {
    if (!isUnknownColumnError(err)) throw err;
    updated = await adminPostgrest(`source_submissions?id=eq.${id}`, {
      method: 'PATCH',
      body: { status: cleanStatus },
      prefer: 'return=representation',
    });
  }

  const submission = Array.isArray(updated) ? updated[0] : updated;
  if (!submission) {
    const err = new Error(`Submission not found: ${id}`);
    err.status = 404;
    throw err;
  }

  let registeredSource = null;
  if (cleanStatus === 'approved' && register_source === true) {
    const slug = String(submission.province_slug || 'nan').trim().toLowerCase() || 'nan';
    const srcRow = {
      id: `${slug}_community_${id}`,
      province_slug: slug,
      name: String(submission.title || `Community source #${id}`).slice(0, 180),
      agency: String(submission.agency || 'แหล่งข้อมูลชุมชน').slice(0, 140),
      source_type: String(submission.source_type || 'web_portal').slice(0, 50),
      base_url: String(submission.url || '').trim(),
      sync_interval_minutes: 1440,
      is_enabled: true,
      last_status: 'pending',
      record_count: 0,
      updated_at: nowIso,
    };
    await upsertRows('data_sources', [srcRow], { chunkSize: 10 });
    registeredSource = srcRow;
  }

  if (typeof clearReadCaches === 'function') clearReadCaches();

  return {
    submission,
    registered_source: registeredSource,
  };
}
