//! 侦测类原语（R3 的一小步）：项目计时器与用户名。
//!
//! 计时器状态在 `Flags` 里，由绿旗重置；时钟由调度器注入，测试可复现。

use crate::engine::model::target::Target;
use crate::engine::primitives::{Args, Flags};
use crate::engine::value::Value;

/// 「响度 > N」判定的阈值，与官方 `isLoud()` 的 10 一致。
const LOUDNESS_THRESHOLD: f64 = 10.0;

/// 解析颜色输入（`#rrggbb`、`0xRRGGBB` 或十进制整数）。
fn parse_color(value: &Value) -> Option<u32> {
    let text = value.to_string_value();
    let trimmed = text.trim();
    if let Some(hex) = trimmed
        .strip_prefix('#')
        .or_else(|| trimmed.strip_prefix("0x"))
        .or_else(|| trimmed.strip_prefix("0X"))
    {
        return u32::from_str_radix(hex, 16)
            .ok()
            .map(|value| value & 0xFFFFFF);
    }
    if let Ok(value) = trimmed.parse::<f64>()
        && value.is_finite()
        && value >= 0.0
    {
        return Some((value as u32) & 0xFFFFFF);
    }
    None
}

/// 碰到颜色（`sensing_touchingcolor`）：交给宿主做像素判断。
///
/// @param args - `COLOR`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 是否碰到。
pub fn touching_color(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let color = parse_color(&args.get("COLOR")).unwrap_or(0);
    let hit = flags
        .color_probe
        .map(|probe| probe(target, color, 0, 5))
        .unwrap_or(false);
    Value::Bool(hit)
}

/// 颜色碰到颜色（`sensing_coloristouchingcolor`）。
///
/// @param args - `COLOR` / `COLOR2`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 是否碰到。
pub fn color_is_touching_color(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let color = parse_color(&args.get("COLOR")).unwrap_or(0);
    let other = parse_color(&args.get("COLOR2")).unwrap_or(0);
    let hit = flags
        .color_probe
        .map(|probe| probe(target, color, other, 5))
        .unwrap_or(false);
    Value::Bool(hit)
}

/// 计时器（`sensing_timer`）：返回距绿旗的秒数。
///
/// @param _args - 无。
/// @param _target - 当前目标（未使用）。
/// @param flags - 端上状态。
/// @returns 秒数。
pub fn timer(_args: &Args, _target: &mut Target, flags: &mut Flags) -> Value {
    let elapsed = (flags.now_ms - flags.timer_start_ms).max(0.0);
    Value::Num(elapsed / 1000.0)
}

/// 重置计时器（`sensing_resettimer`）。
///
/// @param _args - 无。
/// @param _target - 当前目标（未使用）。
/// @param flags - 端上状态。
/// @returns 0。
pub fn reset_timer(_args: &Args, _target: &mut Target, flags: &mut Flags) -> Value {
    flags.timer_start_ms = flags.now_ms;
    Value::Num(0.0)
}

/// 鼠标 X（`sensing_mousex`）：无头运行没有输入设备，官方默认在原点。
///
/// @param _args - 无。
/// @param _target - 当前目标。
/// @param _flags - 端上状态。
/// @returns 0。
pub fn mouse_x(_args: &Args, _target: &Target, flags: &mut Flags) -> Value {
    Value::Num(flags.mouse_x)
}

/// 鼠标 Y（`sensing_mousey`）。
///
/// @param _args - 无。
/// @param _target - 当前目标。
/// @param _flags - 端上状态。
/// @returns 0。
pub fn mouse_y(_args: &Args, _target: &Target, flags: &mut Flags) -> Value {
    Value::Num(flags.mouse_y)
}

/// 鼠标是否按下（`sensing_mousedown`）：无头下为 false。
///
/// @param _args - 无。
/// @param _target - 当前目标。
/// @param _flags - 端上状态。
/// @returns false。
pub fn mouse_down(_args: &Args, _target: &Target, flags: &mut Flags) -> Value {
    Value::Bool(flags.mouse_down)
}

