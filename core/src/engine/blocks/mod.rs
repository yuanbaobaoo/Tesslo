//! 积木布局：把工程里的积木 JSON 排成可绘制的显示列表。
//!
//! 这一版只做**只读工作区**需要的几何：脚本按 `(x, y)` 摆放、普通堆叠、
//! C 形块的嵌套与底栏、槽位里的字面量/菜单/报告器文本。拖拽、吸附、
//! 影子块拆装与完整 146 种积木的文案在后续迭代补。
//!
//! 输出与渲染器一样是平台无关的显示列表：Vue 只按元素绘制，不参与排版。

use std::collections::HashMap;

use serde_json::Value;

/// 文本宽度表：文本 → 浏览器实测的 advance 宽（内在单位）。
///
/// 前端用 canvas `measureText` 实测后经 ABI 传入（见
/// `apps/ui/src/editor/text-metrics.ts`），与上游 `core/utils/dom.ts` 的
/// `getTextWidth()` 同口径：宽度取元素实际计算样式（master CSS 胜出后的
/// `.blocklyText`：字重 500、字号 12pt = 16px、字族
/// `"Helvetica Neue", Helvetica, sans-serif`），canvas 量 advance 宽。
/// 表里没有的文本退回按字形估算。
pub(crate) type TextMetrics = HashMap<String, f64>;

/// 显示列表一律用 master 的**内在单位**（真机 CSS 尺寸 ÷ 默认缩放 0.675），
/// 前端以 `ZOOM_BASE = 0.675` 整体缩放绘制。数值来源：真机复测 ÷0.675 与
/// 上游 zelos（blockly 12.5.1）常量，见审计与口径更正记录。
/// 字段/槽位高度：zelos `FIELD_BORDER_RECT_HEIGHT` ≈ 文字高 + 13。
const SLOT_HEIGHT: f64 = 32.0;
/// 图片字段（上游 `field_image`）的字段高比图像高多出的下内边距：
/// 上游 `core/field_image.ts` 的 `FieldImage.Y_PADDING` = 1（内在单位）。
/// 字段上报的高是「图像高 + 1」，绘制时图像贴在字段顶部 ⇒ 图像顶比
/// 「按字段高居中」和「按图像高居中」都高 0.5 内在。
const IMAGE_FIELD_Y_PADDING: f64 = 1.0;
/// 堆叠块顶行高：顶行唯一的元素是顶部连接点（zelos `NOTCH_HEIGHT`
/// = 2 × `GRID_UNIT` = 8）；顶行高 = `max(TOP_ROW_MIN_HEIGHT 4, 元素高)`。
const TOP_ROW_HEIGHT: f64 = 8.0;
/// 顶行与输入行之间的间隔：有顶部连接点的堆叠块为 0（zelos `NO_PADDING`）。
const TOP_SPACER_HEIGHT: f64 = 0.0;
/// 输入行与底行之间的间隔：zelos `getSpacerRowHeight_()` 在块没有输出
/// 连接点时返回 `max(顶行下限, NOTCH_HEIGHT) − CORNER_RADIUS` = 4。
const BOTTOM_SPACER_HEIGHT: f64 = 4.0;
/// 底行高（不含底部凸舌）：zelos `BOTTOM_ROW_MIN_HEIGHT` = `CORNER_RADIUS` = 4。
const BOTTOM_ROW_HEIGHT: f64 = 4.0;
/// 行内上下留白合计 = 顶行 8 + 尾间隔 4 + 底行 4 = 16（上游 zelos 各行高之和）。
const ROW_VERTICAL_PADDING: f64 = TOP_ROW_HEIGHT + BOTTOM_SPACER_HEIGHT + BOTTOM_ROW_HEIGHT;
/// 普通积木行高（不含底部凸舌）：槽高 32 + 上下留白 16 = 48。
/// 与上游 zelos 一致：顶行 8 + 间隔 0 + 输入行 32 + 间隔 4 + 底行 4。
const ROW_HEIGHT: f64 = SLOT_HEIGHT + ROW_VERTICAL_PADDING;
/// 帽区视觉抬高：帽肩相对块顶的纵向距离 = 22 × 0.75 = 16.5
/// （上游 `Hat.ascenderHeight` = `START_HAT.height`）。
const HAT_VISUAL_RISE: f64 = 16.5;
/// 帽块顶行高：zelos `max(TOP_ROW_MIN_HEIGHT 4, 非帽元素高) + ascenderHeight`
/// = 4 + 16.5 = 20.5。
const HAT_TOP_ROW_HEIGHT: f64 = 4.0 + HAT_VISUAL_RISE;
/// 没有顶部连接点的块（帽块）顶行之后的间隔：zelos `getSpacerRowHeight_()`
/// 返回 `|NOTCH_HEIGHT − CORNER_RADIUS|` = 4。
const HAT_TOP_SPACER_HEIGHT: f64 = 4.0;
/// 帽块相对堆叠块的**总高增量**：帽块顶行 20.5 + 顶行间隔 4，
/// 减去堆叠块顶行 8 + 顶行间隔 0，等于 16.5。
/// 正式版实测：帽块总高 72.5（不含凸舌 64.5）、堆叠块总高 56（不含凸舌 48）。
const HAT_HEIGHT: f64 =
    HAT_TOP_ROW_HEIGHT + HAT_TOP_SPACER_HEIGHT - TOP_ROW_HEIGHT - TOP_SPACER_HEIGHT;
