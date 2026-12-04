//! `tesslo-bench`：单线程原语吞吐微基准。
//!
//! 为什么单独一个 bin：R0 要定"单步成本上限"，但计时不能进单元测试
//! （会随机器抖动）。这里生成一条 N 块的直线脚本，跑一拍，报告
//! 步数与耗时；numbers 记在 `docs/architecture-engine.md` 的 R0 里。
//!
//! stdout 恰好一个 JSON（.agent/rust-rules.md 5.7）。

use std::process::ExitCode;
use std::time::Instant;

use serde_json::{Value as Json, json};
use tesslo_core::engine::model::project::Project;
use tesslo_core::engine::scheduler::{OnePassClock, Runtime};

/// 默认块数：十万块足够摊掉冷启动。
const DEFAULT_BLOCKS: usize = 100_000;

/// 预热块数：先跑一次小项目，避免把首次分配算进结果。
const WARMUP_BLOCKS: usize = 1_000;

fn main() -> ExitCode {
    let blocks: usize = std::env::args()
        .nth(1)
        .and_then(|raw| raw.parse::<usize>().ok())
        .unwrap_or(DEFAULT_BLOCKS);
    match run(blocks) {
        Ok(report) => {
            println!("{report}");
            ExitCode::SUCCESS
        }
        Err(message) => {
            eprintln!("tesslo-bench: {message}");
            ExitCode::from(64)
        }
    }
}

/// 预热 + 测量。
fn run(blocks: usize) -> Result<Json, String> {
    let _ = measure(WARMUP_BLOCKS)?;
    let (steps, elapsed_ms) = measure(blocks)?;
    let per_second = if elapsed_ms > 0.0 {
        steps as f64 / (elapsed_ms / 1000.0)
    } else {
        f64::INFINITY
    };
    Ok(json!({
        "blocks": blocks,
        "steps": steps,
        "elapsedMs": elapsed_ms,
        "stepsPerSecond": per_second,
        "microsecondsPerStep": if steps > 0 { elapsed_ms * 1000.0 / steps as f64 } else { 0.0 },
    }))
}

/// 跑一条 N 块的直线脚本，返回 (步数, 毫秒)。
fn measure(blocks: usize) -> Result<(u64, f64), String> {
    let text = project_json(blocks);
    let project = Project::from_json_str(&text).map_err(|error| error.to_string())?;
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    let start = Instant::now();
    runtime.tick();
    let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
    Ok((runtime.steps_executed(), elapsed_ms))
}

/// 生成一条 `当绿旗被点击 → N × (X 增加 1)` 的项目。
fn project_json(blocks: usize) -> String {
    let mut chain = serde_json::Map::new();
    chain.insert(
        "hat".to_string(),
        json!({
            "opcode": "event_whenflagclicked",
            "next": if blocks > 0 { Some("b0".to_string()) } else { None },
            "parent": null,
            "inputs": {},
            "fields": {},
            "topLevel": true
        }),
    );
    for index in 0..blocks {
        let id = format!("b{index}");
        let next = if index + 1 < blocks {
            Some(format!("b{}", index + 1))
        } else {
            None
        };
        chain.insert(
            id,
            json!({
                "opcode": "motion_changexby",
                "next": next,
                "parent": if index == 0 { "hat".to_string() } else { format!("b{}", index - 1) },
                "inputs": {"DX": [1, [4, "1"]]},
                "fields": {},
                "shadow": false,
                "topLevel": false
            }),
        );
    }
    json!({
        "targets": [
            {
                "isStage": true, "name": "Stage", "id": "stage", "blocks": {},
                "currentCostume": 0, "volume": 100, "layerOrder": 0
            },
            {
                "isStage": false, "name": "Sprite1", "id": "sprite1",
                "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
                "currentCostume": 0, "volume": 100, "layerOrder": 1,
                "blocks": chain
            }
        ]
    })
    .to_string()
}
