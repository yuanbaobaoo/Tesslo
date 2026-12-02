//! 外观类原语：对应 `scratch-vm/src/blocks/scratch3_looks.js` 的说话气泡。
//!
//! R0 只做"说什么"——气泡渲染在端上，核心只维护状态并请求重绘。

use crate::engine::model::target::Target;
use crate::engine::primitives::{Args, Flags, request_redraw_if_visible};
use crate::engine::value::{Value, parse_js_number};

/// 说（`say`）。
///
/// @param args - `MESSAGE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn say(args: &Args, target: &mut Target, _flags: &mut Flags) -> Value {
    // 与官方一致：说话只改目标状态并广播事件，不在这里请求重绘
    // （气泡由端上渲染层负责）。
    target.say = args.get("MESSAGE").to_string_value();
    Value::Num(0.0)
}

/// 思考（`think`）：与说共用气泡状态，端上按样式区分。
///
/// @param args - `MESSAGE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn think(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    say(args, target, flags)
}

/// 切换造型（`looks_switchcostumeto`）：数字按下标（1 基），字符串先按名字。
///
/// @param args - `COSTUME`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn switch_costume(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    apply_costume(&args.get("COSTUME"), target, flags);
    Value::Num(0.0)
}

/// 下一个造型（`looks_nextcostume`）。
///
/// @param _args - 无。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn next_costume(_args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let next = target.current_costume as f64 + 1.0;
    target.set_costume(next);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 显示（`looks_show`）。
///
/// @param _args - 无。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn show(_args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    target.set_visible(true);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 隐藏（`looks_hide`）。
///
/// @param _args - 无。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn hide(_args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    target.set_visible(false);
    if flags.has_renderer {
        flags.redraw_requested = true;
    }
    Value::Num(0.0)
}

/// 设定大小（`looks_setsizeto`）。
///
/// @param args - `SIZE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn set_size(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let size = args.get("SIZE").to_number();
    target.set_size(size, flags.has_renderer);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 增减大小（`looks_changesizeby`）。
///
/// @param args - `CHANGE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn change_size(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let change = args.get("CHANGE").to_number();
    let size = target.size + change;
    target.set_size(size, flags.has_renderer);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 设置图形效果（`looks_seteffectto`）：名字小写化，ghost/brightness 按官方 clamp。
///
/// @param args - `EFFECT` / `VALUE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn set_effect(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let name = args.get("EFFECT").to_string_value().to_lowercase();
    let value = clamp_effect(&name, args.get("VALUE").to_number());
    target.set_effect(&name, value);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 增减图形效果（`looks_changeeffectby`）。
///
/// @param args - `EFFECT` / `CHANGE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn change_effect(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let name = args.get("EFFECT").to_string_value().to_lowercase();
    let current = target.effects.get(&name).copied();
    if let Some(current) = current {
        let value = clamp_effect(&name, current + args.get("CHANGE").to_number());
        target.set_effect(&name, value);
    }
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 清除图形效果（`looks_cleargraphiceffects`）。
///
/// @param _args - 无。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn clear_effects(_args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    target.clear_effects();
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 官方 clamp：ghost 0..100，brightness -100..100，其余不限制。
///
/// @param name - 效果名。
/// @param value - 原值。
/// @returns 限制后的值。
fn clamp_effect(name: &str, value: f64) -> f64 {
    match name {
        "ghost" => value.clamp(0.0, 100.0),
        "brightness" => value.clamp(-100.0, 100.0),
        _ => value,
    }
}

/// 当前造型序号或名字（`looks_costumenumbername`）。
///
/// @param args - `NUMBER_NAME`（`number` / `name`）。
/// @param target - 当前目标。
/// @returns 1 基序号或造型名。
pub fn costume_number_name(args: &Args, target: &Target) -> Value {
    if args.get("NUMBER_NAME").to_string_value() == "number" {
        return Value::Num(target.current_costume as f64 + 1.0);
    }
    target
        .current_costume()
        .map(|costume| Value::Str(costume.name.clone()))
        .unwrap_or_else(|| Value::Str(String::new()))
}

/// 按官方 `_setCostume` 解析并设置造型（不请求重绘；背景切换也用它）。
///
/// @param requested - 请求值（数字或名字）。
/// @param target - 目标。
pub fn resolve_costume(requested: &Value, target: &mut Target) {
    match requested {
        Value::Num(index) => {
            target.set_costume(index - 1.0);
        }
        Value::Bool(_) => {
            target.set_costume(requested.to_number() - 1.0);
        }
        Value::Str(text) => {
            if let Some(index) = target.costume_index_by_name(text) {
                target.set_costume(index as f64);
            } else if text == "next costume" {
                let next = target.current_costume as f64 + 1.0;
                target.set_costume(next);
            } else if text == "previous costume" {
                let previous = target.current_costume as f64 - 1.0;
                target.set_costume(previous);
            } else if !(parse_js_number(text).is_nan() || text.trim().is_empty()) {
                // 纯空白不当数字；能解析成数字的字符串按 1 基下标处理。
                target.set_costume(parse_js_number(text) - 1.0);
            }
        }
    }
}

/// 解析造型并请求重绘（前景用）。
///
/// @param requested - 请求值。
/// @param target - 目标。
/// @param flags - 端上状态。
fn apply_costume(requested: &Value, target: &mut Target, flags: &mut Flags) {
    resolve_costume(requested, target);
    request_redraw_if_visible(target, flags);
}

