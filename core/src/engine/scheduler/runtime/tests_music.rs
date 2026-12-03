//! runtime 测试（音乐扩展）：等待时序、夹取边界、克隆继承与扩展门控。
//!
//! 时序断言沿用 `tests_a` 的做法：`set_now` + `tick` 用毫秒墙钟驱动，
//! 等待按"首访记起点、续访到点才推进"核对。

use super::*;

/// 角色 volume 固定 60，命令增益断言为 0.6。
const SPRITE_VOLUME: f64 = 60.0;

/// 构造启用音乐扩展的工程：舞台 tempo 可配，角色积木与扩展开关可配。
fn music_project(blocks: &str, tempo: f64, with_extension: bool) -> String {
    let extensions = if with_extension { r#"["music"]"# } else { "[]" };
    format!(
        r#"{{
      "targets": [
        {{"isStage": true, "name": "Stage", "id": "stage", "tempo": {tempo},
          "variables": {{}}, "lists": {{}}, "blocks": {{}},
          "currentCostume": 0, "volume": 100, "layerOrder": 0}},
        {{"isStage": false, "name": "Sprite1", "id": "sprite1",
          "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
          "volume": {SPRITE_VOLUME}, "currentCostume": 0, "layerOrder": 1,
          "blocks": {blocks}}}
      ],
      "extensions": {extensions}
    }}"#
    )
}

/// 从 JSON 文本构造运行时。
fn runtime_of(json: &str) -> Runtime {
    let project = Project::from_json_str(json).expect("项目应当可解析");
    Runtime::new(project, false, Box::new(OnePassClock::default()))
}

/// 击打 (1) 小军鼓 0.25 拍后移动 10 步。
fn drum_script(drum_value: &str, beats: &str, midi: bool) -> String {
    let opcode = if midi {
        "music_midiPlayDrumForBeats"
    } else {
        "music_playDrumForBeats"
    };
    let blocks = format!(
        r#"{{
      "hat": {{"opcode": "event_whenflagclicked", "next": "drum",
              "inputs": {{}}, "fields": {{}}, "topLevel": true}},
      "drum": {{"opcode": "{opcode}", "next": "move",
              "inputs": {{"DRUM": [1, "menu"], "BEATS": [1, [4, "{beats}"]]}},
              "fields": {{}}, "shadow": false}},
      "menu": {{"opcode": "music_menu_DRUM", "next": null,
              "inputs": {{}}, "fields": {{"DRUM": ["{drum_value}"]}}, "shadow": true}},
      "move": {{"opcode": "motion_movesteps", "next": null, "parent": "drum",
              "inputs": {{"STEPS": [1, [4, "10"]]}}, "fields": {{}}}}
    }}"#,
    );
    music_project(&blocks, 60.0, true)
}

#[test]
fn drum_waits_one_beat_and_emits_once() {
    let mut runtime = runtime_of(&drum_script("1", "0.25", false));
    runtime.green_flag();
    // 首拍：只发 1 条鼓命令，线程不推进。
    runtime.set_now(0.0);
    runtime.tick();
    let commands = &runtime.flags.music_commands;
    assert_eq!(commands.len(), 1, "首拍应只发一条鼓命令");
    let command = &commands[0];
    assert_eq!(command.target_id, "sprite1");
    assert_eq!(command.sample, "drums/1-snare");
    assert!((command.playback_rate - 1.0).abs() < 1e-12, "鼓无变调");
    assert!((command.volume - SPRITE_VOLUME / 100.0).abs() < 1e-12);
    assert!((command.duration_ms - 250.0).abs() < 1e-9);
    assert!((command.release_ms - 0.0).abs() < 1e-12, "鼓无释放包络");
    assert_eq!(runtime.target("sprite1").expect("角色").x, 0.0);
    assert_eq!(runtime.threads.len(), 1);

    // 249ms：未到点，不推进也不重发命令。
    runtime.set_now(249.0);
    runtime.tick();
    assert!(runtime.flags.music_commands.is_empty(), "续访不得重发命令");
    assert_eq!(runtime.target("sprite1").expect("角色").x, 0.0);
    assert_eq!(runtime.threads.len(), 1);

    // 250ms：到点执行下一块，命令仍然只有首拍那一条。
    runtime.set_now(250.0);
    runtime.tick();
    assert_eq!(runtime.target("sprite1").expect("角色").x, 10.0);
    assert!(runtime.threads.is_empty(), "脚本应当结束");
}

