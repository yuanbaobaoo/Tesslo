//! 声音效果：把官方 scratch-gui 声音编辑器的破坏性效果移植到采样域。
//!
//! 语义来源（tag `pre-d5-host-delete`）：
//! - `src/lib/audio/audio-effects.js`：选区裁剪、faster/slower 的
//!   `2^(4/12)` 播放速率、reverse 的区间反转。
//! - `src/lib/audio/effects/volume-effect.js`：响/轻的 1.25 / 0.75
//!   增益与 0.01 s 指数过渡。
//! - `src/lib/audio/effects/fade-effect.js`：淡入/淡出的线性包络。
//! - `src/lib/audio/effects/robot-effect.js`：50 Hz 环形调制器
//!   （二极管整形 + 高通 + 压缩器）。
//! - `src/lib/audio/effects/mute-effect.js`：静音的 0.001 s 线性进出过渡。
//!
//! 与官方的差别：官方把效果接到 OfflineAudioContext 的节点图上渲染，
//! 这里直接在采样上计算同一份数学；压缩器的检测按逐样本处理（官方
//! 实现按 256 样本块 + 保持），边界行为一致。

use crate::engine::audio::AudioBuffer;

/// 声音效果种类（对应官方 `effectTypes`）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SoundEffect {
    /// 反向。
    Reverse,
    /// 淡入。
    FadeIn,
    /// 淡出。
    FadeOut,
    /// 响（官方名 higher/louder）。
    Louder,
    /// 轻（官方名 lower/softer）。
    Softer,
    /// 快（升一个纯四度时值变短）。
    Faster,
    /// 慢。
    Slower,
    /// 机器人。
    Robot,
    /// 静音（选区置零，两端 0.001 s 线性过渡）。
    Mute,
}

/// faster/slower 的音高比：升/降一个大三度（官方 `pitchRatio` = 2^(4/12)）。
const PITCH_RATIO: f64 = 1.259_921_049_894_873_2;

/// 响/轻的增益（官方 VolumeEffect 构造参数）。
const VOLUME_GAINS: (f64, f64) = (1.25, 0.75);

/// 响/轻进出选区的指数过渡时长（官方 `rampLength`，秒）。
const VOLUME_RAMP_SECONDS: f64 = 0.01;

/// 机器人载波频率（官方 oscillator.frequency，Hz）。
const ROBOT_FREQUENCY: f64 = 50.0;

/// 机器人高通频率（官方 biquadFilter.frequency，Hz）。
const ROBOT_HIGHPASS_HZ: f64 = 1000.0;

/// 静音两端的线性过渡时长（官方 MuteEffect 的 `rampLength`，秒）。
const MUTE_RAMP_SECONDS: f64 = 0.001;

/// 对声音应用效果。
///
/// 选区外的采样保持原样；faster/slower 会改变选区时长进而改变总长。
///
/// @param buffer - 输入缓冲。
/// @param effect - 效果种类。
/// @param trim_start - 选区起点比例（0..1）。
/// @param trim_end - 选区终点比例（0..1）。
/// @returns 新缓冲；输入不合法时原样返回。
pub fn apply_effect(
    buffer: &AudioBuffer,
    effect: SoundEffect,
    trim_start: f64,
    trim_end: f64,
) -> AudioBuffer {
    let channels = usize::from(buffer.channels.clamp(1, 2));
    let frames = buffer.samples.len() / channels;
    if frames < 2 || channels == 0 || buffer.samples.len() != frames * channels {
        return buffer.clone();
    }
    let start = ((trim_start.clamp(0.0, 1.0)) * frames as f64).floor() as usize;
    let end = ((trim_end.clamp(trim_start, 1.0)) * frames as f64).floor() as usize;
    let start = start.min(frames);
    let end = end.clamp(start, frames);
    if end - start < 2 {
        // 官方要求 OfflineAudioContext 至少 2 个样本；过短选区直接跳过。
        return buffer.clone();
    }
    let sample_rate = buffer.sample_rate.max(1);
    let mut output = buffer.samples.clone();
    match effect {
        SoundEffect::Reverse => reverse_region(&mut output, channels, start, end),
        SoundEffect::FadeIn | SoundEffect::FadeOut => {
            let fade_in = effect == SoundEffect::FadeIn;
            apply_region(&mut output, channels, start, end, |sample, index, _| {
                let ratio = index as f64 / (end - start) as f64;
                let gain = if fade_in { ratio } else { 1.0 - ratio };
                sample * gain as f32
            });
        }
        SoundEffect::Louder | SoundEffect::Softer => {
            let volume = if effect == SoundEffect::Louder {
                VOLUME_GAINS.0
            } else {
                VOLUME_GAINS.1
            };
            apply_volume_effect(&mut output, channels, start, end, sample_rate, volume);
        }
        SoundEffect::Faster | SoundEffect::Slower => {
            let rate = match effect {
                SoundEffect::Faster => PITCH_RATIO,
                _ => 1.0 / PITCH_RATIO,
            };
            output = resample_region(&output, channels, start, end, rate);
        }
        SoundEffect::Robot => apply_robot(&mut output, channels, start, end, sample_rate),
        SoundEffect::Mute => apply_mute(&mut output, channels, start, end, sample_rate),
    }
    AudioBuffer {
        sample_rate: buffer.sample_rate,
        channels: buffer.channels,
        samples: output,
    }
}