/// 礼帽（自制积木定义块）帽区占位：master `BOWLER_HAT_HEIGHT` = 20
/// （master `render_info.ts` 把 `topRow.minHeight` 置 0，
/// `bowler_hat.ts` 的 `ascenderHeight` = 20）。
const BOWLER_HAT_HEIGHT: f64 = 20.0;
/// 礼帽块的头部行高（「定义 {原型}」文字行）：上游 master 的礼帽块行结构是
/// 帽 20 + 间隔 0 + 头部行 + 间隔 8 + 底行 8；头部行装的是原型块，本仓把原型
/// 排成槽位，槽位高 `SLOT_HEIGHT` = 32，故头部行取 32
/// （与上游空 statement 行的哑输入下限同值）。
const BOWLER_ROW_HEIGHT: f64 = SLOT_HEIGHT;
/// 礼帽块的底行高：master `populateBottomRow_()` 把 `bottomRow.minHeight`
/// 置为 `MEDIUM_PADDING` = 8（常规块是 `BOTTOM_ROW_MIN_HEIGHT` = 4）。
const BOWLER_BOTTOM_ROW_HEIGHT: f64 = 8.0;
/// 礼帽块头部行之下的可见底栏厚（头部行底沿 → 块底沿）：上游 = 间隔 8 + 底行 8
/// （底行的底部凸舌画在块底沿之下，不计入可见底栏）。
const BOWLER_FOOTER: f64 = C_BOTTOM_SPACER_HEIGHT + BOWLER_BOTTOM_ROW_HEIGHT;
/// 礼帽块两侧的水平留白：上游 master `computeBounds_()` 把礼帽块的块宽覆写成
/// 「头部宽 + `MEDIUM_PADDING`」——头部（帽里的原型块）左右各留
/// `MEDIUM_PADDING` = 8（上游实测：原型 104 宽的定义块总宽 120、160 宽的总宽 176）。
const BOWLER_SIDE_PADDING: f64 = 8.0;
/// 报告器/布尔块的顶行高：zelos `TOP_ROW_MIN_HEIGHT` = `CORNER_RADIUS` = 4
/// （没有顶部连接点 → 顶行只有方形角，高 0）。
const REPORTER_TOP_ROW_HEIGHT: f64 = 4.0;
/// 报告器/布尔块的底行高：同上 4。
const REPORTER_BOTTOM_ROW_HEIGHT: f64 = 4.0;
/// 报告器/布尔块的输入行高下限：zelos `DUMMY_INPUT_MIN_HEIGHT`
/// = 8 × `GRID_UNIT` = 32；空的内联输入同样是
/// `EMPTY_INLINE_INPUT_HEIGHT` = 32。
const REPORTER_INPUT_ROW_MIN_HEIGHT: f64 = 32.0;
/// 影子块的哑输入行高下限：zelos `DUMMY_INPUT_SHADOW_MIN_HEIGHT`
/// = 6 × `GRID_UNIT` = 24（影子块自带字段，整块高度 4 + 24 + 4 = 32）。
const SHADOW_INPUT_ROW_MIN_HEIGHT: f64 = 24.0;
/// 报告器 / 布尔块行与行之间的间隔：zelos `MEDIUM_PADDING` = 8。
///
/// 多行报告器（上游 `isMultiRow`）的输入行之间就是它：上游
/// `getSpacerRowHeight_()` 在前后都是输入行时返回 `MEDIUM_PADDING`。
const REPORTER_ROW_SPACER_HEIGHT: f64 = 8.0;
/// C 形块底行高：zelos `BOTTOM_ROW_AFTER_STATEMENT_MIN_HEIGHT`
/// = 6 × `GRID_UNIT` = 24。
const C_BOTTOM_ROW_HEIGHT: f64 = 24.0;
/// 底行之上的间隔：zelos `getSpacerRowHeight_()` 在 `followsStatement` 时返回
/// `max(NOTCH_HEIGHT 8, INSIDE_CORNERS.rightHeight 4)` = 8。
const C_BOTTOM_SPACER_HEIGHT: f64 = 8.0;
/// C 形块可见底栏厚（腔底沿 → 块底沿）= 底行 24 + 其上间隔 8 = 32。
///
/// 尾部图片（上游 `args2` 的 `field_image`）落在底栏内的一条哑输入行上，
/// 只在底栏内占位：既不改变底栏厚度，也不改变 C 形块元素高（有无尾部
/// 图片都是 104）。
const C_FOOTER: f64 = C_BOTTOM_ROW_HEIGHT + C_BOTTOM_SPACER_HEIGHT;
/// C 形块尾部图片右缘到块右缘的间距：上游 `getInRowSpacing_()` 的
/// `MEDIUM_PADDING` = 8（C 形块没有输出连接点，行尾不是 `NO_PADDING`）。
const C_TAIL_RIGHT_PADDING: f64 = 8.0;
/// C 形块尾部图片所在输入行的顶相对内腔底沿的偏移：上游 zelos
/// `finalizeVerticalAlignment_()` 把「行内只有单个 `FieldImage`」的非首行
/// 输入行的上下间隔行各收紧 `SMALL_PADDING` = 4（间隔行 8 → 4）。
const C_TAIL_ROW_TOP_OFFSET: f64 = 4.0;
/// C 形块尾部图片所在输入行的高：上游哑输入下限 `DUMMY_INPUT_MIN_HEIGHT`
/// = 32，被 `finalizeVerticalAlignment_()` 的 `MEDIUM_PADDING` = 8 收紧 ⇒ 24。
const C_TAIL_ROW_HEIGHT: f64 = 24.0;
/// 「否则」栏高度（两个 statement 之间的间隔行）：上游 zelos
/// `getSpacerRowHeight_()` 在 `followsStatement && precedesStatement`（既跟在
/// statement 之后又在另一个 statement 之前）时返回
/// `max(max(NOTCH_HEIGHT 8, INSIDE_CORNERS.rightHeight 4), DUMMY_INPUT_MIN_HEIGHT 32)`
/// = 32。正式版 v1.1.2 实测两个分支间距 32.98 内在，与该值吻合。
const ELSE_ROW_HEIGHT: f64 = 32.0;
/// 内腔底沿相对子块链底沿的抬高：zelos `STATEMENT_BOTTOM_SPACER`
/// = −`NOTCH_HEIGHT` = −8（末块的凸舌正好填进嘴部凹口）。
const STATEMENT_BOTTOM_SPACER: f64 = -8.0;
/// 有 statement input 的块的最小块宽：zelos
/// `STATEMENT_INPUT_SPACER_MIN_WIDTH` = 40 × `GRID_UNIT` = 160。
/// 该宽度来自间隔行（`getSpacerRowWidth_()`），与子块宽无关。
const STATEMENT_SPACER_MIN_WIDTH: f64 = 160.0;
/// C 形块左竖梁宽（循环体的缩进距离）：zelos `STATEMENT_INPUT_PADDING_LEFT`。
const BEAM_WIDTH: f64 = 16.0;
/// 颜色槽宽度（路径宽，含白描边）：正式版 v1.1.2 真机 PNG 亚像素实测
/// （1 内在单位 = 0.675 CSS px = 1.2825 设备 px，证据见
/// `build/ui-1to1/fix-colour/`）：纯色内接框 39.0 内在、白环外框 40.8 内在、
/// 白环宽 1 内在（描边居中），故路径宽 = 纯色 + 描边 = 40 内在；高同槽位 32。
///
/// 上游这里不是普通输入槽，而是**影子块** `colour_picker`（master
/// `scratch-gui/src/lib/make-toolbox-xml.js` 的 `<shadow type="colour_picker"/>`）；
/// zelos `FIELD_COLOUR_FULL_BLOCK = true` 时颜色字段把整块填成纯色并描白边
/// （`@blockly/field-colour` 的 `field_colour.ts` `applyColour()`：fill = 颜色、
/// stroke = `#fff`），实测的白环正落在纯色外侧。
const COLOR_SLOT_WIDTH: f64 = 40.0;
/// 字段型下拉的边框矩形左右内边距：zelos `FIELD_BORDER_RECT_X_PADDING` 8。
const FIELD_BORDER_PADDING: f64 = 8.0;
/// 下拉箭头占位宽：zelos `FIELD_DROPDOWN_SVG_ARROW_SIZE` 12 + `FIELD_DROPDOWN_SVG_ARROW_PADDING` 8 = 20。
const DROPDOWN_ARROW_AREA: f64 = 20.0;
/// 字号：zelos `FIELD_TEXT_FONTSIZE` 12pt = 16px 内在。
const FONT_SIZE: f64 = 16.0;
/// 空 C 形块的最小循环体高度：zelos `EMPTY_STATEMENT_INPUT_HEIGHT`。
const EMPTY_BODY: f64 = 24.0;
/// 扩展积木左侧图标的内在尺寸（master 的 `field_image` 40×40，屏幕 ≈27px）。
const ICON_SIZE: f64 = 40.0;
/// 图标右侧的竖直分隔线宽（master 的 `field_vertical_separator`）。
const ICON_SEPARATOR: f64 = 1.0;
/// 带图标行的块高 = 图标 40 + 行内上下留白 16（`ROW_VERTICAL_PADDING`）= 56。
/// 与普通积木同一口径：块高 = 内容高 + 行内上下留白（`ROW_HEIGHT` = 32 + 16 = 48）。
/// 上游扩展块的图标是 `field_image`（40×40），字段高另含 1 内在单位的下内边距
/// （`core/field_image.ts` 的 `Y_PADDING` = 1），故上游该块高 57；本仓的图标
/// 元素就是 40×40 的图（`BLOCK_ICON_SIZE`），不含那段内边距，按本仓口径取 56。
const ICON_ROW_HEIGHT: f64 = ICON_SIZE + ROW_VERTICAL_PADDING;