#[test]
fn drum_menu_value_wraps_at_19() {
    // 19 号鼓环绕回首项（0 基下标 0 → 小军鼓）。
    let mut runtime = runtime_of(&drum_script("19", "0.25", false));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    assert_eq!(
        runtime.flags.music_commands[0].sample, "drums/1-snare",
        "19 号鼓应环绕到 1 号（小军鼓）"
    );
}

#[test]
fn midi_drum_invalid_falls_back_to_side_stick() {
    // MIDI 34 号越界：回退 0 基下标 2（敲鼓边）。
    let mut runtime = runtime_of(&drum_script("34", "0.25", true));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    assert_eq!(runtime.flags.music_commands[0].sample, "drums/3-side-stick");
}

#[test]
fn zero_beat_drum_plays_and_takes_an_extra_tick() {
    let mut runtime = runtime_of(&drum_script("1", "0", false));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    // 0 拍仍发声：命令已发，但块让出，下一拍才完成。
    assert_eq!(runtime.flags.music_commands.len(), 1);
    assert_eq!(runtime.target("sprite1").expect("角色").x, 0.0);
    runtime.set_now(1000.0 / 60.0);
    runtime.tick();
    assert!(runtime.flags.music_commands.is_empty(), "续访不重发");
    assert_eq!(runtime.target("sprite1").expect("角色").x, 10.0);
}

#[test]
fn rest_emits_no_command() {
    let blocks = r#"{
      "hat": {"opcode": "event_whenflagclicked", "next": "rest",
              "inputs": {}, "fields": {}, "topLevel": true},
      "rest": {"opcode": "music_restForBeats", "next": "move",
              "inputs": {"BEATS": [1, [4, "0.25"]]}, "fields": {}},
      "move": {"opcode": "motion_movesteps", "next": null, "parent": "rest",
              "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
    }"#;
    let mut runtime = runtime_of(&music_project(blocks, 60.0, true));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    assert!(
        runtime.flags.music_commands.is_empty(),
        "休止不产生音频命令"
    );
    // 0.25 拍在 tempo 60 下是 250ms。
    runtime.set_now(249.0);
    runtime.tick();
    assert_eq!(runtime.target("sprite1").expect("角色").x, 0.0);
    runtime.set_now(250.0);
    runtime.tick();
    assert_eq!(runtime.target("sprite1").expect("角色").x, 10.0);
}

#[test]
fn note_with_zero_beats_completes_this_tick() {
    let blocks = r#"{
      "hat": {"opcode": "event_whenflagclicked", "next": "note",
              "inputs": {}, "fields": {}, "topLevel": true},
      "note": {"opcode": "music_playNoteForBeats", "next": "move",
              "inputs": {"NOTE": [1, "shadow"], "BEATS": [1, [4, "0"]]},
              "fields": {}, "shadow": false},
      "shadow": {"opcode": "note", "next": null, "inputs": {},
              "fields": {"NOTE": [60]}, "shadow": true},
      "move": {"opcode": "motion_movesteps", "next": null, "parent": "note",
              "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
    }"#;
    let mut runtime = runtime_of(&music_project(blocks, 60.0, true));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    // 无声、不让出、当拍完成。
    assert!(runtime.flags.music_commands.is_empty());
    assert_eq!(runtime.target("sprite1").expect("角色").x, 10.0);
    assert!(runtime.threads.is_empty());
}

#[test]
fn note_command_carries_sample_rate_and_release() {
    let blocks = r#"{
      "hat": {"opcode": "event_whenflagclicked", "next": "setinst",
              "inputs": {}, "fields": {}, "topLevel": true},
      "setinst": {"opcode": "music_setInstrument", "next": "note",
              "inputs": {"INSTRUMENT": [1, "imenu"]}, "fields": {}},
      "imenu": {"opcode": "music_menu_INSTRUMENT", "next": null,
              "inputs": {}, "fields": {"INSTRUMENT": ["1"]}, "shadow": true},
      "note": {"opcode": "music_playNoteForBeats", "next": null,
              "inputs": {"NOTE": [1, "nshadow"], "BEATS": [1, [4, "0.25"]]},
              "fields": {}, "shadow": false},
      "nshadow": {"opcode": "note", "next": null, "inputs": {},
              "fields": {"NOTE": [80]}, "shadow": true}
    }"#;
    let mut runtime = runtime_of(&music_project(blocks, 60.0, true));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    let commands = &runtime.flags.music_commands;
    assert_eq!(commands.len(), 1, "setInstrument + playNote 只发一条");
    let command = &commands[0];
    // 80 号落在 72 与 84 之间：用 72 号采样，变调 2^(8/12)。
    assert_eq!(command.sample, "instruments/1-piano/72");
    let expected_rate = 2.0_f64.powf((80.0 - 72.0) / 12.0);
    assert!((command.playback_rate - expected_rate).abs() < 1e-12);
    assert!((command.volume - SPRITE_VOLUME / 100.0).abs() < 1e-12);
    assert!((command.duration_ms - 250.0).abs() < 1e-9);
    // 钢琴 releaseTime 0.5 秒。
    assert!((command.release_ms - 500.0).abs() < 1e-9);
    assert!(runtime.threads.len() == 1, "音符按拍等待");
}

