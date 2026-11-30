class SpeechCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Float32Array(1600);
    this.used = 0;
    this.port.onmessage = () => {
      if (this.used) this.send(this.frame.slice(0, this.used));
      this.used = 0;
      this.port.postMessage('flushed');
    };
  }

  send(frame) {
    this.port.postMessage(frame, [frame.buffer]);
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    let offset = 0;
    while (offset < channel.length) {
      const count = Math.min(channel.length - offset, this.frame.length - this.used);
      this.frame.set(channel.subarray(offset, offset + count), this.used);
      this.used += count;
      offset += count;
      if (this.used === this.frame.length) {
        this.send(this.frame);
        this.frame = new Float32Array(1600);
        this.used = 0;
      }
    }
    return true;
  }
}
registerProcessor('speech-capture', SpeechCapture);
