//! 音频引擎：WAV 解码与软件混音。
//!
//! 目标是把 Scratch 的声音播放从 WebAudio 逐步搬到 Rust：这里先实现
//! 可测试的 WAV 解码、重采样与混音核心，wasm/宿主适配后续接入。

#![deny(missing_docs)]

pub mod effects;

pub use effects::{SoundEffect, apply_effect};

use std::collections::BTreeMap;

/// 解码后的 PCM 缓冲（f32，范围 -1..=1）。
#[derive(Debug, Clone, PartialEq)]
pub struct AudioBuffer {
    /// 采样率。
    pub sample_rate: u32,
    /// 声道数（1 或 2）。
    pub channels: u16,
    /// 交错采样。
    pub samples: Vec<f32>,
}

/// 音频错误。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AudioError {
    /// 文件不是 RIFF/WAVE。
    NotWave,
    /// 不支持的编码。
    UnsupportedFormat,
    /// 数据块缺失或损坏。
    Corrupt,
}

impl std::fmt::Display for AudioError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::NotWave => "不是 WAVE 文件",
            Self::UnsupportedFormat => "不支持的 WAV 编码",
            Self::Corrupt => "WAV 数据损坏",
        })
    }
}

impl std::error::Error for AudioError {}

/// 解码 WAV（PCM 8/16/24/32 位或 IEEE float 32 位）。
///
/// @param bytes - 文件字节。
/// @returns 解码缓冲或错误。
pub fn decode_wav(bytes: &[u8]) -> Result<AudioBuffer, AudioError> {
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err(AudioError::NotWave);
    }
    let mut cursor = 12usize;
    let mut format = None;
    let mut data = None;
    while cursor + 8 <= bytes.len() {
        let id = &bytes[cursor..cursor + 4];
        let size = u32::from_le_bytes(bytes[cursor + 4..cursor + 8].try_into().unwrap()) as usize;
        let start = cursor + 8;
        let end = start.saturating_add(size).min(bytes.len());
        if id == b"fmt " {
            format = Some(parse_format(&bytes[start..end])?);
        } else if id == b"data" {
            data = Some(&bytes[start..end]);
        }
        cursor = start + size + (size & 1);
    }
    let format = format.ok_or(AudioError::Corrupt)?;
    let data = data.ok_or(AudioError::Corrupt)?;
    decode_samples(format, data)
}

/// 编码 WAV（16-bit PCM 小端）。
///
/// 编辑后的声音按 Scratch 官方行为落成 WAV（`audio-util.js`
/// `encodeAndAddSoundToVM` 用 `wav-encoder` 输出 16-bit PCM）。
///
/// @param buffer - 待编码缓冲（采样会被夹紧到 -1..=1）。
/// @returns 完整 RIFF/WAVE 字节。
pub fn encode_wav(buffer: &AudioBuffer) -> Vec<u8> {
    let channels = usize::from(buffer.channels.clamp(1, 2));
    let frames = buffer.samples.len() / channels;
    let data_len = (frames * channels * 2) as u32;
    let mut bytes = Vec::with_capacity(44 + data_len as usize);
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
    bytes.extend_from_slice(b"WAVEfmt ");
    bytes.extend_from_slice(&16u32.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.extend_from_slice(&buffer.channels.clamp(1, 2).to_le_bytes());
    bytes.extend_from_slice(&buffer.sample_rate.max(1).to_le_bytes());
    let byte_rate = buffer.sample_rate.max(1) * u32::from(buffer.channels.clamp(1, 2)) * 2;
    bytes.extend_from_slice(&byte_rate.to_le_bytes());
    bytes.extend_from_slice(&(buffer.channels.clamp(1, 2) * 2).to_le_bytes());
    bytes.extend_from_slice(&16u16.to_le_bytes());
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&data_len.to_le_bytes());
    // 与官方 wav-encoder 一致：乘 32768 后四舍五入并夹紧到 i16。
    for sample in buffer.samples.iter().take(frames * channels) {
        let value = (sample.clamp(-1.0, 1.0) * 32_768.0).round();
        let value = value.clamp(-32_768.0, 32_767.0) as i16;
        bytes.extend_from_slice(&value.to_le_bytes());
    }
    bytes
}

