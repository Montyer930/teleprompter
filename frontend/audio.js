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

function stopTracks(stream) {
  if (!stream) {
    return;
  }

  stream.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // Ignore stop failures.
    }
  });
}

function buildRecorderMimeCandidates(stream) {
  const hasVideo = stream.getVideoTracks().length > 0;

  if (hasVideo) {
    return [
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm',
      'video/mp4',
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
    ];
  }

  return [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'video/webm',
    'video/mp4',
  ];
}

function createRecorder(stream) {
  const candidates = buildRecorderMimeCandidates(stream);

  for (const mimeType of candidates) {
    try {
      if (MediaRecorder.isTypeSupported?.(mimeType) === false) {
        continue;
      }

      return new MediaRecorder(stream, { mimeType });
    } catch {
      // try next mime
    }
  }

  return new MediaRecorder(stream);
}

export class AudioEngine extends EventTarget {
  constructor({ vadSilenceMs = 450 } = {}) {
    super();
    this.vadSilenceMs = vadSilenceMs;
    this.mimeType = pickMimeType();

    this.microphoneStream = null;
    this.interviewStream = null;
    this.currentStream = null;
    this.source = 'microphone';

    this.audioContext = null;
    this.sourceNode = null;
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
    if (this.currentStream) {
      return;
    }

    await this.ensureMicrophoneStream();
    this.activateStream(this.microphoneStream, 'microphone');
  }

  async connectInterviewAudio() {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error('Tu navegador no soporta captura de pestana con audio. Usa Chrome o Edge desktop.');
    }

    if (!window.MediaRecorder) {
      throw new Error('Tu navegador no soporta MediaRecorder.');
    }

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: true,
    });

    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack) {
      stopTracks(stream);
      await this.switchToMicFallback('No se detecto audio compartido en la pestana.');
      return {
        source: 'mic_fallback',
        fallback: true,
      };
    }

    this.setInterviewStream(stream);
    this.activateStream(stream, 'interview_tab');

    return {
      source: 'interview_tab',
      fallback: false,
    };
  }

  async switchToMicFallback(reason = 'Audio de entrevista no disponible. Usando microfono.') {
    await this.ensureMicrophoneStream();
    this.activateStream(this.microphoneStream, 'mic_fallback');
    this.dispatchEvent(
      new CustomEvent('notice', {
        detail: { message: reason },
      }),
    );
  }

  setListening(enabled) {
    this.listening = enabled;

    if (!enabled) {
      this.stopRecorder({ emit: false, reason: 'listening_off' });
      this.speechActive = false;
      return;
    }

    if (!this.currentStream) {
      return;
    }

    if (!this.isPttBlocking()) {
      this.startRecorder();
    }
  }

  setPttEnabled(enabled) {
    this.pttEnabled = enabled;

    if (this.isPttBlockedBySource()) {
      if (this.listening && !this.recorder) {
        this.startRecorder();
      }
      return;
    }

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

    if (!this.listening || !this.pttEnabled || this.isPttBlockedBySource()) {
      return;
    }

    if (pressed) {
      this.startRecorder();
      return;
    }

    this.stopRecorder({ emit: true, reason: 'ptt_release' });
  }

  async ensureMicrophoneStream() {
    if (this.microphoneStream) {
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Tu navegador no soporta captura de microfono (getUserMedia).');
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

    this.microphoneStream = await navigator.mediaDevices.getUserMedia(constraints);
  }

  setInterviewStream(stream) {
    if (this.interviewStream && this.interviewStream !== stream) {
      stopTracks(this.interviewStream);
    }

    this.interviewStream = stream;

    const onInterviewStopped = () => {
      if (this.interviewStream !== stream) {
        return;
      }

      this.switchToMicFallback('Captura de entrevista finalizada. Volviendo a microfono.').catch(
        (error) => {
          this.dispatchEvent(
            new CustomEvent('error', {
              detail: { message: error.message || String(error) },
            }),
          );
        },
      );
    };

    stream.getTracks().forEach((track) => {
      track.addEventListener('ended', onInterviewStopped, { once: true });
    });
  }

  activateStream(stream, source) {
    if (!stream) {
      return;
    }

    this.currentStream = stream;
    this.source = source;

    this.attachAnalyser(stream);

    if (this.listening) {
      this.stopRecorder({ emit: false, reason: 'source_switch' });
      if (!this.isPttBlocking()) {
        this.startRecorder();
      }
    }

    this.dispatchEvent(
      new CustomEvent('sourcechange', {
        detail: { source },
      }),
    );
  }

  attachAnalyser(stream) {
    if (!this.audioContext) {
      this.audioContext = new AudioContext();
    }

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore disconnect failures.
      }
      this.sourceNode = null;
    }

    this.sourceNode = this.audioContext.createMediaStreamSource(stream);

    if (!this.analyser) {
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 2048;
      this.timeDomainData = new Uint8Array(this.analyser.fftSize);
    }

    this.sourceNode.connect(this.analyser);

    if (!this.vadTimer) {
      this.vadTimer = setInterval(() => this.tickVad(), 60);
    }
  }

  isPttBlockedBySource() {
    return this.source === 'interview_tab';
  }

  isPttBlocking() {
    if (!this.pttEnabled) {
      return false;
    }

    if (this.isPttBlockedBySource()) {
      return false;
    }

    return !this.pttPressed;
  }

  startRecorder() {
    if (!this.currentStream) {
      return;
    }

    if (this.recorder) {
      return;
    }

    this.pendingChunks = [];
    this.shouldEmitOnStop = false;

    const recorder = createRecorder(this.currentStream);
    this.recorder = recorder;
    this.activeMimeType = recorder.mimeType || this.mimeType || 'audio/webm';

    recorder.addEventListener('dataavailable', (event) => {
      if (event.data && event.data.size > 0) {
        this.pendingChunks.push(event.data);
      }
    });

    recorder.addEventListener('stop', async () => {
      const startedAtMs = this.recordingStartedAtMs;
      const durationMs = Math.max(0, Date.now() - startedAtMs);
      const shouldEmit = this.shouldEmitOnStop;

      const chunks = this.pendingChunks;
      this.pendingChunks = [];
      if (this.recorder === recorder) {
        this.recorder = null;
      }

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
            source: this.source,
            durationMs,
            capturedAtMs: Date.now(),
            audioBuffer,
          },
        }),
      );

      this.restartIfNeeded();
    });

    this.recordingStartedAtMs = Date.now();
    recorder.start();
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

    if (this.pttEnabled && !this.isPttBlockedBySource()) {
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

    if (this.isPttBlocking()) {
      return;
    }

    this.startRecorder();
  }
}
