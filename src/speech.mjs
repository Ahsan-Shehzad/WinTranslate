import { api, prefs } from './ui.mjs';

function rms(samples) {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

function concatFrames(frames) {
  const samples = new Float32Array(frames.reduce((length, frame) => length + frame.length, 0));
  let offset = 0;
  for (const frame of frames) {
    samples.set(frame, offset);
    offset += frame.length;
  }
  return samples;
}

export class SpeechSession {
  constructor({ language, once, streaming = false, fast = false, handleInterim, handleText, onStatus, onEnd, onError }) {
    Object.assign(this, { language, once, streaming, fast, handleInterim, handleText, onStatus, onEnd, onError });
    this.transcribeQueue = Promise.resolve();
    this.queued = 0;
    this.transcribing = false;
    this.preroll = [];
    this.frames = [];
    this.voiced = 0;
    this.silence = 0;
    this.lastInterimFrames = 0;
    this.noise = 0.002;
    this.generation = 0;
    this.ended = false;
  }

  async start() {
    let stream;
    const startGeneration = this.generation;
    try {
      this.onStatus('Preparing speech recognition…');
      await api.prepare({ kind: 'speech', fast: this.fast });
      if (this.stopped || startGeneration !== this.generation) return;
      const micId = prefs.microphone;
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: micId ? { exact: micId } : undefined, channelCount: 1, echoCancellation: true, noiseSuppression: true }
      });
      if (this.stopped || startGeneration !== this.generation) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.stream = stream;
      stream.getAudioTracks()[0]?.addEventListener('ended', () => {
        if (this.stopped) return;
        this.onError(new Error('The microphone disconnected.'));
        void this.stop(false);
      }, { once: true });
      this.context = new AudioContext({ sampleRate: 16000, latencyHint: 'interactive' });
      await this.context.audioWorklet.addModule(new URL('./audio-worklet.js', import.meta.url));
      if (this.stopped || startGeneration !== this.generation) return;
      this.node = new AudioWorkletNode(this.context, 'speech-capture');
      this.node.port.onmessage = ({ data }) => {
        if (data === 'flushed') this.flushed?.();
        else if (this.node && !this.stopped) this.receive(data);
      };
      const mute = this.context.createGain();
      mute.gain.value = 0;
      this.context.createMediaStreamSource(stream).connect(this.node).connect(mute).connect(this.context.destination);
      await this.context.resume();
      if (!this.stopped && startGeneration === this.generation) this.onStatus('Listening…', true);
    } catch (error) {
      if (!this.stopped && startGeneration === this.generation) {
        this.onError(error);
        await this.stop(false);
      }
    }
  }

  receive(frame) {
    if (this.muted || this.stopped) return;
    const level = rms(frame);
    const loud = level > Math.max(0.005, Math.min(0.026, this.noise * 3.2));
    if (!this.frames.length && !loud) {
      this.noise = this.noise * 0.96 + level * 0.04;
      this.preroll.push(frame);
      if (this.preroll.length > 3) this.preroll.shift();
      return;
    }
    if (!this.frames.length) {
      this.frames = this.preroll;
      this.preroll = [];
      this.lastInterimFrames = 0;
    }
    this.frames.push(frame);
    if (loud) {
      this.voiced++;
      this.silence = 0;
    } else this.silence++;

    const silenceLimit = this.once ? 6 : 4;
    const maxFrames = this.once ? 60 : 32;
    if (!this.stopped && (this.silence >= silenceLimit || this.frames.length >= maxFrames)) {
      const sent = this.send();
      if (this.once && sent) void this.stop(false);
      return;
    }

    if (this.streaming && !this.once && !this.transcribing && this.voiced >= 2 &&
        this.frames.length >= 8 && (this.frames.length - this.lastInterimFrames) >= 8) {
      this.sendInterim();
    }
  }

  async pauseFor(play) {
    this.muted = true;
    this.frames = [];
    this.preroll = [];
    this.voiced = this.silence = this.lastInterimFrames = 0;
    try {
      await play();
      await new Promise(resolve => setTimeout(resolve, 240));
    } finally { this.muted = false; }
  }

  sendInterim() {
    if (!this.handleInterim || this.stopped || this.transcribing || this.queued > 0) return;
    const samples = concatFrames(this.frames);
    if (samples.length < 4000) return;
    this.lastInterimFrames = this.frames.length;
    const sessionGen = this.generation;
    this.transcribing = true;
    this.transcribeQueue = this.transcribeQueue.then(async () => {
      if (this.stopped || sessionGen !== this.generation) return;
      try {
        const { text, detected } = await api.transcribe({ samples, language: this.language, fast: this.fast });
        if (this.stopped || sessionGen !== this.generation) return;
        if (text) void Promise.resolve(this.handleInterim(text, detected)).catch(() => {});
      } catch {}
      finally {
        this.transcribing = false;
      }
    });
  }

  send() {
    const frames = this.frames;
    const voiced = this.voiced;
    this.frames = [];
    this.voiced = 0;
    this.silence = 0;
    this.lastInterimFrames = 0;
    if (voiced < 2 || this.queued >= 4) {
      if (voiced >= 2) this.onStatus('Catching up with speech. Pause briefly.', true);
      return false;
    }
    const samples = concatFrames(frames);
    if (samples.length < 4000) return false;
    const sessionGen = this.generation;
    this.queued++;
    this.transcribeQueue = this.transcribeQueue.then(async () => {
      if (this.stopped || sessionGen !== this.generation) {
        this.queued--;
        return;
      }
      this.transcribing = true;
      try {
        if (!this.streaming) this.onStatus('Transcribing and translating…', !this.stopped);
        const { text, detected } = await api.transcribe({ samples, language: this.language, fast: this.fast });
        if (this.stopped || sessionGen !== this.generation) return;
        if (text) {
          if (this.streaming) {
            void Promise.resolve(this.handleText(text, detected)).catch(this.onError);
          } else {
            await this.handleText(text, detected);
          }
        }
      } catch (error) {
        if (!this.stopped && sessionGen === this.generation) this.onError(error);
      } finally {
        this.transcribing = false;
        this.queued--;
        if (!this.stopped && sessionGen === this.generation && !this.queued) {
          this.onStatus('Listening…', true);
        }
      }
    });
    return true;
  }

  stop(flush = false) {
    if (this.stopping) return this.stopping;
    this.stopped = true;
    this.generation++;
    this.stopping = this.finish(flush);
    return this.stopping;
  }

  async finish(flush) {
    if (this.node && flush && !this.streaming) {
      await new Promise(resolve => {
        const timeout = setTimeout(resolve, 120);
        this.flushed = () => { clearTimeout(timeout); resolve(); };
        this.node.port.postMessage('flush');
      });
    }
    this.node?.disconnect();
    this.node = null;
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    if (this.context?.state !== 'closed') void this.context?.close().catch(() => {});
    this.context = null;
    if (!this.ended) {
      this.ended = true;
      this.onEnd();
    }
  }
}