#[test]
fn note_below_lowest_sample_uses_first_sample() {
    let blocks = r#"{
      "hat": {"opcode": "event_whenflagclicked", "next": "note",
              "inputs": {}, "fields": {}, "topLevel": true},
      "note": {"opcode": "music_playNoteForBeats", "next": null,
              "inputs": {"NOTE": [1, "nshadow"], "BEATS": [1, [4, "0.25"]]},
              "fields": {}, "shadow": false},
      "nshadow": {"opcode": "note", "next": null, "inputs": {},
              "fields": {"NOTE": [10]}, "shadow": true}
    }"#;
    let mut runtime = runtime_of(&music_project(blocks, 60.0, true));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    let command = &runtime.flags.music_commands[0];
    // 10 号低于钢琴最低采样 24：取 24 号采样，变调 2^((10-24)/12)。
    assert_eq!(command.sample, "instruments/1-piano/24");
    let expected = 2.0_f64.powf((10.0 - 24.0) / 12.0);
    assert!((command.playback_rate - expected).abs() < 1e-12);
}

#[test]
fn set_tempo_changes_next_beat_length() {
    let blocks = r#"{
      "hat": {"opcode": "event_whenflagclicked", "next": "settempo",
              "inputs": {}, "fields": {}, "topLevel": true},
      "settempo": {"opcode": "music_setTempo", "next": "drum",
              "inputs": {"TEMPO": [1, [4, "120"]]}, "fields": {}},
      "drum": {"opcode": "music_playDrumForBeats", "next": null,
              "inputs": {"DRUM": [1, "menu"], "BEATS": [1, [4, "0.25"]]},
              "fields": {}},
      "menu": {"opcode": "music_menu_DRUM", "next": null,
              "inputs": {}, "fields": {"DRUM": ["1"]}, "shadow": true}
    }"#;
    let mut runtime = runtime_of(&music_project(blocks, 60.0, true));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    // setTempo(120) 后 0.25 拍 = 60000 / 120 × 0.25 = 125ms。
    assert!((runtime.flags.tempo - 120.0).abs() < 1e-9);
    assert!((runtime.flags.music_commands[0].duration_ms - 125.0).abs() < 1e-9);
    runtime.set_now(124.9);
    runtime.tick();
    assert_eq!(runtime.threads.len(), 1);
    runtime.set_now(125.0);
    runtime.tick();
    assert!(runtime.threads.is_empty(), "125ms 后应完成");
}

#[test]
fn tempo_change_mid_wait_does_not_shorten_running_wait() {
    let mut runtime = runtime_of(&drum_script("1", "0.25", false));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    // 等待中途把 tempo 拉快：进行中的等待仍按首访时算出的 250ms。
    runtime.flags.tempo = 120.0;
    runtime.set_now(125.0);
    runtime.tick();
    assert_eq!(
        runtime.target("sprite1").expect("角色").x,
        0.0,
        "进行中的等待不应被 setTempo 缩短"
    );
    runtime.set_now(250.0);
    runtime.tick();
    assert_eq!(runtime.target("sprite1").expect("角色").x, 10.0);
}

#[test]
fn change_tempo_clamps_to_range() {
    let blocks = r#"{
      "hat": {"opcode": "event_whenflagclicked", "next": "change",
              "inputs": {}, "fields": {}, "topLevel": true},
      "change": {"opcode": "music_changeTempo", "next": null,
              "inputs": {"TEMPO": [1, [4, "-600"]]}, "fields": {}}
    }"#;
    let mut runtime = runtime_of(&music_project(blocks, 60.0, true));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    // 60 + (-600) 夹到下限 20。
    assert!((runtime.flags.tempo - 20.0).abs() < 1e-9);
}

