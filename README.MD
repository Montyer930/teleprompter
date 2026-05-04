# Teleprompter Realtime

Aplicación local tipo teleprompter para entrevistas técnicas:
- Captura de micrófono en browser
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

## Variables de entorno

- `OPENAI_API_KEY`: API key de OpenAI (obligatoria)
- `PORT`: puerto HTTP/WS (default `8787`)
- `OPENAI_STT_MODEL`: default `gpt-4o-mini-transcribe`
- `OPENAI_CHAT_MODEL`: default `gpt-4o-mini`
- `OPENAI_INPUT_LANGUAGE`: idioma ISO-639-1 (`en`, `es`, etc.)
- `MAX_CONTEXT_TURNS`: contexto de conversación (default `3`)
- `MAX_OUTPUT_TOKENS`: máximo de tokens de salida (default `120`)
- `VAD_SILENCE_MS`: silencio para corte VAD en ms (default `450`)
- `REQUEST_TIMEOUT_MS`: timeout por llamada OpenAI (default `30000`)

## Hotkeys

- `Ctrl+Shift+L`: activar/desactivar escucha
- `Ctrl+Shift+P`: activar/desactivar push-to-talk
- `Space` (mantener): hablar en modo PTT
- `Ctrl+Shift+C`: limpiar overlay