/// 按键是否按下（`sensing_keypressed`）：无头下为 false。
///
/// @param _args - `KEY_OPTION`（忽略）。
/// @param _target - 当前目标。
/// @param _flags - 端上状态。
/// @returns false。
pub fn key_pressed(_args: &Args, _target: &Target, _flags: &mut Flags) -> Value {
    Value::Bool(false)
}

/// 最近一次回答（`sensing_answer`）：没有问过时为官方默认的空串。
///
/// @param _args - 无。
/// @param _target - 当前目标。
/// @param flags - 端上状态。
/// @returns 回答文本。
pub fn answer(_args: &Args, _target: &Target, flags: &mut Flags) -> Value {
    Value::Str(flags.answer.clone())
}

/// 用户名（`sensing_username`）：未登录时为空串，与官方一致。
///
/// @param _args - 无。
/// @param _target - 当前目标（未使用）。
/// @param _flags - 端上状态。
/// @returns 空串。
pub fn username(_args: &Args, _target: &mut Target, _flags: &mut Flags) -> Value {
    Value::str("")
}

/// 大于判定的谓词（`event_whengreaterthan`）：计时器 / 响度。
///
/// @param args - `WHENGREATERTHANMENU` / `VALUE`。
/// @param _target - 当前目标（未使用）。
/// @param flags - 端上状态（计时器与响度）。
/// @returns 布尔。
pub fn when_greater_than(args: &Args, _target: &mut Target, flags: &mut Flags) -> Value {
    let option = args
        .get("WHENGREATERTHANMENU")
        .to_string_value()
        .to_lowercase();
    let value = args.get("VALUE").to_number();
    match option.as_str() {
        "timer" => {
            let seconds = (flags.now_ms - flags.timer_start_ms).max(0.0) / 1000.0;
            Value::Bool(seconds > value)
        }
        // 未接线时读数为 -1，与官方「无音频引擎时恒假」一致。
        "loudness" => Value::Bool(flags.loudness > value),
        _ => Value::Bool(false),
    }
}

/// 当前时间分量（`sensing_current`）：按宿主给的时区偏移取本地时间。
///
/// @param args - `CURRENTMENU`（`YEAR` / `MONTH` / `DATE` / `DAYOFWEEK` /
/// `HOUR` / `MINUTE` / `SECOND`）。
/// @param _target - 当前目标（未使用）。
/// @param flags - 端上状态（时钟与时区）。
/// @returns 对应分量；未知菜单为 0。
pub fn current(args: &Args, _target: &Target, flags: &mut Flags) -> Value {
    let menu = args.get("CURRENTMENU").to_string_value().to_lowercase();
    let parts = local_parts(flags);
    let value = match menu.as_str() {
        "year" => f64::from(parts.year),
        "month" => f64::from(parts.month),
        "date" => f64::from(parts.day),
        "dayofweek" => f64::from(parts.weekday),
        "hour" => f64::from(parts.hour),
        "minute" => f64::from(parts.minute),
        "second" => f64::from(parts.second),
        _ => 0.0,
    };
    Value::Num(value)
}

/// 距 2000-01-01 的天数（`sensing_dayssince2000`）。
///
/// 官方的 DST 修正项会把它约简成"UTC 时间差"，这里直接用 UTC 差值。
///
/// @param _args - 无。
/// @param _target - 当前目标（未使用）。
/// @param flags - 端上状态（时钟）。
/// @returns 天数（含小数）。
pub fn days_since_2000(_args: &Args, _target: &Target, flags: &mut Flags) -> Value {
    /// 2000-01-01T00:00:00Z 的 epoch 毫秒。
    const START_2000_MS: f64 = 946_684_800_000.0;
    /// 一天的毫秒数。
    const MS_PER_DAY: f64 = 86_400_000.0;
    Value::Num((flags.now_ms - START_2000_MS) / MS_PER_DAY)
}

/// 响度（`sensing_loudness`）：读宿主注入的麦克风响度。
///
/// 未接线时宿主保持 -1，与官方「无音频引擎返回 -1」一致。
///
/// @param _args - 无。
/// @param _target - 当前目标（未使用）。
/// @param flags - 端上状态（宿主注入的响度）。
/// @returns 0–100；未接线时为 -1。
pub fn loudness(_args: &Args, _target: &Target, flags: &mut Flags) -> Value {
    Value::Num(flags.loudness)
}

