/* global AudioWorkletProcessor, sampleRate, registerProcessor, WebAssembly */

// Tesslo 声音播放 AudioWorklet。
// 优先把混音交给 Rust wasm（tesslo_audio.wasm）；加载失败时退回本地 JS
// 混音，保证声音仍可播放。主线程发送已解码 PCM 与播放参数。

class TessloPlayerProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.voices = new Map();
        this.buffers = new Map();
        this.rust = null;
        this.rustExports = null;
        this.rustVoices = new Map();
        this.voiceId = 0;
        this.port.onmessage = event => this.handle(event.data);
    }

    handle(message) {
        if (message === null || typeof message !== 'object') {
            return;
        }
        switch (message.type) {
            case 'init':
                this.initRust(message.bytes);
                break;
            case 'load':
                this.buffers.set(message.id, {
                    sampleRate: message.sampleRate,
                    channels: message.channels
                });
                break;
            case 'play':
                this.play(message);
                break;
            case 'stop-all':
                this.stopAll();
                break;
            default:
                break;
        }
    }

    async initRust(bytes) {
        try {
            const {instance} = await WebAssembly.instantiate(bytes, {});
            const exports = instance.exports;
            exports.tesslo_audio_new(sampleRate);
            this.rust = exports;
            this.rustExports = exports;
            this.port.postMessage({type: 'mode', rust: true});
        } catch {
            this.rust = null;
            this.port.postMessage({type: 'mode', rust: false});
        }
    }

    play(message) {
        const buffer = this.buffers.get(message.id);
        if (buffer === undefined) {
            return;
        }
        if (this.rust !== null && this.rustExports !== null) {
            const exports = this.rustExports;
            const channelCount = buffer.channels.length;
            const frames = buffer.channels[0]?.length ?? 0;
            if (frames === 0) {
                return;
            }
            const interleaved = new Float32Array(frames * channelCount);
            for (let channel = 0; channel < channelCount; channel += 1) {
                const source = buffer.channels[channel];
                for (let frame = 0; frame < frames; frame += 1) {
                    interleaved[frame * channelCount + channel] = source[frame] ?? 0;
                }
            }
            const pointer = exports.tesslo_audio_alloc(interleaved.length);
            if (pointer === 0) {
                return;
            }
            new Float32Array(exports.memory.buffer, pointer, interleaved.length).set(interleaved);
            const id = exports.tesslo_audio_play(
                buffer.sampleRate,
                channelCount,
                frames,
                pointer,
                message.volume,
                message.rate,
                message.pan,
                message.loop ? 1 : 0
            );
            exports.tesslo_audio_free(pointer, interleaved.length);
            if (id > 0) {
                this.voiceId += 1;
                this.rustVoices.set(this.voiceId, id);
            }
            return;
        }
        this.voiceId += 1;
        this.voices.set(this.voiceId, {
            buffer,
            position: 0,
            volume: message.volume,
            rate: message.rate,
            pan: message.pan
        });
    }

    stopAll() {
        this.rust?.tesslo_audio_stop_all();
        this.rustVoices.clear();
        this.voices.clear();
    }

    process(_inputs, outputs) {
        const output = outputs[0];
        if (output === undefined || output.length < 2) {
            return true;
        }
        const left = output[0];
        const right = output[1];
        const frames = left.length;
        if (this.rust !== null && this.rustExports !== null) {
            const exports = this.rustExports;
            const pointer = exports.tesslo_audio_mix(frames);
            if (pointer !== 0) {
                const mixed = new Float32Array(exports.memory.buffer, pointer, frames * 2);
                for (let frame = 0; frame < frames; frame += 1) {
                    left[frame] = mixed[frame * 2];
                    right[frame] = mixed[frame * 2 + 1];
                }
            }
            return true;
        }
        for (const [id, voice] of this.voices) {
            const channels = voice.buffer.channels;
            const sourceFrames = channels[0]?.length ?? 0;
            if (sourceFrames === 0) {
                this.voices.delete(id);
                continue;
            }
            const step = (voice.buffer.sampleRate / sampleRate) * voice.rate;
            const gainLeft = voice.pan > 0 ? 1 - voice.pan : 1;
            const gainRight = voice.pan < 0 ? 1 + voice.pan : 1;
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