/// 参与混音的一条声音。
#[derive(Debug, Clone)]
struct Voice {
    samples: Vec<f32>,
    channels: u16,
    sample_rate: u32,
    position: f64,
    volume: f32,
    looped: bool,
    rate: f32,
    pan: f32,
}

/// 软件混音器：固定输出采样率与双声道。
#[derive(Debug)]
pub struct Mixer {
    sample_rate: u32,
    next_id: u64,
    voices: BTreeMap<u64, Voice>,
}

impl Mixer {
    /// 创建混音器。
    ///
    /// @param sample_rate - 输出采样率。
    pub fn new(sample_rate: u32) -> Self {
        Self {
            sample_rate: sample_rate.max(1),
            next_id: 1,
            voices: BTreeMap::new(),
        }
    }

    /// 播放一段缓冲，返回声部 ID。
    ///
    /// @param buffer - PCM 缓冲。
    /// @param volume - 0..=1 音量（超出会夹紧）。
    /// @param looped - 是否循环。
    pub fn play(&mut self, buffer: AudioBuffer, volume: f32, looped: bool) -> u64 {
        self.play_with(buffer, volume, looped, 1.0, 0.0)
    }

    /// 播放一段缓冲，带播放速率与声像。
    ///
    /// @param buffer - PCM 缓冲。
    /// @param volume - 0..=1 音量。
    /// @param looped - 是否循环。
    /// @param rate - 播放速率（1 为原速）。
    /// @param pan - 声像 -1..=1。
    pub fn play_with(
        &mut self,
        buffer: AudioBuffer,
        volume: f32,
        looped: bool,
        rate: f32,
        pan: f32,
    ) -> u64 {
        let id = self.next_id;
        self.next_id += 1;
        self.voices.insert(
            id,
            Voice {
                samples: buffer.samples,
                channels: buffer.channels.clamp(1, 2),
                sample_rate: buffer.sample_rate.max(1),
                position: 0.0,
                volume: volume.clamp(0.0, 1.0),
                looped,
                rate: rate.clamp(0.01, 16.0),
                pan: pan.clamp(-1.0, 1.0),
            },
        );
        id
    }

    /// 停止一个声部。
    pub fn stop(&mut self, id: u64) {
        self.voices.remove(&id);
    }

    /// 停止全部声部。
    pub fn stop_all(&mut self) {
        self.voices.clear();
    }

    /// 活跃声部数。
    pub fn active(&self) -> usize {
        self.voices.len()
    }

    /// 混合 `frames` 帧双声道采样。
    ///
    /// @param frames - 帧数。
    /// @returns 交错双声道采样（长度 = frames * 2）。
    pub fn mix(&mut self, frames: usize) -> Vec<f32> {
        let mut output = vec![0.0f32; frames * 2];
        let mut finished = Vec::new();
        for (id, voice) in &mut self.voices {
            let step = voice.sample_rate as f64 / self.sample_rate as f64 * voice.rate as f64;
            // 线性声像：中置两个声道都不衰减，极左/极右关掉另一侧。
            let gain_left = if voice.pan > 0.0 {
                1.0 - voice.pan
            } else {
                1.0
            };
            let gain_right = if voice.pan < 0.0 {
                1.0 + voice.pan
            } else {
                1.0
            };
            let source_frames = voice.samples.len() / voice.channels as usize;
            let source_channels = voice.channels as usize;
            for frame in 0..frames {
                let index = voice.position.floor() as usize;
                if source_frames == 0 {
                    finished.push(*id);
                    break;
                }
                if index >= source_frames {
                    if voice.looped && source_frames > 0 {
                        voice.position = 0.0;
                    } else {
                        finished.push(*id);
                        break;
                    }
                }
                let index = voice.position.floor() as usize;
                let frac = (voice.position - index as f64) as f32;
                let next = if index + 1 < source_frames {
                    index + 1
                } else {
                    index
                };
                for channel in 0..2 {
                    let source_channel = channel.min(source_channels - 1);
                    let a = voice.samples[index * source_channels + source_channel];
                    let b = voice.samples[next * source_channels + source_channel];
                    let gain = if channel == 0 { gain_left } else { gain_right };
                    output[frame * 2 + channel] += (a + (b - a) * frac) * voice.volume * gain;
                }
                voice.position += step;
            }
        }
        for id in finished {
            self.stop(id);
        }
        for sample in &mut output {
            *sample = sample.clamp(-1.0, 1.0);
        }
        output
    }
}

