export class OverlayView {
  constructor({ outputEl, statusEl, hintEl }) {
    this.outputEl = outputEl;
    this.statusEl = statusEl;
    this.hintEl = hintEl;
    this.currentResponseId = null;
  }

  setConnection(connected) {
    if (connected) {
      this.statusEl.textContent = 'Connected';
      this.statusEl.classList.remove('disconnected');
      this.statusEl.classList.add('connected');
      return;
    }

    this.statusEl.textContent = 'Disconnected';
    this.statusEl.classList.remove('connected', 'processing');
    this.statusEl.classList.add('disconnected');
  }

  setProcessing(processing) {
    if (!processing) {
      this.statusEl.classList.remove('processing');
      return;
    }

    this.statusEl.classList.remove('connected', 'disconnected');
    this.statusEl.classList.add('processing');
    this.statusEl.textContent = 'Processing';
  }

  setHint(text) {
    this.hintEl.textContent = text;
  }

  startResponse(responseId) {
    if (this.outputEl.textContent.length > 0) {
      this.outputEl.textContent += '\n\n';
    }

    this.currentResponseId = responseId;
  }

  appendDelta(responseId, textDelta) {
    if (responseId && !this.currentResponseId) {
      this.currentResponseId = responseId;
    }

    this.outputEl.textContent += textDelta;
    this.outputEl.scrollTop = this.outputEl.scrollHeight;
  }

  clear() {
    this.currentResponseId = null;
    this.outputEl.textContent = '';
  }
}
