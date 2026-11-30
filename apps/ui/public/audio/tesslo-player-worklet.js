/* global AudioWorkletProcessor, sampleRate, registerProcessor */
// Tesslo 声音播放 AudioWorklet：在音频线程混合多个声音。
// 主线程发送已解码的 PCM（Float32 声道）与播放参数，这里负责重采样、
// 音高、音量、声像与循环。

class TessloPlayerProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.voices = new Map();
        this.buffers = new Map();
        this.port.onmessage = event => this.handle(event.data);
    }

    handle(message) {
        if (message === null || typeof message !== 'object') {
            return;
        }
        switch (message.type) {
            case 'load':
                this.buffers.set(message.id, {
                    sampleRate: message.sampleRate,
                    channels: message.channels
                });
                break;
            case 'play': {
                const buffer = this.buffers.get(message.id);
                if (buffer === undefined) {
                    return;
                }
                this.voices.set(message.voiceId, {
                    buffer,
                    position: 0,
                    volume: message.volume,
                    rate: message.rate,
                    pan: message.pan
                });
                break;
            }
            case 'stop':
                this.voices.delete(message.voiceId);
                break;
            case 'stop-all':
                this.voices.clear();
                break;
            default:
                break;
        }
    }

    process(_inputs, outputs) {
        const output = outputs[0];
        if (output === undefined || output.length < 2) {
            return true;
        }
        const left = output[0];
        const right = output[1];
        const frames = left.length;
        for (const [id, voice] of this.voices) {
            const channels = voice.buffer.channels;
            const sourceFrames = channels[0]?.length ?? 0;
            if (sourceFrames === 0) {
                this.voices.delete(id);
                continue;
            }
            const step = (voice.buffer.sampleRate / sampleRate) * voice.rate;
            const angle = ((voice.pan + 1) * Math.PI) / 4;
            const gainLeft = Math.cos(angle);
            const gainRight = Math.sin(angle);
            const channelCount = channels.length;
            let position = voice.position;
            for (let frame = 0; frame < frames; frame += 1) {
                if (position >= sourceFrames) {
                    this.voices.delete(id);
                    break;
                }
                const index = Math.floor(position);
                const next = Math.min(index + 1, sourceFrames - 1);
                const frac = position - index;
                const sampleLeft = channels[0][index] * (1 - frac) + channels[0][next] * frac;
                const sampleRight = channelCount > 1
                    ? channels[1][index] * (1 - frac) + channels[1][next] * frac
                    : sampleLeft;
                left[frame] += sampleLeft * voice.volume * gainLeft;
                right[frame] += sampleRight * voice.volume * gainRight;
                position += step;
            }
            voice.position = position;
        }
        for (let frame = 0; frame < frames; frame += 1) {
            left[frame] = Math.max(-1, Math.min(1, left[frame]));
            right[frame] = Math.max(-1, Math.min(1, right[frame]));
        }
        return true;
    }
}

registerProcessor('tesslo-player', TessloPlayerProcessor);