/// 轮廓形状名：普通堆叠块。
pub(crate) const SHAPE_STACK: &str = "stack";
/// 轮廓形状名：事件帽块（cap 帽）。
pub(crate) const SHAPE_HAT: &str = "hat";
/// 轮廓形状名：自制积木定义块（圆顶礼帽）。
pub(crate) const SHAPE_BOWLER_HAT: &str = "bowler-hat";
/// 轮廓形状名：C 形块（一条连续路径，含内腔）。
pub(crate) const SHAPE_C: &str = "c";
/// 轮廓形状名：C 形块但**没有底部凸榫**（上游 `shape_end`：有全宽底栏，
/// 底部平齐，如 `control_forever`）。
pub(crate) const SHAPE_C_END: &str = "c-end";
/// 轮廓形状名：堆叠块但**没有底部凸榫**（上游 `shape_end`，如
/// `control_delete_this_clone`、默认状态的 `control_stop`）。
pub(crate) const SHAPE_STACK_END: &str = "stack-end";
/// 轮廓形状名：开放 C 形的头部（只有顶行，底边接竖梁）。
pub(crate) const SHAPE_C_HEAD: &str = "c-head";
/// 轮廓形状名：开放 C 形的竖梁收尾。
pub(crate) const SHAPE_C_OPEN_FOOT: &str = "c-open-foot";
/// 轮廓形状名：报告器（胶囊）。
pub(crate) const SHAPE_REPORTER: &str = "reporter";
/// 轮廓形状名：布尔报告器（六边形）。
pub(crate) const SHAPE_BOOLEAN: &str = "boolean";

