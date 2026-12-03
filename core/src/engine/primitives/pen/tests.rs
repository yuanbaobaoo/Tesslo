//! 画笔原语测试：线/点/清空、HSV 参数、遗留色度/色相与图章。

use super::*;
use crate::engine::model::target::{Costume, PenState, ROTATION_ALL_AROUND, Target};
use crate::engine::primitives::PenCommandKind;

/// 无造型的画笔目标。
fn pen_target() -> Target {
    Target::new("s", "Sprite1", false)
}

/// 带一个造型、可盖章的目标。
fn costumed_target() -> Target {
    let mut target = pen_target();
    target.costumes.push(Costume {
        name: "a".to_string(),
        md5ext: "a.svg".to_string(),
        rotation_center_x: 50.0,
        rotation_center_y: 50.0,
        bitmap_resolution: 1.0,
        width: 100.0,
        height: 100.0,
    });
    target
}

/// 启用画笔扩展与渲染器的端上状态。
fn pen_flags() -> Flags {
    Flags {
        pen_enabled: true,
        has_renderer: true,
        ..Flags::default()
    }
}

/// 构造一个只含单个数值实参的调用。
fn one_arg(name: &str, value: f64) -> Args {
    Args::new(vec![(name.to_string(), Value::Num(value))])
}

#[test]
fn default_pen_color_is_pure_blue() {
    // 官方 DEFAULT_PEN_STATE 的 color4f 就是 [0, 0, 1, 1]。
    let state = PenState::default();
    let color = crate::engine::primitives::pen_color4f(&state);
    assert!((color[0] - 0.0).abs() < 1e-9);
    assert!((color[1] - 0.0).abs() < 1e-9);
    assert!((color[2] - 1.0).abs() < 1e-9);
    assert!((color[3] - 1.0).abs() < 1e-9);
    assert!((state.shade - 50.0).abs() < 1e-9, "默认 shade 为 50");
}

#[test]
fn transparency_maps_to_alpha() {
    let state = PenState {
        transparency: 25.0,
        ..PenState::default()
    };
    assert!((crate::engine::primitives::pen_color4f(&state)[3] - 0.75).abs() < 1e-9);
}

#[test]
fn pen_down_emits_dot_and_clear_emits_command() {
    let mut target = pen_target();
    let mut flags = pen_flags();
    pen_down(&Args::default(), &mut target, &mut flags);
    assert_eq!(flags.pen_commands.len(), 1);
    assert_eq!(
        flags.pen_commands[0].kind,
        PenCommandKind::Dot,
        "落笔应当在当前位置画点"
    );
    assert_eq!(flags.pen_commands[0].diameter, 1.0);
    pen_clear(&Args::default(), &mut target, &mut flags);
    assert_eq!(flags.pen_commands[1].kind, PenCommandKind::Clear);
    // 未启用扩展时不产生任何命令。
    let mut disabled = Flags::default();
    pen_down(&Args::default(), &mut target, &mut disabled);
    assert!(disabled.pen_commands.is_empty());
}

#[test]
fn set_color_to_red_writes_hsv_and_shade() {
    let mut target = pen_target();
    let mut flags = pen_flags();
    set_pen_color_to_color(
        &Args::new(vec![("COLOR".to_string(), Value::str("#ff0000"))]),
        &mut target,
        &mut flags,
    );
    let state = target.pen.as_ref().expect("画笔状态");
    assert!((state.color - 0.0).abs() < 1e-6);
    assert!((state.saturation - 100.0).abs() < 1e-6);
    assert!((state.brightness - 100.0).abs() < 1e-6);
    assert!((state.shade - 50.0).abs() < 1e-6, "shade = brightness / 2");
    pen_down(&Args::default(), &mut target, &mut flags);
    let color = flags.pen_commands[0].color;
    assert!((color[0] - 1.0).abs() < 1e-6);
    assert!((color[1] - 0.0).abs() < 1e-6);
    assert!((color[2] - 0.0).abs() < 1e-6);
}

#[test]
fn size_clamps_and_color_hue_wraps() {
    let mut target = pen_target();
    let mut flags = pen_flags();
    set_pen_size(&one_arg("SIZE", 5000.0), &mut target, &mut flags);
    assert_eq!(target.pen.as_ref().expect("画笔状态").size, 1200.0);
    set_pen_color_param(
        &Args::new(vec![
            ("COLOR_PARAM".to_string(), Value::str("color")),
            ("VALUE".to_string(), Value::Num(150.0)),
        ]),
        &mut target,
        &mut flags,
    );
    // 官方 wrapClamp 的范围是 max-min+1=101，所以 150 环绕到 49。
    assert!((target.pen.as_ref().expect("画笔状态").color - 49.0).abs() < 1e-9);
}

