import { AudioEngine } from './audio.js';
import { Hotkeys } from './hotkeys.js';
import { OverlayView } from './overlay.js';
import { WSClient } from './ws-client.js';

const listenToggle = document.getElementById('listenToggle');
const pttToggle = document.getElementById('pttToggle');
const clearOverlay = document.getElementById('clearOverlay');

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
};

function render() {
  listenToggle.textContent = state.listening ? 'Stop Listening' : 'Start Listening';
  listenToggle.classList.toggle('active', state.listening);

  pttToggle.textContent = state.pttEnabled ? 'PTT: On' : 'PTT: Off';
  pttToggle.classList.toggle('active', state.pttEnabled);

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
      overlay.setHint(`Error de microfono: ${error.message}`);
      return;
    }
  }

  state.listening = enabled;
  audio.setListening(enabled);
  wsClient.send('control.listen', { enabled });

  if (enabled) {
    overlay.setHint('Escuchando... habla y haz pausas cortas para enviar');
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
    overlay.setHint('PTT activo: manten Space para hablar');
  } else {
    overlay.setHint('Modo continuo con VAD activo');
  }

  render();
}

function setPttPressed(pressed) {
  audio.setPttPressed(pressed);
  wsClient.send('control.ptt', { pressed });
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