#[test]
fn zero_instrument_wraps_to_synth_pad() {
    let blocks = r#"{
      "hat": {"opcode": "event_whenflagclicked", "next": "setinst",
              "inputs": {}, "fields": {}, "topLevel": true},
      "setinst": {"opcode": "music_setInstrument", "next": "note",
              "inputs": {"INSTRUMENT": [1, "imenu"]}, "fields": {}},
      "imenu": {"opcode": "music_menu_INSTRUMENT", "next": null,
              "inputs": {}, "fields": {"INSTRUMENT": ["0"]}, "shadow": true},
      "note": {"opcode": "music_playNoteForBeats", "next": null,
              "inputs": {"NOTE": [1, "nshadow"], "BEATS": [1, [4, "0.25"]]},
              "fields": {}, "shadow": false},
      "nshadow": {"opcode": "note", "next": null, "inputs": {},
              "fields": {"NOTE": [60]}, "shadow": true}
    }"#;
    let mut runtime = runtime_of(&music_project(blocks, 60.0, true));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    // 0 号乐器环绕到末项（21 号合成柔音），60 号音用其 60 采样。
    assert_eq!(
        runtime.target("sprite1").expect("角色").music_instrument,
        20
    );
    assert_eq!(
        runtime.flags.music_commands[0].sample,
        "instruments/21-synth-pad/60"
    );
    // 合成柔音 releaseTime 0.25 秒。
    assert!((runtime.flags.music_commands[0].release_ms - 250.0).abs() < 1e-9);
}

#[test]
fn beats_input_is_clamped_to_range() {
    // 150 拍夹到 100：tempo 60 下等待 100000ms。
    let mut runtime = runtime_of(&drum_script("1", "150", false));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    assert!((runtime.flags.music_commands[0].duration_ms - 100_000.0).abs() < 1e-6);
}

#[test]
fn set_tempo_clamps_to_range() {
    let blocks = r#"{
      "hat": {"opcode": "event_whenflagclicked", "next": "settempo",
              "inputs": {}, "fields": {}, "topLevel": true},
      "settempo": {"opcode": "music_setTempo", "next": null,
              "inputs": {"TEMPO": [1, [4, "1000"]]}, "fields": {}}
    }"#;
    let mut runtime = runtime_of(&music_project(blocks, 60.0, true));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    assert!((runtime.flags.tempo - 500.0).abs() < 1e-9);
}

#[test]
fn clone_inherits_current_instrument() {
    let mut runtime = runtime_of(&drum_script("1", "0.25", false));
    // 先把当前乐器切到 5 号（电吉他，0 基 4），再克隆。
    {
        let Runtime { targets, flags, .. } = &mut runtime;
        let target = targets
            .iter_mut()
            .find(|target| target.id == "sprite1")
            .expect("角色");
        flags.music_enabled = true;
        crate::engine::primitives::call(
            "music_setInstrument",
            &Args::new(vec![("INSTRUMENT".to_string(), Value::Num(5.0))]),
            target,
            flags,
        );
    }
    let clone_id = runtime.create_clone("sprite1", "_myself_").expect("克隆");
    let clone = runtime.target(&clone_id).expect("克隆体");
    assert_eq!(clone.music_instrument, 4, "克隆体应继承当前乐器");
    // tempo 同样随克隆复制。
    assert!((clone.tempo - 60.0).abs() < 1e-9);
}

#[test]
fn project_tempo_is_loaded_into_flags() {
    // 工程 tempo 90 加载后，Flags 与报告器都读 90。
    let json = music_project(
        r#"{
      "hat": {"opcode": "event_whenflagclicked", "next": null,
              "inputs": {}, "fields": {}, "topLevel": true}
    }"#,
        90.0,
        true,
    );
    let mut runtime = runtime_of(&json);
    assert!((runtime.flags.tempo - 90.0).abs() < 1e-9);
    // 报告器读同一份运行期 tempo。
    let Runtime { targets, flags, .. } = &mut runtime;
    let target = targets
        .iter_mut()
        .find(|target| target.id == "sprite1")
        .expect("角色");
    let value = crate::engine::primitives::call("music_getTempo", &Args::default(), target, flags);
    assert_eq!(value, Value::Num(90.0));
}

