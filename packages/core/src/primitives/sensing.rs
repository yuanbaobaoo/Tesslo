//! 侦测类原语（R3 的一小步）：项目计时器与用户名。
//!
//! 计时器状态在 `Flags` 里，由绿旗重置；时钟由调度器注入，测试可复现。

use crate::model::target::Target;
use crate::primitives::{Args, Flags};
use crate::value::Value;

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
pub fn mouse_x(_args: &Args, _target: &Target, _flags: &mut Flags) -> Value {
    Value::Num(0.0)
}

/// 鼠标 Y（`sensing_mousey`）。
///
/// @param _args - 无。
/// @param _target - 当前目标。
/// @param _flags - 端上状态。
/// @returns 0。
pub fn mouse_y(_args: &Args, _target: &Target, _flags: &mut Flags) -> Value {
    Value::Num(0.0)
}

/// 鼠标是否按下（`sensing_mousedown`）：无头下为 false。
///
/// @param _args - 无。
/// @param _target - 当前目标。
/// @param _flags - 端上状态。
/// @returns false。
pub fn mouse_down(_args: &Args, _target: &Target, _flags: &mut Flags) -> Value {
    Value::Bool(false)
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
/// @param flags - 端上状态（计时器）。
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
        // 没有音频引擎时恒假，与官方 `this.runtime.audioEngine && ...` 一致。
        _ => Value::Bool(false),
    }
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
}