/// 反转选区内的采样（官方 reverse 的区间镜像）。
fn reverse_region(samples: &mut [f32], channels: usize, start: usize, end: usize) {
    let frames = end - start;
    for offset in 0..frames / 2 {
        for channel in 0..channels {
            let a = (start + offset) * channels + channel;
            let b = (start + frames - 1 - offset) * channels + channel;
            samples.swap(a, b);
        }
    }
}

/// 对选区内每个采样应用变换（index 为选区内帧下标）。
fn apply_region(
    samples: &mut [f32],
    channels: usize,
    start: usize,
    end: usize,
    transform: impl Fn(f32, usize, usize) -> f32,
) {
    for frame in start..end {
        for channel in 0..channels {
            let index = frame * channels + channel;
            samples[index] = transform(samples[index], frame - start, channel);
        }
    }
}

/// 响/轻：选区内固定增益，边界按官方 VolumeEffect 做 0.01 s 指数过渡。
///
/// `exponentialRampToValueAtTime` 是线性域的指数插值：v(t) =
/// v0 * (v1/v0)^((t-t0)/(t1-t0))。
fn apply_volume_effect(
    samples: &mut [f32],
    channels: usize,
    start: usize,
    end: usize,
    sample_rate: u32,
    volume: f64,
) {
    let ramp_frames = (VOLUME_RAMP_SECONDS * sample_rate as f64) as usize;
    // 官方把上升沿放在 max(0, start - ramp)；从 1 指数逼近目标增益。
    let ramp_start = start.saturating_sub(ramp_frames);
    let gain_at = |frame: usize| -> f64 {
        let position = frame as f64;
        if frame < ramp_start || frame >= end + ramp_frames {
            return 1.0;
        }
        if frame < start {
            let progress = (position - ramp_start as f64) / (start - ramp_start).max(1) as f64;
            return volume.powf(progress);
        }
        if frame < end {
            return volume;
        }
        let progress = (position - end as f64) / ramp_frames.max(1) as f64;
        volume.powf(1.0 - progress)
    };
    apply_region(
        samples,
        channels,
        ramp_start,
        (end + ramp_frames).min(samples.len() / channels),
        |sample, index, _| (sample as f64 * gain_at(index + ramp_start)) as f32,
    );
}

/// 静音：选区置零，两端按官方 MuteEffect 做 0.001 s 线性过渡。
///
/// 下降沿放在选区前的 `max(0, start - ramp)`，上升沿放在选区后的
/// `end + ramp`（越过缓冲末尾时截断）；过渡段之外的采样保持原样。
fn apply_mute(samples: &mut [f32], channels: usize, start: usize, end: usize, sample_rate: u32) {
    let ramp_frames = (MUTE_RAMP_SECONDS * sample_rate as f64) as usize;
    let ramp_start = start.saturating_sub(ramp_frames);
    let total_frames = samples.len() / channels;
    let gain_at = |frame: usize| -> f64 {
        let ramp_end = (end + ramp_frames).min(total_frames);
        if frame < ramp_start || frame >= ramp_end {
            return 1.0;
        }
        if frame < start {
            // 下降沿：从 1 线性降到 0（start == ramp_start 时该段为空）。
            let progress = (frame - ramp_start) as f64 / (start - ramp_start).max(1) as f64;
            return 1.0 - progress;
        }
        if frame < end {
            return 0.0;
        }
        // 上升沿：从 0 线性回到 1。
        (frame - end) as f64 / ramp_frames.max(1) as f64
    };
    apply_region(
        samples,
        channels,
        ramp_start,
        (end + ramp_frames).min(total_frames),
        |sample, index, _| (sample as f64 * gain_at(index + ramp_start)) as f32,
    );
}