#[derive(Debug, Clone, Copy)]
struct Format {
    channels: u16,
    sample_rate: u32,
    bits: u16,
    float: bool,
}

fn parse_format(chunk: &[u8]) -> Result<Format, AudioError> {
    if chunk.len() < 16 {
        return Err(AudioError::Corrupt);
    }
    let tag = u16::from_le_bytes([chunk[0], chunk[1]]);
    let channels = u16::from_le_bytes([chunk[2], chunk[3]]);
    let sample_rate = u32::from_le_bytes(chunk[4..8].try_into().unwrap());
    let bits = u16::from_le_bytes([chunk[14], chunk[15]]);
    if channels == 0 || channels > 2 || sample_rate == 0 {
        return Err(AudioError::UnsupportedFormat);
    }
    match tag {
        1 => {}
        3 => {
            return Ok(Format {
                channels,
                sample_rate,
                bits,
                float: true,
            });
        }
        0xFFFE => {
            // WAVE_FORMAT_EXTENSIBLE：子格式 GUID 前两字节即真实 tag。
            if chunk.len() < 26 {
                return Err(AudioError::Corrupt);
            }
            let sub = u16::from_le_bytes([chunk[24], chunk[25]]);
            match sub {
                1 => {}
                3 => {
                    return Ok(Format {
                        channels,
                        sample_rate,
                        bits,
                        float: true,
                    });
                }
                _ => return Err(AudioError::UnsupportedFormat),
            }
        }
        _ => return Err(AudioError::UnsupportedFormat),
    }
    Ok(Format {
        channels,
        sample_rate,
        bits,
        float: false,
    })
}

