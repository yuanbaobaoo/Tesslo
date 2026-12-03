//! 积木布局：把工程里的积木 JSON 排成可绘制的显示列表。
//!
//! 这一版只做**只读工作区**需要的几何：脚本按 `(x, y)` 摆放、普通堆叠、
//! C 形块的嵌套与底栏、槽位里的字面量/菜单/报告器文本。拖拽、吸附、
//! 影子块拆装与完整 146 种积木的文案在后续迭代补。
//!
//! 输出与渲染器一样是平台无关的显示列表：Vue 只按元素绘制，不参与排版。

use std::collections::HashMap;

use serde_json::Value;

/// 显示列表一律用 master 的**内在单位**（真机 CSS 尺寸 ÷ 默认缩放 0.675），
/// 前端以 `ZOOM_BASE = 0.675` 整体缩放绘制。数值来源：真机复测 ÷0.675 与
/// 上游 zelos（blockly 12.5.1）常量，见审计与口径更正记录。
/// 字段/槽位高度：zelos `FIELD_BORDER_RECT_HEIGHT` ≈ 文字高 + 13。
const SLOT_HEIGHT: f64 = 32.0;
/// 行内上下留白合计：普通块 = 槽高 + 上下留白 = 50。
const ROW_VERTICAL_PADDING: f64 = 18.0;
/// 普通积木行高（不含底部凸舌）：真机普通块 ≈33.6 CSS ÷ 0.675 ≈ 50。
const ROW_HEIGHT: f64 = SLOT_HEIGHT + ROW_VERTICAL_PADDING;
/// 帽子块的帽区高度：zelos `START_HAT_HEIGHT`（帽曲线视觉抬高 22×0.75=16.5，
/// 帽路径宽 96）；帽子块占位总高 = `ROW_HEIGHT + HAT_HEIGHT`。
const HAT_HEIGHT: f64 = 22.0;
/// 圆头报告器 / 布尔块高度：真机 ≈25.2 CSS ÷ 0.675 ≈ 38。
const REPORTER_HEIGHT: f64 = 38.0;
/// C 形块底栏高度：zelos `BOTTOM_ROW_AFTER_STATEMENT_MIN_HEIGHT 24` −
/// `STATEMENT_BOTTOM_SPACER 8`。
const C_FOOTER: f64 = 16.0;
/// C 形块左竖梁宽（循环体的缩进距离）：zelos `STATEMENT_INPUT_PADDING_LEFT`。
const BEAM_WIDTH: f64 = 16.0;
/// 左右内边距：真机调色板块左缩进 8.1 CSS ÷ 0.675 ≈ zelos `MEDIUM_LARGE`。
const PADDING: f64 = 12.0;
/// 槽位水平间距：zelos `MEDIUM_PADDING`。
const SLOT_GAP: f64 = 8.0;
/// 颜色槽宽度：zelos `FIELD_COLOUR_DEFAULT_WIDTH`（高同槽位 32）。
const COLOR_SLOT_WIDTH: f64 = 24.0;
/// 菜单槽右侧下拉箭头（▾）的预留宽度：zelos 有白色 SVG 箭头，宽度取近似，
/// 未验证（无真机样例特写）。
const MENU_ARROW_WIDTH: f64 = 16.0;
/// 字号：zelos `FIELD_TEXT_FONTSIZE` 12pt = 16px 内在。
const FONT_SIZE: f64 = 16.0;
/// 空 C 形块的最小循环体高度：zelos `EMPTY_STATEMENT_INPUT_HEIGHT`。
const EMPTY_BODY: f64 = 24.0;
/// 块的最小宽度：旧屏幕值 80 ÷ 0.675，未验证（无真机样例）。
const BLOCK_MIN_WIDTH: f64 = 118.5;
/// 扩展积木左侧图标的内在尺寸（master 的 `field_image` 40×40，屏幕 ≈27px）。
const ICON_SIZE: f64 = 40.0;
/// 图标右侧的竖直分隔线宽（master 的 `field_vertical_separator`）。
const ICON_SEPARATOR: f64 = 1.0;
/// 带图标块相对普通块多预留的内容宽度：master 里带图标块的文本起点
/// 偏移 54 内在单位（40 图标 + 1 分隔线 + 13 间距），相对既有 PADDING 多出
/// `40 + 1 + 13`。
const ICON_RESERVED: f64 = ICON_SIZE + ICON_SEPARATOR + 13.0;
/// 带图标行的块高 = 图标 40 + 上下留白 18（真机图 16 ≈39.5 CSS ÷ 0.675 ≈ 58）。
const ICON_ROW_HEIGHT: f64 = ICON_SIZE + ROW_VERTICAL_PADDING;

mod field_options;
mod labels;
mod layout;
mod locale;
mod parse;
mod spec;
mod spec_en;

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
    /// 双分支 C 形块的「否则」栏（全宽横条，下接第二分支）。
    ElseRow,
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
    /// 积木左侧图标名（music/pen；仅积木本体元素带，其余为空）。
    pub icon: String,
}

pub use field_options::field_options_menu;
pub(crate) use labels::field_label;
pub use layout::layout;
pub use locale::{CATEGORY_NAMES, CategoryName, Locale, categories, monitor_label};
pub(crate) use parse::*;
pub(crate) use spec::*;
