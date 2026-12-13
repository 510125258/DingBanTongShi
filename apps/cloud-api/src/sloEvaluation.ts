import type { SloConfig } from '@dingbantongshi/cloud-domain';

import type { CloudStore } from './store.js';
import { buildTenantMetrics, defaultSloConfig, type SloAlert } from './observability.js';
import { deliverSloWebhook, type AlertDeliveryResult } from './sloAlerts.js';

export interface SloEvaluationOptions {
  now?: number;
  windowMs?: number;
  manual?: boolean;
  offlineMs?: number;
  actor?: string;
  webhookSecret?: string | null;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export interface SloEvaluationResult {
  config: SloConfig;
  metrics: ReturnType<typeof buildTenantMetrics>;
  delivery: (AlertDeliveryResult & { skipped?: boolean }) | null;
  fingerprint: string;
  changed: boolean;
}

export function sloAlertsFingerprint(alerts: SloAlert[]): string {
  return alerts
    .map((alert) => `${alert.code}:${alert.actual}`)
    .sort()
    .join('|');
}

/** Evaluate one tenant and optionally deliver a deduplicated webhook alert. */
export async function evaluateTenantSlo(
  store: CloudStore,
  tenantId: string,
  options: SloEvaluationOptions = {},
): Promise<SloEvaluationResult> {
  const now = options.now ?? Date.now();
  const configIndex = store.sloConfigs.findIndex((item) => item.tenantId === tenantId);
  const config = configIndex >= 0 ? store.sloConfigs[configIndex]! : defaultSloConfig(tenantId);
  const metrics = buildTenantMetrics({
    summaries: store.tenantSummaries(tenantId),
    queueItems: store.queueItems.filter((item) => item.tenantId === tenantId),
    robots: store.robots.filter((item) => item.tenantId === tenantId),
    artifacts: store.artifacts.filter((item) => item.tenantId === tenantId),
    slo: config,
    from: now - (options.windowMs ?? 24 * 60 * 60 * 1000),
    to: now,
    now,
    offlineMs: options.offlineMs,
  });
  const fingerprint = sloAlertsFingerprint(metrics.alerts);
  let delivery: (AlertDeliveryResult & { skipped?: boolean }) | null = null;

  if (config.enabled && config.webhookUrl && metrics.alerts.length > 0) {
    const lastAlert = config.lastAlertAt ? new Date(config.lastAlertAt).getTime() : 0;
    const cooldownActive =
      !options.manual &&
      config.lastAlertFingerprint === fingerprint &&
      now - lastAlert < config.alertCooldownMs;
    if (cooldownActive) {
      delivery = { sent: false, attempts: 0, skipped: true };
    } else {
      delivery = await deliverSloWebhook(
        config.webhookUrl,
        {
          tenantId,
          checkedAt: new Date(now).toISOString(),
          alerts: metrics.alerts,
          metrics,
        },
        {
          ...(options.webhookSecret ? { secret: options.webhookSecret } : {}),
          ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
          ...(options.sleep ? { sleep: options.sleep } : {}),
        },
      );
      const updated: SloConfig = {
        ...config,
        lastAlertAt: new Date(now).toISOString(),
        lastAlertFingerprint: fingerprint,
        lastAlertStatus: delivery.sent ? 'sent' : 'failed',
        lastAlertError: delivery.error ?? null,
      };
      if (configIndex >= 0) store.sloConfigs[configIndex] = updated;
      else store.sloConfigs.push(updated);
      return {
        config: updated,
        metrics,
        delivery,
        fingerprint,
        changed: true,
      };
    }
  } else if (metrics.alerts.length === 0 && config.lastAlertFingerprint) {
    const updated: SloConfig = { ...config, lastAlertFingerprint: null };
    if (configIndex >= 0) store.sloConfigs[configIndex] = updated;
    return { config: updated, metrics, delivery, fingerprint, changed: configIndex >= 0 };
  }

  return { config, metrics, delivery, fingerprint, changed: false };
}
