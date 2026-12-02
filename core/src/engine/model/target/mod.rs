//! 目标（舞台 / 角色）的运行时状态。
//!
//! 坐标、方向、尺寸等字段的取值与钳制规则对齐 scratch-vm 的
//! `RenderedTarget`（无渲染器时的分支）：`setXY` 不额外钳制，方向按
//! `wrapClamp(n, -179, 180)` 归一。

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use crate::engine::model::blocks::BlockContainer;
use crate::engine::value::Value;

mod part1;
mod part2;
pub use part1::*;

pub use part2::*;
