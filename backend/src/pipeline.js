import { buildInputMessages, getQueueDepth, rememberTurn } from './session.js';
import { logLatency, nowMs, stageDurationMs } from './metrics.js';
import { sendError, sendEvent, ServerEvents } from './protocol.js';
import { streamAssistantResponse, transcribeAudio } from './openai.js';

const FILLER_PHRASES = new Set([
  'ok',
  'okay',
  'vale',
  'va',
  'uh',
  'um',
  'mmm',
  'mm',
  'aja',
  'aja si',
  'si',
  'claro',
  'bien',
  'ya',
  'listo',
  'perfecto',
  'gracias',
  'dale',
]);

function isAbort(error) {
  return (
    error?.name === 'AbortError' ||
    error?.name === 'TimeoutError' ||
    String(error?.message || '').toLowerCase().includes('aborted')
  );
}

function normalizeForComparison(text) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyTranscript(text, config) {
  const trimmed = (text || '').trim();

  if (!trimmed) {
    return { skip: true, reason: 'empty', text: '' };
  }

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (
    trimmed.length < config.minTranscriptChars ||
    words.length < config.minTranscriptWords
  ) {
    return { skip: true, reason: 'short', text: trimmed };
  }

  if (config.transcriptFilterFillers) {
    const normalized = normalizeForComparison(trimmed);

    if (FILLER_PHRASES.has(normalized)) {
      return { skip: true, reason: 'filler', text: trimmed };
    }
  }

  return { skip: false, reason: null, text: trimmed };
}

function timeoutSignal(timeoutMs) {
  return AbortSignal.timeout(timeoutMs);
}

function mergedSignal(userSignal, timeoutMs) {
  return AbortSignal.any([userSignal, timeoutSignal(timeoutMs)]);
}

export class RealtimePipeline {
  constructor({ config, openaiClient, emitState }) {
    this.config = config;
    this.openaiClient = openaiClient;
    this.emitState = emitState;
  }

  enqueueUtterance(session, utterance) {
    session.pendingUtterance = utterance;

    if (session.currentAbortController) {
      session.currentAbortController.abort('superseded_by_new_audio');
    }

    this.emitState(session);
    this.drainQueue(session).catch((error) => {
      sendError(session.ws, 'PIPELINE_FATAL', error.message || 'Pipeline error', true);
      this.emitState(session);
    });
  }

  stopSession(session) {
    session.pendingUtterance = null;

    if (session.currentAbortController) {
      session.currentAbortController.abort('session_stopped');
    }

    this.emitState(session);
  }

  async drainQueue(session) {
    if (session.processing) {
      return;
    }

    session.processing = true;
    this.emitState(session);

    try {
      while (session.pendingUtterance) {
        const utterance = session.pendingUtterance;
        session.pendingUtterance = null;
        await this.processUtterance(session, utterance);
      }
    } finally {
      session.processing = false;
      session.currentAbortController = null;
      this.emitState(session);
    }
  }

