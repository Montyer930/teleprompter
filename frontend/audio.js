function pickMimeType() {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'video/mp4',
  ];

  for (const mimeType of candidates) {
    if (window.MediaRecorder?.isTypeSupported(mimeType)) {
      return mimeType;
    }
  }

  return '';
}

function computeRms(analyser, timeDomainData) {
  analyser.getByteTimeDomainData(timeDomainData);

  let sumSquares = 0;
  for (let i = 0; i < timeDomainData.length; i += 1) {
    const centered = (timeDomainData[i] - 128) / 128;
    sumSquares += centered * centered;
  }

  return Math.sqrt(sumSquares / timeDomainData.length);
}

export class AudioEngine extends EventTarget {
  constructor({ vadSilenceMs = 450 } = {}) {
    super();
    this.vadSilenceMs = vadSilenceMs;
    this.mimeType = pickMimeType();

    this.stream = null;
    this.audioContext = null;
    this.analyser = null;
    this.timeDomainData = null;
    this.recorder = null;
    this.activeMimeType = this.mimeType || 'audio/webm';

    this.listening = false;
    this.pttEnabled = false;
    this.pttPressed = false;

    this.speechActive = false;
    this.lastSpeechAtMs = 0;
    this.recordingStartedAtMs = 0;

    this.pendingChunks = [];
    this.shouldEmitOnStop = false;
    this.vadTimer = null;

    this.rmsThreshold = 0.014;
    this.maxChunkMs = 12000;
    this.idleRecycleMs = 3000;
    this.minEmitMs = 180;
  }

  async ensureReady() {
    if (this.stream) {
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Tu navegador no soporta captura de micrófono (getUserMedia).');
    }

    if (!window.MediaRecorder) {
      throw new Error('Tu navegador no soporta MediaRecorder. Usa Chrome/Edge/Firefox actual.');
    }

    const constraints = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    };

    this.stream = await navigator.mediaDevices.getUserMedia(constraints);

    this.audioContext = new AudioContext();
    const source = this.audioContext.createMediaStreamSource(this.stream);

    this.analyser = this.audioContext.createAnalyser();
    this.analyser.fftSize = 2048;
    this.timeDomainData = new Uint8Array(this.analyser.fftSize);

    source.connect(this.analyser);

    this.vadTimer = setInterval(() => this.tickVad(), 60);
  }

  setListening(enabled) {
    this.listening = enabled;

    if (!enabled) {
      this.stopRecorder({ emit: false, reason: 'listening_off' });
      this.speechActive = false;
      return;
    }

    if (!this.pttEnabled) {
      this.startRecorder();
    }
  }

  setPttEnabled(enabled) {
    this.pttEnabled = enabled;

    if (enabled) {
      this.stopRecorder({ emit: false, reason: 'ptt_enabled' });
      this.speechActive = false;
      return;
    }

    if (this.listening) {
      this.startRecorder();
    }
  }

  setPttPressed(pressed) {
    this.pttPressed = pressed;

    if (!this.listening || !this.pttEnabled) {
      return;
    }

    if (pressed) {
      this.startRecorder();
      return;
    }

    this.stopRecorder({ emit: true, reason: 'ptt_release' });
  }

  startRecorder() {
    if (!this.stream) {
      return;
    }

    if (this.recorder && this.recorder.state === 'recording') {
      return;
    }

    this.pendingChunks = [];
    this.shouldEmitOnStop = false;

    this.recorder = new MediaRecorder(
      this.stream,
      this.mimeType ? { mimeType: this.mimeType } : undefined,
    );
    this.activeMimeType = this.recorder.mimeType || this.mimeType || 'audio/webm';

    this.recorder.addEventListener('dataavailable', (event) => {
      if (event.data && event.data.size > 0) {
        this.pendingChunks.push(event.data);
      }
    });

    this.recorder.addEventListener('stop', async () => {
      const startedAtMs = this.recordingStartedAtMs;
      const durationMs = Math.max(0, Date.now() - startedAtMs);
      const shouldEmit = this.shouldEmitOnStop;

      const chunks = this.pendingChunks;
      this.pendingChunks = [];
      this.recorder = null;

      if (!shouldEmit || durationMs < this.minEmitMs || chunks.length === 0) {
        this.restartIfNeeded();
        return;
      }

      const blob = new Blob(chunks, {
        type: this.activeMimeType,
      });

      if (blob.size < 1000) {
        this.restartIfNeeded();
        return;
      }

      const audioBuffer = await blob.arrayBuffer();

      this.dispatchEvent(
        new CustomEvent('utterance', {
          detail: {
            utteranceId: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
            mime: this.activeMimeType,
            durationMs,
            capturedAtMs: Date.now(),
            audioBuffer,
          },
        }),
      );

      this.restartIfNeeded();
    });

    this.recordingStartedAtMs = Date.now();
    this.recorder.start();
  }

  stopRecorder({ emit, reason }) {
    if (!this.recorder || this.recorder.state !== 'recording') {
      return;
    }

    this.shouldEmitOnStop = emit;
    this.recorder.stop();

    void reason;
  }

  tickVad() {
    if (!this.analyser || !this.listening) {
      return;
    }

    if (this.pttEnabled) {
      return;
    }

    if (!this.recorder || this.recorder.state !== 'recording') {
      this.startRecorder();
      return;
    }

    const now = Date.now();
    const rms = computeRms(this.analyser, this.timeDomainData);

    if (rms >= this.rmsThreshold) {
      this.speechActive = true;
      this.lastSpeechAtMs = now;
      this.shouldEmitOnStop = true;
    }

    if (this.speechActive && now - this.lastSpeechAtMs > this.vadSilenceMs) {
      this.speechActive = false;
      this.stopRecorder({ emit: true, reason: 'vad_silence' });
      return;
    }

    const runningMs = now - this.recordingStartedAtMs;

    if (!this.speechActive && runningMs > this.idleRecycleMs) {
      this.stopRecorder({ emit: false, reason: 'idle_recycle' });
      return;
    }

    if (this.speechActive && runningMs > this.maxChunkMs) {
      this.speechActive = false;
      this.stopRecorder({ emit: true, reason: 'max_chunk' });
    }
  }

  restartIfNeeded() {
    if (!this.listening) {
      return;
    }

    if (this.pttEnabled) {
      if (!this.pttPressed) {
        return;
      }
    }

    this.startRecorder();
  }
}
