//! 积木布局：把工程里的积木 JSON 排成可绘制的显示列表。
//!
//! 这一版只做**只读工作区**需要的几何：脚本按 `(x, y)` 摆放、普通堆叠、
//! C 形块的嵌套与底栏、槽位里的字面量/菜单/报告器文本。拖拽、吸附、
//! 影子块拆装与完整 146 种积木的文案在后续迭代补。
//!
//! 输出与渲染器一样是平台无关的显示列表：Vue 只按元素绘制，不参与排版。

use std::collections::HashMap;

use serde_json::Value;

/// 普通积木行高。
const ROW_HEIGHT: f64 = 40.0;
/// C 形块底栏高度。
const C_FOOTER: f64 = 16.0;
/// C 形块左竖梁宽（循环体的缩进距离）。
const BEAM_WIDTH: f64 = 16.0;
/// 左右内边距。
const PADDING: f64 = 12.0;
/// 槽位水平间距。
const SLOT_GAP: f64 = 6.0;
/// 槽位高度。
const SLOT_HEIGHT: f64 = 24.0;
/// 字号。
const FONT_SIZE: f64 = 14.0;
/// 空 C 形块的最小循环体高度。
const EMPTY_BODY: f64 = 24.0;

mod layout;
mod parse;
mod spec;

#[cfg(test)]
mod tests;

/// 布局错误。
#[derive(Debug, thiserror::Error)]
pub enum BlockError {
    /// JSON 结构错误。
    #[error("积木 JSON 解析失败：{0}")]
    Json(#[from] serde_json::Error),
}

/// 显示元素类别。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ElementKind {
    /// 积木本体（圆角矩形）。
    Block,
    /// 文本。
    Text,
    /// 输入槽位（胶囊）。
    Slot,
    /// 可接下一段脚本的连接点（块的底部）。
    NextConnector,
    /// C 形块嘴部的连接点（空循环体时）。
    SubstackConnector,
    /// 开放 C 形块的竖梁收尾（左竖梁延伸到循环体底部，圆角收尾）。
    COpenFoot,
}

/// 一条显示元素。
#[derive(Clone, Debug, PartialEq)]
pub struct Element {
    /// 类别。
    pub kind: ElementKind,
    /// 左上角 X。
    pub x: f64,
    /// 左上角 Y。
    pub y: f64,
    /// 宽。
    pub w: f64,
    /// 高。
    pub h: f64,
    /// 填充色（`0xRRGGBBAA`）；文本元素为 0。
    pub fill: u32,
    /// 文本颜色（`0xRRGGBBAA`）。
    pub text_color: u32,
    /// 字号。
    pub font_size: f64,
    /// 文本。
    pub text: String,
    /// 所属脚本的顶层块 ID（拖拽整段脚本用；文本/槽位可能为空）。
    pub script_id: String,
    /// 元素归属的积木 ID（选择/删除用；连接点为所属积木）。
    pub block_id: String,
    /// 槽位对应的输入名（仅槽位元素）。
    pub input: String,
    /// 槽位类型：literal / menu / reporter（仅槽位元素）。
    pub input_kind: String,
    /// 字面量类型（4 数字 / 10 文本，仅字面量槽位）。
    pub input_type: u32,
    /// 槽位里子积木的 ID（报告器/菜单；字面量为空）。
    pub input_block_id: String,
}

pub use layout::layout;
pub(crate) use parse::*;
pub(crate) use spec::*;
