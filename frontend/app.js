import { AudioEngine } from './audio.js';
import { Hotkeys } from './hotkeys.js';
import { OverlayView } from './overlay.js';
import { WSClient } from './ws-client.js';

const listenToggle = document.getElementById('listenToggle');
const pttToggle = document.getElementById('pttToggle');
const clearOverlay = document.getElementById('clearOverlay');
const connectInterview = document.getElementById('connectInterview');
const sourceBadge = document.getElementById('sourceBadge');

const overlay = new OverlayView({
  outputEl: document.getElementById('streamOutput'),
  statusEl: document.getElementById('statusBadge'),
  hintEl: document.getElementById('hintText'),
});

const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const wsClient = new WSClient(`${wsProtocol}//${window.location.host}/ws`);
const audio = new AudioEngine({ vadSilenceMs: 450 });
const hotkeys = new Hotkeys();

const state = {
  connected: false,
  listening: false,
  pttEnabled: false,
  queueDepth: 0,
  source: 'microphone',
};

function sourceLabel(source) {
  if (source === 'interview_tab') {
    return 'Interview Tab';
  }

  if (source === 'mic_fallback') {
    return 'Mic Fallback';
  }

  return 'Mic';
}

function render() {
  listenToggle.textContent = state.listening ? 'Stop Listening' : 'Start Listening';
  listenToggle.classList.toggle('active', state.listening);

  pttToggle.textContent = state.pttEnabled ? 'PTT: On' : 'PTT: Off';
  if (state.source === 'interview_tab' && state.pttEnabled) {
    pttToggle.textContent = 'PTT: On (inactive en tab)';
  }
  pttToggle.classList.toggle('active', state.pttEnabled);

  connectInterview.classList.toggle('active', state.source === 'interview_tab');
  connectInterview.textContent =
    state.source === 'interview_tab'
      ? 'Audio de entrevista conectado'
      : 'Conectar audio de entrevista';

  sourceBadge.textContent = `Source: ${sourceLabel(state.source)}`;
  sourceBadge.classList.remove('interview', 'fallback');

  if (state.source === 'interview_tab') {
    sourceBadge.classList.add('interview');
  }

  if (state.source === 'mic_fallback') {
    sourceBadge.classList.add('fallback');
  }

  hotkeys.setPttEnabled(state.pttEnabled);

  if (state.connected) {
    if (state.queueDepth > 0) {
      overlay.setProcessing(true);
    } else {
      overlay.setConnection(true);
    }
  }
}

async function setListening(enabled) {
  if (enabled) {
    if (!state.connected) {
      overlay.setHint('Esperando conexion WebSocket...');
      return;
    }

    try {
      await audio.ensureReady();
    } catch (error) {
      overlay.setHint(`Error de audio: ${error.message}`);
      return;
    }
  }

  state.listening = enabled;
  audio.setListening(enabled);
  wsClient.send('control.listen', { enabled });

  if (enabled) {
    overlay.setHint('Escuchando entrevista... pausas cortas para responder rapido');
  } else {
    overlay.setHint('Escucha detenida');
  }

  render();
}

function setPttEnabled(enabled) {
  state.pttEnabled = enabled;
  audio.setPttEnabled(enabled);
  wsClient.send('control.mode', { pttEnabled: enabled });

  if (enabled) {
    if (state.source === 'interview_tab') {
      overlay.setHint('PTT activo pero inactivo mientras la fuente es Interview Tab');
    } else {
      overlay.setHint('PTT activo: manten Space para hablar');
    }
  } else {
    overlay.setHint('Modo continuo con VAD activo');
  }

  render();
}

function setPttPressed(pressed) {
  audio.setPttPressed(pressed);
  wsClient.send('control.ptt', { pressed });
}

async function connectInterviewAudio() {
  try {
    const result = await audio.connectInterviewAudio();

    if (result.fallback) {
      overlay.setHint('No hubo audio de pestana. Se activo Mic Fallback.');
    } else {
      overlay.setHint('Audio de entrevista conectado. Presiona Start Listening para comenzar.');
    }
  } catch (error) {
    overlay.setHint(`No se pudo conectar audio de entrevista: ${error.message}`);
  }

  render();
}

listenToggle.addEventListener('click', () => {
  setListening(!state.listening);
});

pttToggle.addEventListener('click', () => {
  setPttEnabled(!state.pttEnabled);
});

clearOverlay.addEventListener('click', () => {
  overlay.clear();
});

connectInterview.addEventListener('click', () => {
  connectInterviewAudio();
});

hotkeys.addEventListener('toggle-listen', () => {
  setListening(!state.listening);
});

hotkeys.addEventListener('toggle-ptt', () => {
  setPttEnabled(!state.pttEnabled);
});

hotkeys.addEventListener('clear-overlay', () => {
  overlay.clear();
});

hotkeys.addEventListener('ptt-hold', (event) => {
  if (!state.pttEnabled || !state.listening) {
    return;
  }

  setPttPressed(event.detail.pressed);
});

audio.addEventListener('utterance', (event) => {
  const sent = wsClient.sendUtterance(event.detail);

  if (!sent) {
    overlay.setHint('WS desconectado: audio descartado');
  }
});

audio.addEventListener('sourcechange', (event) => {
  state.source = event.detail.source;

  if (state.source === 'interview_tab') {
    overlay.setHint('Fuente activa: Interview Tab');
  } else if (state.source === 'mic_fallback') {
    overlay.setHint('Fuente activa: Mic Fallback');
  } else {
    overlay.setHint('Fuente activa: Mic');
  }

  render();
});

audio.addEventListener('notice', (event) => {
  overlay.setHint(event.detail.message);
});

audio.addEventListener('error', (event) => {
  overlay.setHint(event.detail.message);
});

wsClient.addEventListener('status', (event) => {
  state.connected = event.detail.connected;

  if (!state.connected) {
    overlay.setConnection(false);
  } else {
    overlay.setConnection(true);
    wsClient.send('control.listen', { enabled: state.listening });
    wsClient.send('control.mode', { pttEnabled: state.pttEnabled });
  }

  render();
});

wsClient.addEventListener('message', (event) => {
  const payload = event.detail;

  switch (payload.type) {
    case 'state':
      state.queueDepth = Number(payload.queueDepth) || 0;
      if (typeof payload.listening === 'boolean') {
        state.listening = payload.listening;
      }
      if (typeof payload.pttEnabled === 'boolean') {
        state.pttEnabled = payload.pttEnabled;
      }
      render();
      break;

    case 'assistant.start':
      overlay.startResponse(payload.responseId);
      break;

    case 'assistant.delta':
      overlay.appendDelta(payload.responseId, payload.textDelta || '');
      break;

    case 'assistant.skipped':
      overlay.setHint(`Entrada omitida (${payload.reason}): ${payload.text || 'sin texto'}`);
      break;

    case 'assistant.done':
      state.queueDepth = 0;
      render();
      break;

    case 'error':
      overlay.setHint(`${payload.code}: ${payload.message}`);
      break;

    default:
      break;
  }
});

wsClient.connect();
render();

fetch('/client-config')
  .then((response) => response.json())
  .then((clientConfig) => {
    if (Number.isFinite(clientConfig.vadSilenceMs)) {
      audio.vadSilenceMs = clientConfig.vadSilenceMs;
    }
  })
  .catch(() => {
    // Keep defaults when config cannot be loaded.
  });