mod field_class;
mod field_options;
mod input_check;
mod labels;
mod layout;
mod locale;
mod menu_shadow;
mod parse;
mod spec;
mod spec_en;
mod template;
mod toolbox_shadow;
mod width;

pub(crate) use input_check::{BOOLEAN_INPUTS, is_boolean_input};
pub(crate) use toolbox_shadow::TOOLBOX_SHADOWS;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod width_tests;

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
    /// 图片字段（上游 `field_image`，如运动方向图标）。
    ImageField,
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
    /// 槽位类型：literal / colour / menu / reporter / dropdown / getter（仅槽位元素）。
    pub input_kind: String,
    /// 字面量类型（4 数字 / 10 文本，仅字面量槽位）。
    pub input_type: u32,
    /// 槽位里子积木的 ID（报告器/菜单；字面量为空）。
    pub input_block_id: String,
    /// 积木左侧图标名（music/pen；仅积木本体元素带，其余为空）。
    pub icon: String,
    /// 积木轮廓形状名（stack / hat / bowler-hat / c / c-head / c-open-foot /
    /// reporter / boolean）；非积木本体元素为空串。
    pub shape: String,
    /// C 形块（shape = "c"）的内腔几何；其余元素为空。
    pub cavities: Vec<Cavity>,
}

/// C 形块的内腔几何（工作区绝对坐标，与显示列表同单位）。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cavity {
    /// 内腔左缘 X（块左缘 + 竖梁宽）。
    pub x: f64,
    /// 内腔顶 Y。
    pub y: f64,
    /// 内腔宽。
    pub w: f64,
    /// 内腔高。
    pub h: f64,
    /// 内腔下沿是否挖嘴部凹口（上游：内腔为空、或内腔子块链末尾仍能接下一块时挖）。
    pub bottom_notch: bool,
}

pub(crate) use field_class::{FieldClass, classify_field};
pub use field_options::field_options_menu;
pub(crate) use labels::field_label;
pub use layout::{layout, layout_with_metrics};
pub use locale::{CATEGORY_NAMES, CategoryName, Locale, categories, monitor_label};
pub(crate) use menu_shadow::is_menu_shadow;
pub(crate) use parse::*;
pub(crate) use spec::*;
