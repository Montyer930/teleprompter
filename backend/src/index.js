import http from 'node:http';
import express from 'express';
import { WebSocketServer } from 'ws';
import { config, validateConfig } from './config.js';
import { createOpenAIClient } from './openai.js';
import { RealtimePipeline } from './pipeline.js';
import { ClientEvents, parseJsonPayload, sendError, sendEvent, ServerEvents } from './protocol.js';
import { createSession, getQueueDepth } from './session.js';

validateConfig();

const app = express();
app.use(
  express.static(config.frontendDir, {
    etag: false,
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
    },
  }),
);

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    ts: new Date().toISOString(),
  });
});

app.get('/client-config', (_req, res) => {
  res.json({
    vadSilenceMs: config.vadSilenceMs,
  });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const openaiClient = createOpenAIClient(config.openaiApiKey);

function emitState(session) {
  sendEvent(session.ws, ServerEvents.STATE, {
    listening: session.listening,
    pttEnabled: session.pttEnabled,
    connected: true,
    queueDepth: getQueueDepth(session),
  });
}

const pipeline = new RealtimePipeline({
  config,
  openaiClient,
  emitState,
});

process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});

process.on('uncaughtException', (error) => {
  console.error('[uncaughtException]', error);
});

wss.on('connection', (ws) => {
  const session = createSession(ws);
  emitState(session);

  ws.on('message', (rawData, isBinary) => {
    if (isBinary) {
      if (!session.pendingMeta) {
        sendError(
          ws,
          'AUDIO_META_MISSING',
          'Se recibio audio binario sin audio.meta previo',
          false,
        );
        return;
      }

      const meta = session.pendingMeta;
      session.pendingMeta = null;

      if (!session.listening) {
        return;
      }

      pipeline.enqueueUtterance(session, {
        utteranceId: meta.utteranceId,
        mime: meta.mime,
        source: meta.source,
        durationMs: meta.durationMs,
        capturedAtMs: meta.capturedAtMs,
        audioBuffer: Buffer.from(rawData),
      });

      return;
    }

    const payload = parseJsonPayload(rawData.toString());
    if (!payload || typeof payload.type !== 'string') {
      sendError(ws, 'BAD_PAYLOAD', 'Mensaje WS invalido', false);
      return;
    }

    switch (payload.type) {
      case ClientEvents.CONTROL_LISTEN: {
        session.listening = Boolean(payload.enabled);

        if (!session.listening) {
          pipeline.stopSession(session);
        }

        emitState(session);
        break;
      }

      case ClientEvents.CONTROL_MODE: {
        session.pttEnabled = Boolean(payload.pttEnabled);
        emitState(session);
        break;
      }

      case ClientEvents.CONTROL_PTT: {
        session.pttPressed = Boolean(payload.pressed);
        emitState(session);
        break;
      }

      case ClientEvents.AUDIO_META: {
        const allowedSource = new Set([
          'interview_tab',
          'microphone',
          'mic_fallback',
        ]);
        const normalizedMime = String(payload.mime || '').toLowerCase();
        const mimeAllowed =
          normalizedMime.startsWith('audio/webm') ||
          normalizedMime.startsWith('video/webm') ||
          normalizedMime.startsWith('audio/mp4') ||
          normalizedMime.startsWith('video/mp4');

        if (
          !payload.utteranceId ||
          !mimeAllowed ||
          !allowedSource.has(payload.source)
        ) {
          sendError(
            ws,
            'BAD_AUDIO_META',
            `audio.meta invalido (mime=${normalizedMime || 'none'}, source=${payload.source || 'none'})`,
            false,
          );
          return;
        }

        session.pendingMeta = {
          utteranceId: payload.utteranceId,
          mime: payload.mime,
          source: payload.source,
          durationMs: Number(payload.durationMs) || 0,
          capturedAtMs: Number(payload.capturedAtMs) || Date.now(),
        };

        break;
      }

      default:
        sendError(ws, 'UNKNOWN_EVENT', `Evento no soportado: ${payload.type}`, false);
    }
  });

  ws.on('close', () => {
    pipeline.stopSession(session);
  });

  ws.on('error', (error) => {
    console.error('[ws:error]', error.message);
  });
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(
      `Puerto ${config.port} en uso. Cierra el proceso previo o cambia PORT en .env.`,
    );
    process.exitCode = 1;
    return;
  }

  console.error('[server:error]', error);
});

server.listen(config.port, () => {
  console.log(`teleprompter server listo en http://localhost:${config.port}`);
});
