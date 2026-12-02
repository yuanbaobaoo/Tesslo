//! 积木 → IR → 执行体。
//!
//! 每个目标编译成一个**代码空间**（`Program`）：帽子脚本是入口，自定义
//! 积木定义是过程体，二者共享同一段指令，调用用 `CallProcedure` / `Return`
//! 走线程内的调用栈。
//!
//! 让出点对齐官方 sequencer：
//! - 非 warp 的循环，每轮末尾让出一拍；warp 内只有超过 500ms 才让出；
//! - `等待` 由调度器计时，不阻塞；
//! - 其余积木连续执行，直到遇到让出点。

pub(crate) use std::collections::HashMap;

pub(crate) use crate::engine::model::blocks::{Block, BlockContainer, Input};
pub(crate) use crate::engine::model::target::Target;
pub(crate) use crate::engine::value::Value;

mod part1;
mod part2;
mod part3;
pub use part1::*;

// part2 只有内部条目，不需要再导出
pub use part3::*;
