/**
 * Connector failure tracking, health evaluation, and webhook/CI alert dispatch.
 */

export function computeNextFailureState(prevSource, runResult, nowIso = new Date().toISOString()) {
  const ok = Boolean(runResult?.ok);
  const prevCount = Math.max(0, Number(prevSource?.consecutive_failures) || 0);
  if (ok) {
    return {
      consecutive_failures: 0,
      last_error: null,
      last_status: runResult?.note ? 'skipped' : 'ok',
      last_synced_at: nowIso,
      recovered: prevCount > 0,
      previous_failures: prevCount,
    };
  }
  const errMsg = String(runResult?.error || runResult?.note || 'unknown error').slice(0, 500);
  return {
    consecutive_failures: prevCount + 1,
    last_error: errMsg,
    last_status: 'error',
    last_synced_at: nowIso,
    recovered: false,
    previous_failures: prevCount,
  };
}

function inferTrailingFailuresFromRuns(syncRuns = [], provinceSlug) {
  const relevant = syncRuns
    .filter((r) => r.province_slug === provinceSlug)
    .sort((a, b) => (new Date(b.started_at || 0).getTime() || 0) - (new Date(a.started_at || 0).getTime() || 0));
  let streak = 0;
  let lastError = null;
  for (const run of relevant) {
    if (run.status === 'failed') {
      streak++;
      if (!lastError && run.error_message) lastError = String(run.error_message).slice(0, 500);
    } else {
      break;
    }
  }
  return { streak, lastError };
}

export function evaluateConnectorHealth({
  sources = [],
  syncRuns = [],
  alerts = [],
  failureThreshold = 3,
  staleHours = 48,
  nowMs = Date.now(),
} = {}) {
  const threshold = Math.max(1, Number(failureThreshold) || 3);
  const staleMs = Math.max(1, Number(staleHours) || 48) * 60 * 60 * 1000;

  let healthyCount = 0;
  let skippedCount = 0;
  let pendingCount = 0;
  let failingCount = 0;
  let staleCount = 0;

  const failingSources = [];
  const staleSources = [];
  const consecutiveAlerts = [];

  for (const s of sources) {
    if (s.is_enabled === false) continue;
    const status = String(s.last_status || 'pending').toLowerCase();
    const syncedAtMs = s.last_synced_at ? new Date(s.last_synced_at).getTime() : 0;
    const isStale = syncedAtMs > 0 && nowMs - syncedAtMs > staleMs;

    let streak = Number(s.consecutive_failures) || 0;
    let lastError = s.last_error || null;
    if (status === 'error' && streak === 0) {
      const inferred = inferTrailingFailuresFromRuns(syncRuns, s.province_slug);
      streak = Math.max(1, inferred.streak);
      if (!lastError) lastError = inferred.lastError;
    }

    if (status === 'ok') {
      healthyCount++;
      if (isStale) {
        staleCount++;
        staleSources.push({
          id: s.id,
          province_slug: s.province_slug,
          name: s.name,
          last_synced_at: s.last_synced_at,
          hours_since_sync: Math.round((nowMs - syncedAtMs) / 3_600_000),
        });
      }
    } else if (status === 'skipped') {
      skippedCount++;
    } else if (status === 'error') {
      failingCount++;
      const entry = {
        id: s.id,
        province_slug: s.province_slug,
        name: s.name,
        agency: s.agency,
        source_type: s.source_type,
        consecutive_failures: streak,
        last_error: lastError,
        last_synced_at: s.last_synced_at,
        severity: streak >= threshold ? 'critical' : 'warning',
      };
      failingSources.push(entry);
      if (streak >= threshold) consecutiveAlerts.push(entry);
    } else {
      pendingCount++;
    }
  }

  failingSources.sort((a, b) => b.consecutive_failures - a.consecutive_failures);
  consecutiveAlerts.sort((a, b) => b.consecutive_failures - a.consecutive_failures);
  staleSources.sort((a, b) => b.hours_since_sync - a.hours_since_sync);

  const enabledTotal = healthyCount + skippedCount + pendingCount + failingCount;
  const openDbAlerts = (alerts || []).filter((a) => !a.status || a.status === 'open');
  let overallStatus = 'healthy';
  if (consecutiveAlerts.length > 0 || openDbAlerts.some((a) => a.severity === 'critical')) {
    overallStatus = 'critical';
  } else if (failingCount > 0 || (enabledTotal > 0 && staleCount / enabledTotal > 0.1)) {
    overallStatus = 'degraded';
  }

  return {
    overall_status: overallStatus,
    failure_threshold: threshold,
    stale_hours_threshold: Number(staleHours) || 48,
    total_sources: enabledTotal,
    healthy_count: healthyCount,
    skipped_count: skippedCount,
    pending_count: pendingCount,
    failing_count: failingCount,
    stale_count: staleCount,
    critical_alert_count: consecutiveAlerts.length,
    failing_sources: failingSources.slice(0, 40),
    stale_sources: staleSources.slice(0, 40),
    consecutive_alerts: consecutiveAlerts.slice(0, 30),
    open_alerts: openDbAlerts.slice(0, 30),
    evaluated_at: new Date(nowMs).toISOString(),
  };
}

export async function dispatchFailureAlerts(
  alerts = [],
  {
    webhookUrl = process.env.ALERT_WEBHOOK_URL || '',
    threshold = Number(process.env.ALERT_FAILURE_THRESHOLD || 3),
    env = process.env,
    fetchImpl = fetch,
    logger = console,
  } = {}
) {
  const safeThreshold = Math.max(1, Number(threshold) || 3);
  const critical = (alerts || []).filter((a) => (Number(a.consecutive_failures) || 0) >= safeThreshold);
  if (critical.length === 0) {
    return { sent: false, webhook_ok: false, alert_count: 0, channels: [] };
  }

  const channels = [];
  const summaryLines = critical
    .slice(0, 10)
    .map((a) => `- [${a.province_slug}] ${a.id}: failed ${a.consecutive_failures}x (${String(a.last_error || '').slice(0, 120)})`);
  const summaryText = `⚠️ Thai Gov Data Hub Alert: ${critical.length} connector(s) failed >= ${safeThreshold} consecutive times\n${summaryLines.join('\n')}`;

  if (env.GITHUB_ACTIONS) {
    logger.warn?.(`::error title=Connector Failure Alert::${summaryText.replace(/\n/g, ' | ')}`);
    channels.push('github_actions');
  } else {
    logger.warn?.(`[observability] ${summaryText}`);
    channels.push('log');
  }

  let webhookOk = false;
  const cleanWebhook = String(webhookUrl || '').trim();
  if (cleanWebhook && /^https?:\/\//i.test(cleanWebhook)) {
    try {
      const res = await fetchImpl(cleanWebhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service: 'thailand-gov-data-hub',
          severity: 'critical',
          threshold: safeThreshold,
          alert_count: critical.length,
          text: summaryText,
          content: summaryText,
          alerts: critical.slice(0, 20),
          timestamp: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(8000),
      });
      webhookOk = res.ok;
      if (res.ok) channels.push('webhook');
    } catch (err) {
      logger.warn?.(`[observability] Webhook alert dispatch failed: ${err.message}`);
    }
  }

  return {
    sent: true,
    webhook_ok: webhookOk,
    alert_count: critical.length,
    channels,
  };
}
