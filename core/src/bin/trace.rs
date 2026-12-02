//! `tesslo-trace`：差分测试驱动。
//!
//! 读一个 `project.json`，按固定节拍跑 N 拍，把每拍的可观测状态打成
//! JSON 写 stdout。Node 侧拿同一份项目跑官方 `scratch-vm`，逐拍比对。
//!
//! 输出契约（.agent/rust-rules.md 5.7）：stdout 恰好一个 JSON 文档；诊断走 stderr。

use std::collections::BTreeMap;
use std::process::ExitCode;

use serde_json::{Value as Json, json};
use tesslo_core::engine::model::project::Project;
use tesslo_core::engine::scheduler::{OnePassClock, Runtime};

/// 默认节拍：60Hz。
const DEFAULT_STEP_MS: f64 = 1000.0 / 60.0;

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("tesslo-trace: {message}");
            ExitCode::from(64)
        }
    }
}

/// 解析参数、跑拍、输出。
fn run() -> Result<(), String> {
    let mut project_path: Option<String> = None;
    let mut ticks: usize = 1;
    let mut step_ms: f64 = DEFAULT_STEP_MS;
    // 点击计划：tick → 目标 ID（在推进该拍之前注入）。
    let mut clicks: BTreeMap<usize, String> = BTreeMap::new();
    // 按键计划：tick → 键名。
    let mut keys: BTreeMap<usize, String> = BTreeMap::new();

    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--project" => {
                project_path = Some(args.next().ok_or("--project 缺少路径")?);
            }
            "--ticks" => {
                let raw = args.next().ok_or("--ticks 缺少数值")?;
                ticks = raw.parse::<usize>().map_err(|_| "非法 --ticks")?;
            }
            "--step-ms" => {
                let raw = args.next().ok_or("--step-ms 缺少数值")?;
                step_ms = raw.parse::<f64>().map_err(|_| "非法 --step-ms")?;
            }
            "--key" => {
                let raw = args.next().ok_or("--key 缺少 tick:键名")?;
                let (tick, key) = raw.split_once(':').ok_or("--key 需要 tick:键名 形式")?;
                let tick = tick.parse::<usize>().map_err(|_| "非法 --key tick")?;
                keys.insert(tick, key.to_string());
            }
            "--click" => {
                let raw = args.next().ok_or("--click 缺少 tick:目标")?;
                let (tick, target) = raw.split_once(':').ok_or("--click 需要 tick:目标 形式")?;
                let tick = tick.parse::<usize>().map_err(|_| "非法 --click tick")?;
                clicks.insert(tick, target.to_string());
            }
            other => return Err(format!("未知参数 {other}")),
        }
    }

    let path = project_path.ok_or("缺少 --project")?;
    let text = std::fs::read_to_string(&path).map_err(|error| format!("读不到 {path}: {error}"))?;
    let project = Project::from_json_str(&text).map_err(|error| error.to_string())?;

    // 无渲染器：与差分基准（node 里没有 WebGL）保持同一语义。
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.step_time_ms = step_ms;
    runtime.green_flag();

    let mut frames: Vec<Json> = Vec::with_capacity(ticks);
    for tick in 0..ticks {
        runtime.set_now(tick as f64 * step_ms);
        if let Some(target) = clicks.get(&tick) {
            runtime.click(target);
        }
        if let Some(key) = keys.get(&tick) {
            runtime.key_press(key);
        }
        runtime.tick();
        frames.push(frame(&runtime, tick));
    }

    let output = json!({
        "stepMs": step_ms,
        "ticks": frames,
    });
    println!("{output}");
    Ok(())
}

/// 取一拍的可观测状态。
fn frame(runtime: &Runtime, tick: usize) -> Json {
    let targets: Vec<Json> = runtime
        .targets
        .iter()
        .map(|target| {
            // 舞台的变量 / 列表是全局的：对外仍按"舞台拥有"呈现，便于与官方比对。
            let mut variables: BTreeMap<String, String> = BTreeMap::new();
            let mut lists: BTreeMap<String, Vec<String>> = BTreeMap::new();
            if target.is_stage {
                let globals = target.globals.borrow();
                for (id, variable) in &globals.variables {
                    variables.insert(id.clone(), variable.value.to_string_value());
                }
                for (id, list) in &globals.lists {
                    lists.insert(
                        id.clone(),
                        list.value
                            .iter()
                            .map(|item| item.to_string_value())
                            .collect(),
                    );
                }
            } else {
                for (id, variable) in &target.variables {
                    variables.insert(id.clone(), variable.value.to_string_value());
                }
                for (id, list) in &target.lists {
                    lists.insert(
                        id.clone(),
                        list.value
                            .iter()
                            .map(|item| item.to_string_value())
                            .collect(),
                    );
                }
            }
            json!({
                "id": target.id,
                "isClone": target.is_clone,
                "name": target.name,
                "x": target.x,
                "y": target.y,
                "direction": target.direction,
                "size": target.size,
                "visible": target.visible,
                "say": target.say,
                "effects": target.effects,
                "layer": runtime.layer_of(&target.id).unwrap_or(0),
                "rotationStyle": target.rotation_style,
                "pen": target.pen.as_ref().map(|pen| serde_json::json!({
                    "down": pen.down,
                    "size": pen.size,
                    "color": pen.color,
                    "saturation": pen.saturation,
                    "brightness": pen.brightness,
                    "transparency": pen.transparency,
                })),
                "costume": target.current_costume,
                "costumeMd5": target
                    .current_costume()
                    .map(|costume| costume.md5ext.clone())
                    .unwrap_or_default(),
                "variables": variables,
                "lists": lists,
            })
        })
        .collect();
    json!({
        "tick": tick,
        "threads": runtime.threads.len(),
        "targets": targets,
    })
}