  async processUtterance(session, utterance) {
    if (!session.listening) {
      return;
    }

    const sttController = new AbortController();
    session.currentAbortController = sttController;

    const sttSignal = mergedSignal(sttController.signal, this.config.requestTimeoutMs);

    let transcript;
    let sttModelUsed = this.config.openaiSttModel;

    try {
      transcript = await transcribeAudio({
        client: this.openaiClient,
        audioBuffer: utterance.audioBuffer,
        mime: utterance.mime,
        model: sttModelUsed,
        language: this.config.openaiInputLanguage,
        signal: sttSignal,
      });
    } catch (error) {
      if (isAbort(error)) {
        return;
      }

      if (sttModelUsed !== 'whisper-1') {
        try {
          sttModelUsed = 'whisper-1';
          transcript = await transcribeAudio({
            client: this.openaiClient,
            audioBuffer: utterance.audioBuffer,
            mime: utterance.mime,
            model: sttModelUsed,
            language: this.config.openaiInputLanguage,
            signal: sttSignal,
          });
        } catch (fallbackError) {
          if (isAbort(fallbackError)) {
            return;
          }

          sendError(
            session.ws,
            'STT_ERROR',
            fallbackError.message || 'No se pudo transcribir audio',
            true,
          );
          return;
        }
      } else {
        sendError(session.ws, 'STT_ERROR', error.message || 'No se pudo transcribir audio', true);
        return;
      }
    }

    if (!transcript) {
      return;
    }

    const captureToSttMs = Math.max(0, Date.now() - utterance.capturedAtMs);
    logLatency(session.id, 'capture_to_stt', captureToSttMs, {
      model: sttModelUsed,
      durationMs: utterance.durationMs,
      source: utterance.source || 'microphone',
    });

    sendEvent(session.ws, ServerEvents.TRANSCRIPT_FINAL, {
      utteranceId: utterance.utteranceId,
      text: transcript,
      latencyMs: captureToSttMs,
      source: utterance.source || 'microphone',
    });

    if (session.pendingUtterance) {
      return;
    }

    const transcriptCheck = classifyTranscript(transcript, this.config);
    if (transcriptCheck.skip) {
      sendEvent(session.ws, ServerEvents.ASSISTANT_SKIPPED, {
        reason: transcriptCheck.reason,
        text: transcriptCheck.text,
      });
      logLatency(session.id, 'assistant_skipped', 0, {
        reason: transcriptCheck.reason,
        source: utterance.source || 'microphone',
      });
      return;
    }

    const assistantController = new AbortController();
    session.currentAbortController = assistantController;

    const assistantStartMs = nowMs();
    const assistantSignal = mergedSignal(
      assistantController.signal,
      this.config.requestTimeoutMs,
    );

    const input = buildInputMessages(
      session,
      transcript,
      this.config.maxContextTurns,
      this.config.systemPrompt,
    );

    let responseId = `resp_local_${Date.now()}`;
    let firstDeltaSent = false;

    sendEvent(session.ws, ServerEvents.ASSISTANT_START, {
      responseId,
    });

    try {
      const result = await streamAssistantResponse({
        client: this.openaiClient,
        model: this.config.openaiChatModel,
        input,
        maxOutputTokens: this.config.maxOutputTokens,
        signal: assistantSignal,
        onStart: (streamResponseId) => {
          responseId = streamResponseId || responseId;
        },
        onDelta: (streamResponseId, textDelta) => {
          if (streamResponseId) {
            responseId = streamResponseId;
          }

          if (!firstDeltaSent) {
            firstDeltaSent = true;
            const sttToFirstTokenMs = stageDurationMs(assistantStartMs);
            logLatency(session.id, 'stt_to_first_token', sttToFirstTokenMs, {
              model: this.config.openaiChatModel,
            });
          }

          sendEvent(session.ws, ServerEvents.ASSISTANT_DELTA, {
            responseId,
            textDelta,
          });
        },
      });

      const totalMs = Math.max(0, Date.now() - utterance.capturedAtMs);
      logLatency(session.id, 'total_utterance', totalMs, {
        model: this.config.openaiChatModel,
        source: utterance.source || 'microphone',
      });

      rememberTurn(
        session,
        transcript,
        result.fullText,
        this.config.maxContextTurns,
      );

      sendEvent(session.ws, ServerEvents.ASSISTANT_DONE, {
        responseId: result.responseId || responseId,
        fullText: result.fullText,
        usage: result.usage,
        latencyMs: totalMs,
      });
    } catch (error) {
      if (isAbort(error)) {
        return;
      }

      sendError(
        session.ws,
        'ASSISTANT_ERROR',
        error.message || 'No se pudo generar respuesta',
        true,
      );
    } finally {
      this.emitState(session);
      logLatency(session.id, 'queue_depth', getQueueDepth(session));
    }
  }
}
