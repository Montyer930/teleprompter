export class WSClient extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    this.socket = null;
    this.reconnectDelayMs = 750;
    this.maxReconnectDelayMs = 4000;
    this.reconnectTimer = null;
    this.manualClose = false;
  }

  connect() {
    this.manualClose = false;

    if (this.socket && this.socket.readyState <= 1) {
      return;
    }

    this.socket = new WebSocket(this.url);
    this.socket.binaryType = 'arraybuffer';

    this.socket.addEventListener('open', () => {
      this.reconnectDelayMs = 750;
      this.dispatchStatus(true);
    });

    this.socket.addEventListener('close', () => {
      this.dispatchStatus(false);
      if (!this.manualClose) {
        this.scheduleReconnect();
      }
    });

    this.socket.addEventListener('error', () => {
      this.dispatchStatus(false);
    });

    this.socket.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') {
        return;
      }

      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }

      this.dispatchEvent(
        new CustomEvent('message', {
          detail: payload,
        }),
      );
    });
  }

  disconnect() {
    this.manualClose = true;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.socket) {
      this.socket.close();
    }
  }

  isOpen() {
    return Boolean(this.socket && this.socket.readyState === WebSocket.OPEN);
  }

  send(type, payload = {}) {
    if (!this.isOpen()) {
      return false;
    }

    this.socket.send(
      JSON.stringify({
        type,
        ...payload,
      }),
    );

    return true;
  }

  sendUtterance({
    utteranceId,
    mime,
    source = 'microphone',
    durationMs,
    capturedAtMs,
    audioBuffer,
  }) {
    if (!this.isOpen()) {
      return false;
    }

    this.send('audio.meta', {
      utteranceId,
      mime,
      source,
      durationMs,
      capturedAtMs,
    });

    this.socket.send(audioBuffer);
    return true;
  }

  scheduleReconnect() {
    if (this.reconnectTimer) {
      return;
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
      this.reconnectDelayMs = Math.min(
        this.maxReconnectDelayMs,
        this.reconnectDelayMs * 1.5,
      );
    }, this.reconnectDelayMs);
  }

  dispatchStatus(connected) {
    this.dispatchEvent(
      new CustomEvent('status', {
        detail: { connected },
      }),
    );
  }
}