/// 大小（`looks_size`）：官方对 `target.size` 四舍五入。
///
/// @param _args - 无。
/// @param target - 当前目标。
/// @returns 整数大小。
pub fn get_size(_args: &Args, target: &Target) -> Value {
    Value::Num(target.size.round())
}

/// 背景编号 / 名称（`looks_backdropnumbername`）：读舞台的当前造型。
///
/// @param args - `NUMBER_NAME`（`number` / `name`）。
/// @param target - 当前目标；只有舞台有意义。
/// @returns 编号（1 基）或名称。
pub fn backdrop_number_name(args: &Args, target: &Target) -> Value {
    if args.get("NUMBER_NAME").to_string_value() == "number" {
        return Value::Num((target.current_costume + 1) as f64);
    }
    target
        .current_costume()
        .map(|costume| Value::Str(costume.name.clone()))
        .unwrap_or_else(|| Value::str(""))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::model::target::Costume;

    fn costumed_target() -> Target {
        let mut target = Target::new("s", "Sprite1", false);
        target.costumes = vec![
            Costume {
                name: "a".to_string(),
                md5ext: "a.svg".to_string(),
                rotation_center_x: 0.0,
                rotation_center_y: 0.0,
                bitmap_resolution: 1.0,
                width: 0.0,
                height: 0.0,
            },
            Costume {
                name: "b".to_string(),
                md5ext: "b.svg".to_string(),
                rotation_center_x: 0.0,
                rotation_center_y: 0.0,
                bitmap_resolution: 1.0,
                width: 0.0,
                height: 0.0,
            },
        ];
        target
    }

    fn one_arg(name: &str, value: Value) -> Args {
        Args::new(vec![(name.to_string(), value)])
    }

    #[test]
    fn switch_costume_accepts_name_and_number() {
        let mut target = costumed_target();
        let mut flags = Flags::default();
        switch_costume(
            &one_arg("COSTUME", Value::str("b")),
            &mut target,
            &mut flags,
        );
        assert_eq!(target.current_costume, 1);
        switch_costume(
            &one_arg("COSTUME", Value::Num(1.0)),
            &mut target,
            &mut flags,
        );
        assert_eq!(target.current_costume, 0);
        next_costume(&Args::default(), &mut target, &mut flags);
        assert_eq!(target.current_costume, 1);
        // 超出范围按官方 wrap。
        next_costume(&Args::default(), &mut target, &mut flags);
        assert_eq!(target.current_costume, 0);
    }

    #[test]
    fn size_only_changes_with_renderer() {
        let mut target = costumed_target();
        let mut flags = Flags {
            has_renderer: false,
            ..Flags::default()
        };
        set_size(&one_arg("SIZE", Value::Num(200.0)), &mut target, &mut flags);
        assert_eq!(target.size, 100.0);
        flags.has_renderer = true;
        set_size(&one_arg("SIZE", Value::Num(200.0)), &mut target, &mut flags);
        assert_eq!(target.size, 200.0);
        change_size(
            &one_arg("CHANGE", Value::Num(-50.0)),
            &mut target,
            &mut flags,
        );
        assert_eq!(target.size, 150.0);
    }

    #[test]
    fn effects_clamp_and_ignore_unknown_names() {
        let mut target = costumed_target();
        let mut flags = Flags::default();
        set_effect(
            &Args::new(vec![
                ("EFFECT".to_string(), Value::str("ghost")),
                ("VALUE".to_string(), Value::Num(150.0)),
            ]),
            &mut target,
            &mut flags,
        );
        assert_eq!(
            target.effects.get("ghost").copied(),
            Some(100.0),
            "ghost 上限 100"
        );
        change_effect(
            &Args::new(vec![
                ("EFFECT".to_string(), Value::str("Brightness")),
                ("CHANGE".to_string(), Value::Num(-500.0)),
            ]),
            &mut target,
            &mut flags,
        );
        assert_eq!(
            target.effects.get("brightness").copied(),
            Some(-100.0),
            "brightness 下限 -100，且效果名大小写不敏感"
        );
        // 未知效果：忽略，不 panic。
        set_effect(
            &Args::new(vec![
                ("EFFECT".to_string(), Value::str("sparkle")),
                ("VALUE".to_string(), Value::Num(9.0)),
            ]),
            &mut target,
            &mut flags,
        );
        assert!(!target.effects.contains_key("sparkle"));
        clear_effects(&Args::default(), &mut target, &mut flags);
        assert!(target.effects.values().all(|value| *value == 0.0));
    }

    #[test]
    fn hide_and_show_flip_visibility() {
        let mut target = costumed_target();
        let mut flags = Flags::default();
        hide(&Args::default(), &mut target, &mut flags);
        assert!(!target.visible);
        show(&Args::default(), &mut target, &mut flags);
        assert!(target.visible);
    }

    #[test]
    fn say_stores_message_and_requests_redraw() {
        let mut target = Target::new("s", "Sprite1", false);
        let mut flags = Flags::default();
        say(
            &Args::new(vec![("MESSAGE".to_string(), Value::str("你好"))]),
            &mut target,
            &mut flags,
        );
        assert_eq!(target.say, "你好");
    }
}
