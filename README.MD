# Teleprompter Realtime

Aplicación local tipo teleprompter para entrevistas técnicas:
- Captura de audio de entrevista desde pestaña del navegador (Chrome/Edge) con fallback a micrófono
- Transcripción STT en backend (modelo rápido por defecto + fallback Whisper)
- Prompting a GPT-4o mini
- Respuesta en streaming por WebSocket
- Overlay flotante con texto grande, autoscroll y hotkeys

## Stack

- Backend: Node.js + Express + `ws`
- Frontend: Web overlay (HTML/CSS/JS)
- OpenAI SDK oficial (`openai`)

## Requisitos

- Node.js 18+
- API key de OpenAI

## Configuración

1. Crear variables de entorno:

```bash
cp .env.example .env
```

2. Editar `.env` y definir al menos:

```bash
OPENAI_API_KEY=...
```

3. Instalar dependencias y ejecutar:

```bash
npm install
npm run dev
```

Modo con autoreload (opcional):

```bash
npm --workspace backend run dev:watch
```

4. Abrir:

```text
http://localhost:8787
```

## Flujo recomendado de entrevista

1. Clic en `Conectar audio de entrevista`.
2. En el picker de compartir, elegir `Chrome Tab` y activar `Share tab audio`.
3. Clic en `Start Listening`.
4. Leer respuestas en overlay (streaming).

Si no hay audio compartido, el sistema cae a `Mic Fallback`.

## Variables de entorno

- `OPENAI_API_KEY`: API key de OpenAI (obligatoria)
- `PORT`: puerto HTTP/WS (default `8787`)
- `OPENAI_STT_MODEL`: default `gpt-4o-mini-transcribe`
- `OPENAI_CHAT_MODEL`: default `gpt-4o-mini`
- `ANSWER_LANGUAGE`: idioma de respuesta del asistente (default `es`)
- `OPENAI_INPUT_LANGUAGE`: idioma ISO-639-1 (`en`, `es`, etc.)
- `MAX_CONTEXT_TURNS`: contexto de conversación (default `3`)
- `MAX_OUTPUT_TOKENS`: máximo de tokens de salida (default `120`)
- `VAD_SILENCE_MS`: silencio para corte VAD en ms (default `450`)
- `MIN_TRANSCRIPT_CHARS`: mínimo de caracteres para enviar a GPT (default `12`)
- `MIN_TRANSCRIPT_WORDS`: mínimo de palabras para enviar a GPT (default `3`)
- `TRANSCRIPT_FILTER_FILLERS`: filtrar fillers (`ok`, `vale`, `uh`, etc.) (default `true`)
- `REQUEST_TIMEOUT_MS`: timeout por llamada OpenAI (default `30000`)

## Hotkeys

- `Ctrl+Shift+L`: activar/desactivar escucha
- `Ctrl+Shift+P`: activar/desactivar push-to-talk
- `Space` (mantener): hablar en modo PTT
- `Ctrl+Shift+C`: limpiar overlay
