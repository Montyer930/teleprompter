export const ClientEvents = Object.freeze({
  CONTROL_LISTEN: 'control.listen',
  CONTROL_MODE: 'control.mode',
  CONTROL_PTT: 'control.ptt',
  AUDIO_META: 'audio.meta',
});

export const ServerEvents = Object.freeze({
  STATE: 'state',
  TRANSCRIPT_FINAL: 'transcript.final',
  ASSISTANT_START: 'assistant.start',
  ASSISTANT_DELTA: 'assistant.delta',
  ASSISTANT_SKIPPED: 'assistant.skipped',
  ASSISTANT_DONE: 'assistant.done',
  ERROR: 'error',
});

export function parseJsonPayload(rawData) {
  try {
    return JSON.parse(rawData);
  } catch {
    return null;
  }
}

export function sendEvent(ws, type, payload = {}) {
  if (ws.readyState !== 1) {
    return;
  }

  ws.send(
    JSON.stringify({
      type,
      ...payload,
    }),
  );
}

export function sendError(ws, code, message, retryable = false) {
  sendEvent(ws, ServerEvents.ERROR, {
    code,
    message,
    retryable,
  });
}