/// 是否响亮（`sensing_loud`）：响度 > 10。
///
/// @param _args - 无。
/// @param _target - 当前目标（未使用）。
/// @param flags - 端上状态（宿主注入的响度）。
/// @returns 是否响亮。
pub fn loud(_args: &Args, _target: &Target, flags: &mut Flags) -> Value {
    Value::Bool(flags.loudness > LOUDNESS_THRESHOLD)
}

/// 设置拖拽模式（`sensing_setdragmode`）。
///
/// @param args - `DRAG_MODE`（`draggable` / `not draggable`）。
/// @param target - 当前目标。
/// @returns 0。
pub fn set_drag_mode(args: &Args, target: &mut Target) -> Value {
    target.draggable = args.get("DRAG_MODE").to_string_value() == "draggable";
    Value::Num(0.0)
}

/// 本地时间分量。
struct LocalParts {
    /// 年。
    year: i32,
    /// 月（1..12）。
    month: u32,
    /// 日（1..31）。
    day: u32,
    /// 星期（周日 = 1，与官方 `getDay() + 1` 一致）。
    weekday: u32,
    /// 时。
    hour: u32,
    /// 分。
    minute: u32,
    /// 秒。
    second: u32,
}

/// 把注入的时钟换算成本地时间分量。
///
/// @param flags - 端上状态。
/// @returns 本地时间分量。
fn local_parts(flags: &Flags) -> LocalParts {
    /// 一天的毫秒数。
    const MS_PER_DAY: f64 = 86_400_000.0;
    let offset_ms = f64::from(flags.timezone_offset_min) * 60_000.0;
    let local_ms = flags.now_ms + offset_ms;
    let days = (local_ms / MS_PER_DAY).floor();
    let day_ms = local_ms - days * MS_PER_DAY;
    let (year, month, day) = civil_from_days(days as i64);
    let weekday = (((days as i64 + 4) % 7 + 7) % 7) as u32 + 1;
    let hour = (day_ms / 3_600_000.0).floor() as u32;
    let minute = (day_ms / 60_000.0).floor() as u32 % 60;
    let second = (day_ms / 1000.0).floor() as u32 % 60;
    LocalParts {
        year,
        month,
        day,
        weekday,
        hour,
        minute,
        second,
    }
}