#[test]
fn music_blocks_are_noop_without_extension() {
    // 扩展未启用：语句 no-op、报告器 0、无等待、无命令。
    let blocks = r#"{
      "hat": {"opcode": "event_whenflagclicked", "next": "settempo",
              "inputs": {}, "fields": {}, "topLevel": true},
      "settempo": {"opcode": "music_setTempo", "next": "drum",
              "inputs": {"TEMPO": [1, [4, "300"]]}, "fields": {}},
      "drum": {"opcode": "music_playDrumForBeats", "next": "rest",
              "inputs": {"DRUM": [1, "menu"], "BEATS": [1, [4, "0.25"]]},
              "fields": {}},
      "menu": {"opcode": "music_menu_DRUM", "next": null,
              "inputs": {}, "fields": {"DRUM": ["1"]}, "shadow": true},
      "rest": {"opcode": "music_restForBeats", "next": "note",
              "inputs": {"BEATS": [1, [4, "0.25"]]}, "fields": {}},
      "note": {"opcode": "music_playNoteForBeats", "next": "move",
              "inputs": {"NOTE": [1, "nshadow"], "BEATS": [1, [4, "0.25"]]},
              "fields": {}},
      "nshadow": {"opcode": "note", "next": null, "inputs": {},
              "fields": {"NOTE": [60]}, "shadow": true},
      "move": {"opcode": "motion_movesteps", "next": null, "parent": "note",
              "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
    }"#;
    let mut runtime = runtime_of(&music_project(blocks, 60.0, false));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    // 全部 no-op：一拍跑完，无命令，tempo 未被改写。
    assert!(runtime.flags.music_commands.is_empty());
    assert!((runtime.flags.tempo - 60.0).abs() < 1e-9);
    assert_eq!(runtime.target("sprite1").expect("角色").x, 10.0);
    assert!(runtime.threads.is_empty());
    // 报告器按未知积木语义返回 0。
    let Runtime { targets, flags, .. } = &mut runtime;
    let target = targets
        .iter_mut()
        .find(|target| target.id == "sprite1")
        .expect("角色");
    let value = crate::engine::primitives::call("music_getTempo", &Args::default(), target, flags);
    assert_eq!(value, Value::Num(0.0));
}

#[test]
fn menu_primitives_return_field_value() {
    let mut runtime = runtime_of(&drum_script("1", "0.25", false));
    let Runtime { targets, flags, .. } = &mut runtime;
    let target = targets
        .iter_mut()
        .find(|target| target.id == "sprite1")
        .expect("角色");
    flags.music_enabled = true;
    let drum = crate::engine::primitives::call(
        "music_menu_DRUM",
        &Args::new(vec![("DRUM".to_string(), Value::str("7"))]),
        target,
        flags,
    );
    assert_eq!(drum, Value::str("7"));
    let instrument = crate::engine::primitives::call(
        "music_menu_INSTRUMENT",
        &Args::new(vec![("INSTRUMENT".to_string(), Value::str("21"))]),
        target,
        flags,
    );
    assert_eq!(instrument, Value::str("21"));
}

#[test]
fn frame_v11_tail_carries_music_and_tempo() {
    use crate::engine::frame::{FRAME_VERSION, encode_frame};

    let mut runtime = runtime_of(&drum_script("1", "0.25", false));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    let bytes = encode_frame(&mut runtime);
    // 版本号。
    assert_eq!(
        u32::from_le_bytes(bytes[4..8].try_into().unwrap()),
        FRAME_VERSION
    );
    // v12：音乐段与 tempo 的布局不变，列表段追加在 tempo 之后。
    assert_eq!(FRAME_VERSION, 12);
    // 帧尾 8 字节是 v12 列表段（全量标记 + 数量，工程无列表为 0）；
    // tempo（f64）紧跟在它之前。
    let lists_full =
        u32::from_le_bytes(bytes[bytes.len() - 8..bytes.len() - 4].try_into().unwrap());
    let list_count = u32::from_le_bytes(bytes[bytes.len() - 4..].try_into().unwrap());
    assert_eq!(lists_full, 1, "绿旗后首帧是全量快照");
    assert_eq!(list_count, 0);
    let tempo = f64::from_le_bytes(bytes[bytes.len() - 16..bytes.len() - 8].try_into().unwrap());
    assert!((tempo - 60.0).abs() < 1e-9);
    // 音乐段里带上采样键（u16 长度 + UTF-8）；完整按字节解码由
    // TS 侧 `frame.test.ts` / `runtime-wasm.test.ts` 覆盖。
    let needle = b"drums/1-snare";
    assert!(
        bytes.windows(needle.len()).any(|window| window == needle),
        "帧里应包含鼓采样键"
    );
}
