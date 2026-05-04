import { performance } from 'node:perf_hooks';

export function nowMs() {
  return performance.now();
}

export function stageDurationMs(startMs) {
  return Math.max(0, Math.round(nowMs() - startMs));
}

export function logLatency(sessionId, stage, latencyMs, extra = {}) {
  const payload = {
    ts: new Date().toISOString(),
    sessionId,
    stage,
    latencyMs,
    ...extra,
  };

  console.log('[latency]', JSON.stringify(payload));
}