/// 自 1970-01-01 起的天数 → 公历年月日（Howard Hinnant 的算法）。
///
/// @param days - 天数（可为负）。
/// @returns (年, 月, 日)。
fn civil_from_days(days: i64) -> (i32, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = mp + if mp < 10 { 3 } else { -9 };
    let year = year + i64::from(month <= 2);
    (year as i32, month as u32, day as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timer_counts_from_reset_point() {
        let mut target = Target::new("s", "Sprite1", false);
        let mut flags = Flags {
            now_ms: 500.0,
            timer_start_ms: 0.0,
            ..Flags::default()
        };
        assert_eq!(
            timer(&Args::default(), &mut target, &mut flags),
            Value::Num(0.5)
        );
        reset_timer(&Args::default(), &mut target, &mut flags);
        assert_eq!(
            timer(&Args::default(), &mut target, &mut flags),
            Value::Num(0.0)
        );
    }

    #[test]
    fn current_uses_injected_timezone() {
        let target = Target::new("s", "Stage", true);
        // 2026-11-30T12:34:56Z；东八区是 20:34:56。
        let mut flags = Flags {
            now_ms: 1_796_042_096_000.0,
            timezone_offset_min: 480,
            ..Flags::default()
        };
        let menu = |name: &str| args(vec![("CURRENTMENU", Value::str(name))]);
        assert_eq!(
            current(&menu("year"), &target, &mut flags),
            Value::Num(2026.0)
        );
        assert_eq!(
            current(&menu("month"), &target, &mut flags),
            Value::Num(11.0)
        );
        assert_eq!(
            current(&menu("date"), &target, &mut flags),
            Value::Num(30.0)
        );
        assert_eq!(
            current(&menu("hour"), &target, &mut flags),
            Value::Num(20.0)
        );
        assert_eq!(
            current(&menu("minute"), &target, &mut flags),
            Value::Num(34.0)
        );
        assert_eq!(
            current(&menu("second"), &target, &mut flags),
            Value::Num(56.0)
        );
        // 2026-11-30 是周一：官方 getDay()=1 → +1 = 2。
        assert_eq!(
            current(&menu("dayofweek"), &target, &mut flags),
            Value::Num(2.0)
        );
    }

    #[test]
    fn days_since_2000_matches_utc_delta() {
        let target = Target::new("s", "Stage", true);
        let mut flags = Flags {
            now_ms: 946_684_800_000.0 + 2.5 * 86_400_000.0,
            ..Flags::default()
        };
        assert_eq!(
            days_since_2000(&Args::default(), &target, &mut flags),
            Value::Num(2.5)
        );
    }

    /// 构造实参表。
    fn args(entries: Vec<(&str, Value)>) -> Args {
        Args::new(
            entries
                .into_iter()
                .map(|(name, value)| (name.to_string(), value))
                .collect(),
        )
    }

    fn red_probe(_target: &Target, first: u32, second: u32, _tolerance: u8) -> bool {
        first == 0xff0000 && second == 0
    }

    #[test]
    fn touching_color_uses_probe() {
        let mut target = Target::new("s", "Sprite1", false);
        let mut flags = Flags {
            color_probe: Some(red_probe),
            ..Flags::default()
        };
        let hit = touching_color(
            &args(vec![("COLOR", Value::str("#ff0000"))]),
            &mut target,
            &mut flags,
        );
        assert!(matches!(hit, Value::Bool(true)));
        let miss = touching_color(
            &args(vec![("COLOR", Value::str("#00ff00"))]),
            &mut target,
            &mut flags,
        );
        assert!(matches!(miss, Value::Bool(false)));
    }

    #[test]
    fn loudness_defaults_to_unwired_minus_one() {
        let target = Target::new("s", "Sprite1", false);
        let mut flags = Flags::default();
        assert_eq!(
            loudness(&Args::default(), &target, &mut flags),
            Value::Num(-1.0)
        );
    }

    #[test]
    fn loudness_passes_through_injected_value() {
        let target = Target::new("s", "Sprite1", false);
        let mut flags = Flags {
            loudness: 77.0,
            ..Flags::default()
        };
        assert_eq!(
            loudness(&Args::default(), &target, &mut flags),
            Value::Num(77.0)
        );
    }

    #[test]
    fn loud_uses_ten_as_threshold() {
        let target = Target::new("s", "Sprite1", false);
        let mut flags = Flags {
            loudness: 10.0,
            ..Flags::default()
        };
        assert_eq!(
            loud(&Args::default(), &target, &mut flags),
            Value::Bool(false)
        );
        flags.loudness = 10.5;
        assert_eq!(
            loud(&Args::default(), &target, &mut flags),
            Value::Bool(true)
        );
        flags.loudness = -1.0;
        assert_eq!(
            loud(&Args::default(), &target, &mut flags),
            Value::Bool(false)
        );
    }

    #[test]
    fn when_greater_than_loudness_uses_injected_value() {
        let mut target = Target::new("s", "Sprite1", false);
        let menu = |option: &str, value: f64| {
            args(vec![
                ("WHENGREATERTHANMENU", Value::str(option)),
                ("VALUE", Value::Num(value)),
            ])
        };
        let mut flags = Flags {
            loudness: 50.0,
            ..Flags::default()
        };
        assert_eq!(
            when_greater_than(&menu("LOUDNESS", 10.0), &mut target, &mut flags),
            Value::Bool(true)
        );
        assert_eq!(
            when_greater_than(&menu("LOUDNESS", 60.0), &mut target, &mut flags),
            Value::Bool(false)
        );
        // 未接线（-1）时恒假，与「无音频引擎」的官方行为一致。
        flags.loudness = -1.0;
        assert_eq!(
            when_greater_than(&menu("LOUDNESS", 10.0), &mut target, &mut flags),
            Value::Bool(false)
        );
    }
}
