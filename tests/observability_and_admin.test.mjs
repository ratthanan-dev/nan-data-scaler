import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNextFailureState,
  evaluateConnectorHealth,
  dispatchFailureAlerts,
} from '../server/lib/observability.mjs';
import { listAllSubmissions, reviewSubmission } from '../server/lib/admin_moderation.mjs';

describe('observability', () => {
  it('increments and resets consecutive_failures accurately', () => {
    const fail1 = computeNextFailureState({ consecutive_failures: 2 }, { ok: false, error: 'timeout' });
    assert.equal(fail1.consecutive_failures, 3);
    assert.equal(fail1.last_status, 'error');

    const okReset = computeNextFailureState(fail1, { ok: true });
    assert.equal(okReset.consecutive_failures, 0);
    assert.equal(okReset.recovered, true);
    assert.equal(okReset.last_status, 'ok');
  });

  it('evaluates critical health and dispatches webhook alerts', async () => {
    const health = evaluateConnectorHealth({
      sources: [
        { id: 'nan_ckan', province_slug: 'nan', name: 'CKAN', last_status: 'error', consecutive_failures: 4, is_enabled: true },
        { id: 'nan_env', province_slug: 'nan', name: 'Env', last_status: 'ok', last_synced_at: new Date().toISOString(), is_enabled: true },
      ],
      failureThreshold: 3,
    });
    assert.equal(health.overall_status, 'critical');
    assert.equal(health.critical_alert_count, 1);

    let webhookBody = null;
    const disp = await dispatchFailureAlerts(health.consecutive_alerts, {
      webhookUrl: 'https://hooks.example.test/alert',
      threshold: 3,
      env: {},
      fetchImpl: async (_url, init) => {
        webhookBody = JSON.parse(init.body);
        return { ok: true, status: 200 };
      },
      logger: { warn() {} },
    });
    assert.equal(disp.sent, true);
    assert.equal(disp.webhook_ok, true);
    assert.equal(webhookBody.alert_count, 1);
  });
});

describe('admin_moderation', () => {
  it('lists submissions and registers approved community source into data_sources', async () => {
    const upserted = [];
    const list = await listAllSubmissions(
      { status: 'pending' },
      {
        adminPostgrest: async () => [{ id: 7, province_slug: 'nan', title: 'อบจ.น่าน Open Data', url: 'https://nanpao.go.th', status: 'pending' }],
      }
    );
    assert.equal(list.length, 1);

    let patchCalls = 0;
    const reviewed = await reviewSubmission(
      7,
      { status: 'approved', review_notes: 'checked ok', register_source: true, reviewer: 'admin@test' },
      {
        adminPostgrest: async (_path, opts) => {
          patchCalls++;
          // Simulate pre-migration missing column on first call, succeed on fallback
          if (patchCalls === 1 && opts.body.review_notes !== undefined) {
            throw new Error('Could not find the review_notes column (PGRST204)');
          }
          return [{ id: 7, province_slug: 'nan', title: 'อบจ.น่าน Open Data', agency: 'อบจ.น่าน', url: 'https://nanpao.go.th', source_type: 'web_portal', status: 'approved' }];
        },
        upsertRows: async (tbl, rows) => {
          upserted.push({ tbl, rows });
        },
        clearReadCaches: () => {},
      }
    );
    assert.equal(reviewed.submission.status, 'approved');
    assert.equal(reviewed.registered_source.id, 'nan_community_7');
    assert.equal(upserted[0].tbl, 'data_sources');
  });
});