#[test]
fn shade_boundaries_wrap_and_mix_black_white() {
    let mut target = pen_target();
    let mut flags = pen_flags();

    // shade 0：纯色向黑混 10/60，亮度约 16.67。
    set_pen_shade_to_number(&one_arg("SHADE", 0.0), &mut target, &mut flags);
    let dark = target.pen.as_ref().expect("画笔状态").clone();
    assert!((dark.shade - 0.0).abs() < 1e-9);
    assert!((dark.brightness - 100.0 / 6.0).abs() < 0.01);

    // 200 与 0 等价。
    set_pen_shade_to_number(&one_arg("SHADE", 200.0), &mut target, &mut flags);
    let wrapped = target.pen.as_ref().expect("画笔状态").clone();
    assert!((wrapped.shade - 0.0).abs() < 1e-9);
    assert!((wrapped.brightness - dark.brightness).abs() < 1e-9);

    // -1 环绕到 199，参与混色的是 200-199=1。
    set_pen_shade_to_number(&one_arg("SHADE", -1.0), &mut target, &mut flags);
    let negative = target.pen.as_ref().expect("画笔状态").clone();
    assert!((negative.shade - 199.0).abs() < 1e-9);
    assert!(negative.brightness > dark.brightness);

    // shade 100：向白混 50/60，亮度 100、饱和度下降。
    set_pen_shade_to_number(&one_arg("SHADE", 100.0), &mut target, &mut flags);
    let white = target.pen.as_ref().expect("画笔状态").clone();
    assert!((white.brightness - 100.0).abs() < 1e-9);
    assert!(white.saturation < 20.0, "向白混后饱和度应当明显下降");
}

#[test]
fn change_shade_uses_saved_shade_not_hsv_brightness() {
    let mut target = pen_target();
    let mut flags = pen_flags();
    set_pen_color_to_color(
        &Args::new(vec![("COLOR".to_string(), Value::str("#ff0000"))]),
        &mut target,
        &mut flags,
    );
    // 红色 shade=50、brightness=100；用保存的 shade 加 50 得到 100。
    change_pen_shade_by(&one_arg("SHADE", 50.0), &mut target, &mut flags);
    let state = target.pen.as_ref().expect("画笔状态");
    assert!((state.shade - 100.0).abs() < 1e-9);
    assert!(
        state.saturation < 20.0,
        "如果误用 brightness 作基准，shade 会变成 150 而重新回到高饱和"
    );
    assert!((state.brightness - 100.0).abs() < 1e-9);
}

#[test]
fn hue_maps_to_half_range_and_resets_transparency() {
    let mut target = pen_target();
    let mut flags = pen_flags();
    target.pen = Some(PenState {
        transparency: 40.0,
        ..PenState::default()
    });

    set_pen_hue_to_number(&one_arg("HUE", 0.0), &mut target, &mut flags);
    let red = target.pen.as_ref().expect("画笔状态");
    assert!((red.color - 0.0).abs() < 1e-9);
    assert!((red.saturation - 100.0).abs() < 1e-9);
    assert!(
        (red.transparency - 0.0).abs() < 1e-9,
        "设置 hue 会清零透明度"
    );

    // hue 50 -> color 25 -> 纯色相 90°，往返后约 25。
    set_pen_hue_to_number(&one_arg("HUE", 50.0), &mut target, &mut flags);
    let green = target.pen.as_ref().expect("画笔状态");
    assert!((green.color - 25.0).abs() < 0.1, "color={}", green.color);
    assert!((green.saturation - 100.0).abs() < 0.1);

    // hue 100 -> color 50 -> 180° 青色。
    set_pen_hue_to_number(&one_arg("HUE", 100.0), &mut target, &mut flags);
    let cyan = target.pen.as_ref().expect("画笔状态");
    assert!((cyan.color - 50.0).abs() < 0.1);
    assert!((cyan.saturation - 100.0).abs() < 0.1);

    // hue 200 -> color 100 -> HSV 360° 与 0° 等价，往返后回到 0。
    set_pen_hue_to_number(&one_arg("HUE", 200.0), &mut target, &mut flags);
    let wrapped = target.pen.as_ref().expect("画笔状态");
    assert!(wrapped.color < 0.1, "200 应当环绕回红色");
}

#[test]
fn change_hue_wraps_and_keeps_transparency() {
    let mut target = pen_target();
    let mut flags = pen_flags();
    target.pen = Some(PenState {
        transparency: 30.0,
        ..PenState::default()
    });
    set_pen_hue_to_number(&one_arg("HUE", 0.0), &mut target, &mut flags);
    // 再次设置 hue 会清零透明度，重新写回 30 验证 change 不碰它。
    if let Some(state) = target.pen.as_mut() {
        state.transparency = 30.0;
    }
    change_pen_hue_by(&one_arg("HUE", 50.0), &mut target, &mut flags);
    let state = target.pen.as_ref().expect("画笔状态");
    assert!((state.color - 25.0).abs() < 0.1, "color={}", state.color);
    assert!((state.transparency - 30.0).abs() < 1e-9);

    // 从 25 再增加 200（即 color +100）按官方 wrapClamp(0,100) 环绕到 24。
    change_pen_hue_by(&one_arg("HUE", 200.0), &mut target, &mut flags);
    assert!((target.pen.as_ref().expect("画笔状态").color - 24.0).abs() < 0.1);
}