/// 按播放速率重读选区（官方 faster/slower 的 playbackRate 语义）。
///
/// 选区读指针每输出一个样本前进 `rate` 步，线性插值；选区外原速原样。
/// 与混音器的线性重采样同一套插值方式。
fn resample_region(
    samples: &[f32],
    channels: usize,
    start: usize,
    end: usize,
    rate: f64,
) -> Vec<f32> {
    let frames = samples.len() / channels;
    let affected = end - start;
    let adjusted = ((affected as f64 / rate).floor() as usize).max(1);
    let mut output = Vec::with_capacity((frames - affected + adjusted) * channels);
    // 前段原样。
    output.extend_from_slice(&samples[..start * channels]);
    // 选区：按 rate 步长线性插值重读。
    for step in 0..adjusted {
        let position = start as f64 + step as f64 * rate;
        let index = (position.floor() as usize).min(end - 1);
        let next = (index + 1).min(end - 1);
        let frac = (position - position.floor()) as f32;
        for channel in 0..channels {
            let a = samples[index * channels + channel];
            let b = samples[next * channels + channel];
            output.push(a + (b - a) * frac);
        }
    }
    // 后段原样。
    output.extend_from_slice(&samples[end * channels..]);
    output
}

/// 二极管整形曲线（官方 `createDiodeNode` 的分段函数，vb=0.2 vl=0.4 h=0.65）。
fn diode_shape(voltage: f64) -> f64 {
    const VB: f64 = 0.2;
    const VL: f64 = 0.4;
    const H: f64 = 0.65;
    if voltage <= VB {
        0.0
    } else if voltage <= VL {
        H * (voltage - VB) * (voltage - VB) / (2.0 * VL - 2.0 * VB)
    } else {
        H * voltage - H * VL + H * (voltage - VB) * (voltage - VB) / (2.0 * VL - 2.0 * VB)
    }
}

/// RBJ 高通双二阶滤波器（官方 highpass，f0=1000 Hz，Q=1）。
#[derive(Debug, Clone, Copy)]
struct HighpassFilter {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    x1: f64,
    x2: f64,
    y1: f64,
    y2: f64,
}

impl HighpassFilter {
    /// 按采样率建滤波器系数。
    fn new(sample_rate: f64) -> Self {
        let w0 = std::f64::consts::TAU * ROBOT_HIGHPASS_HZ / sample_rate;
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / 2.0; // Q = 1
        let a0 = 1.0 + alpha;
        Self {
            b0: (1.0 + cos_w0) / 2.0 / a0,
            b1: -(1.0 + cos_w0) / a0,
            b2: (1.0 + cos_w0) / 2.0 / a0,
            a1: -2.0 * cos_w0 / a0,
            a2: (1.0 - alpha) / a0,
            x1: 0.0,
            x2: 0.0,
            y1: 0.0,
            y2: 0.0,
        }
    }

    /// 处理一个样本。
    fn process(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2
            - self.a1 * self.y1
            - self.a2 * self.y2;
        self.x2 = self.x1;
        self.x1 = x;
        self.y2 = self.y1;
        self.y1 = y;
        y
    }
}

/// WebAudio DynamicsCompressor 语义的压缩器（threshold=-5 knee=15 ratio=12
/// attack=0 release=0.25，官方 robot/echo 的 compressor 参数）。
#[derive(Debug, Clone, Copy)]
struct Compressor {
    threshold_db: f64,
    knee_db: f64,
    slope: f64,
    attack_coefficient: f64,
    release_coefficient: f64,
    smooth_gain: f64,
}

impl Compressor {
    /// 按采样率建压缩器。
    fn new(sample_rate: f64) -> Self {
        // attack = 0 → 系数 0（立即压缩）；release 0.25 s。
        let release_seconds = 0.25;
        Self {
            threshold_db: -5.0,
            knee_db: 15.0,
            slope: 1.0 / 12.0,
            attack_coefficient: 0.0,
            release_coefficient: (-1.0 / (release_seconds * sample_rate)).exp(),
            smooth_gain: 1.0,
        }
    }

    /// 静态曲线：软膝 + 线性压缩段（dB 域）。
    fn curve_gain_db(&self, level_db: f64) -> f64 {
        let knee_start = self.threshold_db - self.knee_db / 2.0;
        if level_db < knee_start {
            level_db
        } else if level_db <= self.threshold_db + self.knee_db / 2.0 {
            // 经典软膝：y = x + (slope-1)(x - kneeStart)^2 / (2 knee)
            let offset = level_db - knee_start;
            level_db + (self.slope - 1.0) * offset * offset / (2.0 * self.knee_db)
        } else {
            self.threshold_db + self.slope * (level_db - self.threshold_db)
        }
    }

