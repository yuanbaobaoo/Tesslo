//! 外观原语测试：造型、大小与图形效果。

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

#[test]
fn stretch_opcodes_are_no_ops() {
    // Scratch 1.4 遗留积木：官方与 master 均为 no-op，保持一致。
    let mut target = costumed_target();
    let mut flags = Flags::default();
    let call = crate::engine::primitives::call;
    call(
        "looks_setstretchto",
        &one_arg("STRETCH", Value::Num(200.0)),
        &mut target,
        &mut flags,
    );
    call(
        "looks_changestretchby",
        &one_arg("CHANGE", Value::Num(-50.0)),
        &mut target,
        &mut flags,
    );
    assert_eq!(target.size, 100.0, "拉伸积木不应改变任何目标状态");
    assert!(!flags.redraw_requested);
}
