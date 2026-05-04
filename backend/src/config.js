import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(currentDir, '..');
const projectRoot = path.resolve(backendDir, '..');

dotenv.config({ path: path.resolve(projectRoot, '.env') });

function asInt(value, fallback) {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asBool(value, fallback) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }

  const normalized = String(value).trim().toLowerCase();

  if (['1', 'true', 'yes', 'on'].includes(normalized)) {
    return true;
  }

  if (['0', 'false', 'no', 'off'].includes(normalized)) {
    return false;
  }

  return fallback;
}

const answerLanguage = (process.env.ANSWER_LANGUAGE ?? 'es').trim().toLowerCase();
const answerLanguagePrompt = answerLanguage === 'es' ? 'espanol' : answerLanguage;

export const config = Object.freeze({
  port: asInt(process.env.PORT, 8787),
  openaiApiKey: process.env.OPENAI_API_KEY ?? '',
  openaiSttModel: process.env.OPENAI_STT_MODEL ?? 'gpt-4o-mini-transcribe',
  openaiChatModel: process.env.OPENAI_CHAT_MODEL ?? 'gpt-4o-mini',
  answerLanguage,
  openaiInputLanguage: process.env.OPENAI_INPUT_LANGUAGE || undefined,
  maxContextTurns: Math.max(1, asInt(process.env.MAX_CONTEXT_TURNS, 3)),
  maxOutputTokens: Math.max(32, asInt(process.env.MAX_OUTPUT_TOKENS, 120)),
  vadSilenceMs: Math.max(200, asInt(process.env.VAD_SILENCE_MS, 450)),
  minTranscriptChars: Math.max(1, asInt(process.env.MIN_TRANSCRIPT_CHARS, 12)),
  minTranscriptWords: Math.max(1, asInt(process.env.MIN_TRANSCRIPT_WORDS, 3)),
  transcriptFilterFillers: asBool(process.env.TRANSCRIPT_FILTER_FILLERS, true),
  requestTimeoutMs: Math.max(5000, asInt(process.env.REQUEST_TIMEOUT_MS, 30000)),
  frontendDir: path.resolve(projectRoot, 'frontend'),
  systemPrompt:
    `Eres un copiloto para entrevistas tecnicas. Responde siempre en ${answerLanguagePrompt}. ` +
    'Formato obligatorio: respuesta directa en la primera linea y una razon tecnica breve en la segunda linea. ' +
    'Maximo 2 bullets cortos, sin relleno.',
});

export function validateConfig() {
  if (!config.openaiApiKey) {
    throw new Error('OPENAI_API_KEY no esta configurada. Copia .env.example a .env y define la key.');
  }
}