    /// 处理一个样本，返回压缩后的输出。
    fn process(&mut self, x: f64) -> f64 {
        // 检测电平（dB）；静音下探到 -120 dB 防止 log(0)。
        let level_db = 20.0 * (x.abs().max(1e-6)).log10();
        let target_gain = 10.0_f64.powf((self.curve_gain_db(level_db) - level_db) / 20.0);
        // attack/release 平滑（线性域）：低于当前平滑值时用 attack 系数。
        let coefficient = if target_gain < self.smooth_gain {
            self.attack_coefficient
        } else {
            self.release_coefficient
        };
        self.smooth_gain = coefficient * self.smooth_gain + (1.0 - coefficient) * target_gain;
        x * self.smooth_gain
    }
}

/// 机器人效果：官方 ring-modulator 图的采样域移植。
///
/// 三条并联支路（vcDiode3 / vcDiode4 / vInInverter3）加上高通支路求和后
/// 过压缩器；选区外直通。
fn apply_robot(samples: &mut [f32], channels: usize, start: usize, end: usize, sample_rate: u32) {
    let sample_rate_f = sample_rate as f64;
    let oscillator_scale = std::f64::consts::TAU * ROBOT_FREQUENCY / sample_rate_f;
    // 每通道一份滤波/压缩状态，互不串扰。
    for channel in 0..channels {
        let mut filter = HighpassFilter::new(sample_rate_f);
        let mut compressor = Compressor::new(sample_rate_f);
        for frame in start..end {
            let index = frame * channels + channel;
            let input = samples[index] as f64;
            // 载波（官方 oscillator.start(0) 后相位随绝对时间推进）。
            let oscillator = (oscillator_scale * frame as f64).sin();
            let carrier = 0.5 * oscillator;
            let branch_low = diode_shape(-(input + carrier));
            let branch_high = diode_shape(input + carrier);
            // -(diode(carrier) + diode(-carrier))：载波直通整形。
            let branch_carrier = -(diode_shape(carrier) + diode_shape(-carrier));
            let filtered = filter.process(input);
            let compressed =
                compressor.process(branch_low + branch_high + branch_carrier + filtered);
            samples[index] = compressed as f32;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 48_000;

    /// 单声道测试缓冲。
    fn mono(samples: &[f32]) -> AudioBuffer {
        AudioBuffer {
            sample_rate: RATE,
            channels: 1,
            samples: samples.to_vec(),
        }
    }

    #[test]
    fn reverses_only_within_region() {
        let buffer = mono(&[0.1, 0.2, 0.3, 0.4, 0.5, 0.6]);
        let output = apply_effect(&buffer, SoundEffect::Reverse, 1.0 / 6.0, 5.0 / 6.0);
        // 选区 [1,5) 反转，两端原样。
        assert_eq!(output.samples, vec![0.1, 0.5, 0.4, 0.3, 0.2, 0.6]);
    }

    #[test]
    fn fade_in_ramps_from_zero_and_fade_out_to_zero() {
        // 线性包络逐样本推进，最后一个选区样本接近但不等于端点。
        let buffer = mono(&vec![0.5; 4_800]);
        let fade_in = apply_effect(&buffer, SoundEffect::FadeIn, 0.0, 1.0);
        assert!(fade_in.samples[0].abs() < 1e-6, "淡入首样本应为 0");
        let last = *fade_in.samples.last().expect("非空");
        assert!((last - 0.5).abs() < 1e-3, "淡入末样本应接近原幅度");
        let fade_out = apply_effect(&buffer, SoundEffect::FadeOut, 0.0, 1.0);
        assert!(
            (fade_out.samples[0] - 0.5).abs() < 1e-6,
            "淡出首样本应为原幅度"
        );
        assert!(
            (*fade_out.samples.last().expect("非空")).abs() < 1e-3,
            "淡出末样本应接近 0"
        );
    }

    #[test]
    fn louder_scales_region_and_softer_attenuates() {
        // 0.1 s 静音余量避开 0.01 s 过渡带；脉冲落在余量之后的第一个样本。
        let pad = vec![0.0f32; RATE as usize / 10];
        let mut source = pad.clone();
        source.push(0.4);
        source.extend(pad.iter().copied());
        let buffer = mono(&source);
        let center = RATE as usize / 10;
        let louder = apply_effect(&buffer, SoundEffect::Louder, 0.0, 1.0);
        assert!(
            (louder.samples[center] - 0.5).abs() < 1e-4,
            "响应为 0.4 × 1.25"
        );
        let softer = apply_effect(&buffer, SoundEffect::Softer, 0.0, 1.0);
        assert!(
            (softer.samples[center] - 0.3).abs() < 1e-4,
            "轻应为 0.4 × 0.75"
        );
    }

    #[test]
    fn faster_shortens_and_slower_lengthens_by_pitch_ratio() {
        let frames = 4_800; // 0.1 s
        let buffer = mono(&vec![0.3; frames]);
        let faster = apply_effect(&buffer, SoundEffect::Faster, 0.0, 1.0);
        let expected = (frames as f64 / PITCH_RATIO).floor() as usize;
        assert_eq!(faster.samples.len(), expected, "快应按 2^(4/12) 缩短");
        let slower = apply_effect(&buffer, SoundEffect::Slower, 0.0, 1.0);
        let expected_slow = (frames as f64 * PITCH_RATIO).floor() as usize;
        assert_eq!(slower.samples.len(), expected_slow, "慢应按 2^(4/12) 拉长");
        // 选区外不受影响：选区 [0, half) 加快，后半原样保留。
        let half = apply_effect(&buffer, SoundEffect::Faster, 0.0, 0.5);
        let tail = *half.samples.last().expect("非空");
        assert!((tail - 0.3).abs() < 1e-6, "选区外采样应保持 0.3");
    }

    #[test]
    fn robot_modulates_and_stays_bounded() {
        let frames = 4_800;
        let buffer = mono(&vec![0.5; frames]);
        let output = apply_effect(&buffer, SoundEffect::Robot, 0.0, 1.0);
        assert_eq!(output.samples.len(), frames, "机器人不改变时长");
        let peak = output.samples.iter().fold(0.0f32, |a, s| a.max(s.abs()));
        assert!(peak > 0.01, "载波应调制出非零输出");
        assert!(peak < 2.0, "压缩器应把输出压回有限范围");
        // 选区外直通：前半原样，机器人只作用在选区里。
        let selective = mono(&vec![0.5; frames]);
        let region = apply_effect(&selective, SoundEffect::Robot, 0.5, 1.0);
        assert_eq!(region.samples[0], 0.5, "选区外采样应原样保留");
    }

    #[test]
    fn region_outside_selection_untouched_for_gain_effects() {
        let buffer = mono(&[0.5; 200]);
        let output = apply_effect(&buffer, SoundEffect::FadeIn, 0.5, 1.0);
        assert_eq!(&output.samples[..100], &[0.5; 100], "选区前段应原样");
        assert!(output.samples[100].abs() < 1e-6, "选区首样本应从 0 开始");
    }

    #[test]
    fn mute_zeroes_region_with_short_ramps_and_keeps_outside() {
        // 0.1 s（4800 帧）缓冲，选区取中段 [1200, 3600)。
        let buffer = mono(&vec![0.5; 4_800]);
        let output = apply_effect(&buffer, SoundEffect::Mute, 0.25, 0.75);
        assert_eq!(output.samples.len(), 4_800, "静音不改变时长");
        // 1 ms 过渡只有 48 帧：过渡段之前的开头保持原幅度。
        assert_eq!(output.samples[1_151], 0.5, "下降沿之前的采样应原样");
        // 下降沿（[1152, 1200)）线性递减，中点大约是原幅度的一半。
        let ramp_down = output.samples[1_176];
        assert!(
            ramp_down > 0.05 && ramp_down < 0.45,
            "下降沿应线性过渡：{ramp_down}"
        );
        // 选区内全部置零。
        assert!(
            output.samples[1_200..3_600]
                .iter()
                .all(|sample| sample.abs() < 1e-6),
            "选区内采样应为 0"
        );
        // 上升沿（[3600, 3648)）线性回升；尾部保持原幅度。
        let ramp_up = output.samples[3_624];
        assert!(
            ramp_up > 0.05 && ramp_up < 0.45,
            "上升沿应线性过渡：{ramp_up}"
        );
        assert_eq!(output.samples[4_799], 0.5, "上升沿之后的采样应原样");
    }

    #[test]
    fn mute_without_selection_zeroes_the_whole_buffer() {
        // 整段静音时两端过渡被缓冲边界截断，所有样本都应为 0。
        let buffer = mono(&vec![0.5; 4_800]);
        let output = apply_effect(&buffer, SoundEffect::Mute, 0.0, 1.0);
        assert!(
            output.samples.iter().all(|sample| sample.abs() < 1e-6),
            "整段静音应把所有采样置零"
        );
    }
}
