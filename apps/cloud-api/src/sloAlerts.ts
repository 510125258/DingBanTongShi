import { createHmac } from 'node:crypto';

export interface AlertDeliveryResult {
  sent: boolean;
  attempts: number;
  status?: number;
  error?: string;
}

export interface AlertDeliveryOptions {
  attempts?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  secret?: string;
  timestamp?: string;
}

/** Deliver an SLO alert with bounded retries; safe to use from tests via fetchImpl. */
export async function deliverSloWebhook(
  url: string,
  payload: unknown,
  options: AlertDeliveryOptions = {},
): Promise<AlertDeliveryResult> {
  const attempts = Math.max(1, Math.min(5, options.attempts ?? 3));
  const timeoutMs = Math.max(1_000, options.timeoutMs ?? 10_000);
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const body = JSON.stringify(payload);
  let lastError = '';
  let lastStatus: number | undefined;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000).toString();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (options.secret) {
        headers['X-DingBanTongShi-Timestamp'] = timestamp;
        headers['X-DingBanTongShi-Signature'] =
          `sha256=${createHmac('sha256', options.secret).update(`${timestamp}.${body}`).digest('hex')}`;
      }
      const response = await fetchImpl(url, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      lastStatus = response.status;
      if (response.ok) {
        return { sent: true, attempts: attempt, status: response.status };
      }
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    if (attempt < attempts) await sleep(500 * attempt);
  }
  return {
    sent: false,
    attempts,
    ...(lastStatus === undefined ? {} : { status: lastStatus }),
    error: lastError || 'webhook delivery failed',
  };
}