fn decode_samples(format: Format, data: &[u8]) -> Result<AudioBuffer, AudioError> {
    let bytes_per_sample = (format.bits as usize).div_ceil(8);
    if bytes_per_sample == 0 {
        return Err(AudioError::UnsupportedFormat);
    }
    let frame_bytes = bytes_per_sample * format.channels as usize;
    if frame_bytes == 0 {
        return Err(AudioError::Corrupt);
    }
    let frames = data.len() / frame_bytes;
    let mut samples = Vec::with_capacity(frames * format.channels as usize);
    for frame in 0..frames {
        for channel in 0..format.channels as usize {
            let start = frame * frame_bytes + channel * bytes_per_sample;
            let slice = &data[start..start + bytes_per_sample];
            let value = if format.float {
                if format.bits != 32 {
                    return Err(AudioError::UnsupportedFormat);
                }
                f32::from_le_bytes(slice.try_into().unwrap())
            } else {
                match format.bits {
                    8 => (slice[0] as f32 - 128.0) / 128.0,
                    16 => i16::from_le_bytes(slice.try_into().unwrap()) as f32 / 32768.0,
                    24 => {
                        let raw = i32::from_le_bytes([0, slice[0], slice[1], slice[2]]);
                        (raw >> 8) as f32 / 8_388_608.0
                    }
                    32 => i32::from_le_bytes(slice.try_into().unwrap()) as f32 / 2_147_483_648.0,
                    _ => return Err(AudioError::UnsupportedFormat),
                }
            };
            samples.push(value.clamp(-1.0, 1.0));
        }
    }
    Ok(AudioBuffer {
        sample_rate: format.sample_rate,
        channels: format.channels,
        samples,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav16(samples: &[i16], sample_rate: u32, channels: u16) -> Vec<u8> {
        let data_len = (samples.len() * 2) as u32;
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&channels.to_le_bytes());
        bytes.extend_from_slice(&sample_rate.to_le_bytes());
        bytes.extend_from_slice(&(sample_rate * channels as u32 * 2).to_le_bytes());
        bytes.extend_from_slice(&(channels * 2).to_le_bytes());
        bytes.extend_from_slice(&16u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_len.to_le_bytes());
        for sample in samples {
            bytes.extend_from_slice(&sample.to_le_bytes());
        }
        bytes
    }

    #[test]
    fn decodes_pcm16_mono() {
        let bytes = wav16(&[0, 16384, -32768], 48000, 1);
        let buffer = decode_wav(&bytes).expect("解码");
        assert_eq!(buffer.sample_rate, 48000);
        assert_eq!(buffer.channels, 1);
        assert_eq!(buffer.samples.len(), 3);
        assert!((buffer.samples[1] - 0.5).abs() < 1e-4);
    }

    #[test]
    fn rejects_non_wave() {
        assert_eq!(decode_wav(b"not a wave").unwrap_err(), AudioError::NotWave);
    }

    #[test]
    fn mixes_and_clamps_two_voices() {
        let mut mixer = Mixer::new(48_000);
        let a = decode_wav(&wav16(&[16384; 8], 48_000, 1)).unwrap();
        let b = decode_wav(&wav16(&[16384; 8], 48_000, 1)).unwrap();
        mixer.play(a, 0.75, false);
        mixer.play(b, 0.75, false);
        let output = mixer.mix(4);
        assert!((output[0] - 0.75).abs() < 1e-4);
        assert_eq!(mixer.active(), 2);
    }

    #[test]
    fn rate_and_pan_change_output() {
        let mut mixer = Mixer::new(8_000);
        let source = AudioBuffer {
            sample_rate: 8_000,
            channels: 1,
            samples: vec![1.0; 4],
        };
        mixer.play_with(source, 1.0, false, 2.0, -1.0);
        let output = mixer.mix(2);
        assert!(output[0] > 0.5, "左声道应有声");
        assert!(output[1].abs() < 1e-4, "右声道应静音");
        assert_eq!(mixer.active(), 1);
        let _ = mixer.mix(2);
        assert_eq!(mixer.active(), 0, "2 倍速下 4 帧应在一拍内播完");
    }

    #[test]
    fn resamples_linear() {
        let mut mixer = Mixer::new(96_000);
        let source = AudioBuffer {
            sample_rate: 48_000,
            channels: 1,
            samples: vec![0.0, 1.0, 0.0],
        };
        mixer.play(source, 1.0, false);
        let output = mixer.mix(3);
        assert!((output[0] - 0.0).abs() < 1e-4);
        assert!((output[2] - 0.5).abs() < 1e-4);
        assert!((output[4] - 1.0).abs() < 1e-4);
    }

    #[test]
    fn encodes_and_round_trips_wav() {
        let buffer = AudioBuffer {
            sample_rate: 44_100,
            channels: 2,
            samples: vec![0.0, 0.5, -1.0, -0.25],
        };
        let bytes = encode_wav(&buffer);
        assert_eq!(&bytes[0..4], b"RIFF");
        assert_eq!(&bytes[8..12], b"WAVE");
        let decoded = decode_wav(&bytes).expect("编码结果应可解码");
        assert_eq!(decoded.sample_rate, 44_100);
        assert_eq!(decoded.channels, 2);
        assert_eq!(decoded.samples.len(), buffer.samples.len());
        for (decoded, original) in decoded.samples.iter().zip(buffer.samples.iter()) {
            assert!(
                (decoded - original).abs() < 1e-6,
                "16-bit 量化应精确还原可表示值：{decoded} vs {original}"
            );
        }
        // 立体声帧结构：奇数位是左声道。
        assert!((decoded.samples[1] - 0.5).abs() < 3e-5);
    }

    #[test]
    fn encode_clamps_and_handles_empty() {
        let buffer = AudioBuffer {
            sample_rate: 8_000,
            channels: 1,
            samples: vec![2.0, -2.0],
        };
        let decoded = decode_wav(&encode_wav(&buffer)).expect("编码结果应可解码");
        assert!(
            (decoded.samples[0] - 1.0).abs() <= 1.0 / 32_768.0,
            "正溢出应夹紧到满幅"
        );
        assert!(
            (decoded.samples[1] + 1.0).abs() <= 1.0 / 32_768.0,
            "负溢出应夹紧到满幅"
        );
        let empty = AudioBuffer {
            sample_rate: 8_000,
            channels: 1,
            samples: Vec::new(),
        };
        let bytes = encode_wav(&empty);
        assert_eq!(bytes.len(), 44, "空数据应只有 44 字节头");
    }
}