#[test]
fn stamp_records_pose_as_pen_command_and_skips_disabled_or_stage() {
    let mut target = costumed_target();
    target.x = 12.0;
    target.y = -34.0;
    target.direction = 45.0;
    target.size = 80.0;
    target.rotation_style = ROTATION_ALL_AROUND.to_string();
    target.effects.insert("ghost".to_string(), 20.0);
    target.effects.insert("brightness".to_string(), 15.0);
    let mut flags = pen_flags();
    stamp(&Args::default(), &mut target, &mut flags);
    assert_eq!(flags.pen_commands.len(), 1, "图章是一条画笔命令");
    let command = &flags.pen_commands[0];
    assert_eq!(command.kind, PenCommandKind::Stamp);
    assert_eq!(command.target_id, "s");
    assert_eq!(command.costume_md5, "a.svg");
    assert_eq!((command.x1, command.y1), (12.0, -34.0));
    assert_eq!(command.direction, 45.0);
    assert_eq!(command.size, 80.0);
    assert_eq!(command.rotation_style, ROTATION_ALL_AROUND);
    assert_eq!(command.ghost, 20.0);
    assert_eq!(command.brightness, 15.0);
    assert!(flags.redraw_requested);

    // 每次调用各追加一条（宿主按调用顺序画）。
    stamp(&Args::default(), &mut target, &mut flags);
    assert_eq!(flags.pen_commands.len(), 2);

    // 未启用扩展、没有渲染器、舞台目标、没有造型都不产命令。
    let mut disabled = Flags::default();
    stamp(&Args::default(), &mut target, &mut disabled);
    assert!(disabled.pen_commands.is_empty());
    let mut no_renderer = Flags {
        pen_enabled: true,
        has_renderer: false,
        ..Flags::default()
    };
    stamp(&Args::default(), &mut target, &mut no_renderer);
    assert!(no_renderer.pen_commands.is_empty());
    let mut stage = Target::new("stage", "Stage", true);
    stage.costumes = target.costumes.clone();
    let mut stage_flags = pen_flags();
    stamp(&Args::default(), &mut stage, &mut stage_flags);
    assert!(stage_flags.pen_commands.is_empty());
    let mut bare = pen_target();
    let mut bare_flags = pen_flags();
    stamp(&Args::default(), &mut bare, &mut bare_flags);
    assert!(bare_flags.pen_commands.is_empty());
}

#[test]
fn stamp_works_for_hidden_targets() {
    let mut target = costumed_target();
    target.visible = false;
    let mut flags = pen_flags();
    stamp(&Args::default(), &mut target, &mut flags);
    assert_eq!(flags.pen_commands.len(), 1, "官方 penStamp 忽略可见性");
    assert_eq!(flags.pen_commands[0].kind, PenCommandKind::Stamp);
}

#[test]
fn clear_emits_clear_command_after_stamp() {
    let mut target = costumed_target();
    let mut flags = pen_flags();
    stamp(&Args::default(), &mut target, &mut flags);
    pen_clear(&Args::default(), &mut target, &mut flags);
    // 图章与笔迹同层：Clear 是一条普通画笔命令，宿主清整层后图章随之消失。
    assert_eq!(flags.pen_commands.len(), 2);
    assert_eq!(flags.pen_commands[0].kind, PenCommandKind::Stamp);
    assert_eq!(flags.pen_commands[1].kind, PenCommandKind::Clear);
}

#[test]
fn call_dispatches_all_new_pen_opcodes() {
    let mut target = costumed_target();
    let mut flags = pen_flags();
    let call = crate::engine::primitives::call;

    call(
        "pen_setPenShadeToNumber",
        &one_arg("SHADE", 0.0),
        &mut target,
        &mut flags,
    );
    assert!((target.pen.as_ref().expect("画笔状态").shade - 0.0).abs() < 1e-9);
    call(
        "pen_changePenShadeBy",
        &one_arg("SHADE", 10.0),
        &mut target,
        &mut flags,
    );
    assert!((target.pen.as_ref().expect("画笔状态").shade - 10.0).abs() < 1e-9);
    call(
        "pen_setPenHueToNumber",
        &one_arg("HUE", 50.0),
        &mut target,
        &mut flags,
    );
    assert!((target.pen.as_ref().expect("画笔状态").color - 25.0).abs() < 0.1);
    call(
        "pen_changePenHueBy",
        &one_arg("HUE", 10.0),
        &mut target,
        &mut flags,
    );
    assert!((target.pen.as_ref().expect("画笔状态").color - 30.0).abs() < 0.1);
    call("pen_stamp", &Args::default(), &mut target, &mut flags);
    assert_eq!(flags.pen_commands.len(), 1);
    assert_eq!(flags.pen_commands[0].kind, PenCommandKind::Stamp);
}
