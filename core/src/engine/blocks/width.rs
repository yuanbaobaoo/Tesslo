//! 上游宽度模型：块宽 = 行内容宽 + 两端留白。
//!
//! 依据是上游 blockly 12.5.1 的 zelos 渲染器：
//! - `core/renderers/zelos/info.ts` 的 `getInRowSpacing_`（行内间距）、
//!   `finalizeOutputConnection_`（两端尖角计进块宽）与
//!   `finalizeHorizontalAlignment_` / `getNegativeSpacing_`（尖角回收）；
//! - `core/renderers/zelos/constants.ts` 的 `SHAPE_IN_SHAPE_PADDING`、
//!   `MEDIUM_PADDING`、`MIN_BLOCK_WIDTH`、`EMPTY_INLINE_INPUT_PADDING`。
//!
//! 上游的口径可以拆成三条：
//! 1. 行内相邻元素之间的间距恒为 `MEDIUM_PADDING` = 8；
//! 2. 行首/行尾间距按块型：有输出连接点且输出形状是动态的（报告器 / 布尔）
//!    走 `NO_PADDING` = 0，其余（堆叠块、帽块、C 形块的文字行）是
//!    `MEDIUM_PADDING` = 8；
//! 3. 报告器 / 布尔块的两端尖角（各 `min(块高 / 2, 48)`）计进块宽，
//!    再按 `getNegativeSpacing_` 回收——回收后两端实际留白就是
//!    `cw − 回收量`，本模块的 `edge_inset` 直接给这个留白。
//!
//! 空槽（内联输入）的**外形**另有一条依据：master
//! `scratch-blocks/src/renderer/constants.ts` 覆写了 zelos 的 `shapeFor()`——
//! INPUT_VALUE 只看连接点的 `check`（Boolean ⇒ 六边形，其余 ⇒ 圆头），
//! **不看父块的输出形状**；vanilla blockly 12.5.1 的 zelos 会先看
//! `connection.getSourceBlock().getOutputShape()`，所以 vanilla 里
//! `operator_gt` 的空槽是六边形，经 master 覆写后才变圆头。
//! 本仓的空槽外形按 master 口径（见 `SlotInner::Empty`）。
//!
//! 多行（输入行数 > 1）的报告器另有分支：上游 `getNegativeSpacing_`
//! 在 `inputRows.length > 1` 时不再按元素类型回收，而是对圆头外形用
//! `roundPadding` 算负间距（见 `multi_row_round_inset`）。

/// 行内相邻元素之间的间距：上游 zelos `MEDIUM_PADDING` = 2 × `GRID_UNIT`。
pub(crate) const ELEMENT_GAP: f64 = 8.0;
/// 堆叠块（含帽块、礼帽块、C 形块的文字行）行首/行尾间距：上游 `MEDIUM_PADDING`。
///
/// 报告器/布尔块没有这层留白：上游 `NO_PADDING` = 0，两端靠尖角，
/// 行内容从「尖角宽 − 回收量」处起（见 `edge_inset`）。C 形块 statement
/// 行的行首间距是 `STATEMENT_INPUT_PADDING_LEFT` = 16，由 `BEAM_WIDTH`
/// （内腔左竖梁）承担。
pub(crate) const STACK_ROW_PADDING: f64 = 8.0;
/// 输出形状的最大宽度：上游 `MAX_DYNAMIC_CONNECTION_SHAPE_WIDTH`
/// = 12 × `GRID_UNIT`（形状宽 = `min(块高 / 2, 48)`）。
pub(crate) const MAX_OUTPUT_SHAPE_WIDTH: f64 = 48.0;
/// 最小块宽：上游 `MIN_BLOCK_WIDTH` = 2 × `GRID_UNIT`。
pub(crate) const MIN_BLOCK_WIDTH: f64 = 8.0;
/// 空内联输入的内边距：上游 `EMPTY_INLINE_INPUT_PADDING` = 4 × `GRID_UNIT`。
pub(crate) const EMPTY_INLINE_INPUT_PADDING: f64 = 16.0;
/// 空内联输入的高：上游 `EMPTY_INLINE_INPUT_HEIGHT` = 8 × `GRID_UNIT`。
pub(crate) const EMPTY_INLINE_INPUT_HEIGHT: f64 = 32.0;
/// 文本输入字段的行首/行尾留白：上游 `getNegativeSpacing_` 的
/// `FieldTextInput` 特例 = 2.75 × `GRID_UNIT`。
pub(crate) const TEXT_FIELD_INSET: f64 = 11.0;
/// 菜单影子块两侧的留白合计：上游 2 × `SHAPE_IN_SHAPE_PADDING[圆形][字段]`。
pub(crate) const MENU_SHADOW_INSET: f64 = 24.0;
/// 图片字段（上游 `field_image`）的边长：master 的运动方向图标是 24 × 24。
pub(crate) const IMAGE_FIELD_SIZE: f64 = 24.0;
/// 小间距：上游 zelos `SMALL_PADDING` = `GRID_UNIT` = 4。
///
/// 多行圆头报告器的负间距公式要用它（`getNegativeSpacing_` 的
/// `inputRows.length > 1` 分支）。
pub(crate) const SMALL_PADDING: f64 = 4.0;

/// 输出连接点的外形（上游 zelos `SHAPES`）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum OutputShape {
    /// 六边形（布尔块）。
    Hexagonal,
    /// 圆头（报告器与菜单影子块）。
    Round,
}

/// 行内元素的「内形」（上游 `SHAPE_IN_SHAPE_PADDING` 的列）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum InnerShape {
    /// 字段（标签 / 下拉 / 文本输入）。
    Field,
    /// 六边形连接点。
    Hexagonal,
    /// 圆头连接点。
    Round,
}

/// 外形 × 内形 的负间距基表（上游 zelos `SHAPE_IN_SHAPE_PADDING`，
/// `GRID_UNIT` = 4）。
///
/// 行：外形（1 六边形 / 2 圆形 / 3 方形）；列：内形（0 字段 / 1 六边形 /
/// 2 圆形 / 3 方形）。方形一行本仓暂无对应的输出形状，保留上游取值备查。
const SHAPE_IN_SHAPE_PADDING: [[f64; 4]; 3] = [
    [20.0, 8.0, 20.0, 20.0],
    [12.0, 12.0, 4.0, 8.0],
    [8.0, 8.0, 8.0, 8.0],
];

/// 槽位的内形（上游 `getNegativeSpacing_` 的 inline input 分支）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SlotInner {
    /// 空槽：内形 = 连接点形状（Boolean 检查 ⇒ 六边形，其余圆头）。
    Empty {
        /// 该槽是否声明了 `check: 'Boolean'`。
        boolean_check: bool,
    },
    /// 接了子块：内形 = 子块的输出形状；子块没有输出形状时没有内形。
    Child {
        /// 子块的输出形状；子块不是报告器时为 `None`。
        shape: Option<InnerShape>,
    },
}

/// 行首/行尾元素的类别。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum EdgeShape {
    /// 字段（上游 `field_label` / `field_image` / 下拉）。
    ///
    /// 上游对「外形圆形 + 文本输入字段」有特例（回收 `cw − 2.75 × GRID_UNIT`），
    /// 但那种行的两端是**整块字段**（数字 / 文本影子块），在本仓由
    /// `shadow_block_width` 直接算，不走边缘留白。
    Label,
    /// 内联输入槽。
    Slot(SlotInner),
}

/// 输出形状宽：上游 `outputConnectionShape.width(blockHeight)`。
///
/// @param block_height - 块高（不含底部凸舌）。
/// @returns 形状宽（`min(块高 / 2, 48)`）。
pub(crate) fn output_shape_width(block_height: f64) -> f64 {
    (block_height / 2.0).min(MAX_OUTPUT_SHAPE_WIDTH)
}

/// 空内联输入宽：上游 `EMPTY_INLINE_INPUT_PADDING + 2 × 形状宽`。
///
/// 空槽高固定 32 ⇒ 形状宽 16 ⇒ 宽 48。
///
/// @returns 槽宽。
pub(crate) fn empty_inline_input_width() -> f64 {
    let shape_width = output_shape_width(EMPTY_INLINE_INPUT_HEIGHT);
    EMPTY_INLINE_INPUT_PADDING + shape_width * 2.0
}

/// 影子块（数字 / 文本）宽：上游 `max(textW + 2 × 2.75 × GRID_UNIT,
/// MIN_BLOCK_WIDTH + 2 × 形状宽)`。
///
/// 影子块自身是整块字段的报告器（高 32 ⇒ 形状宽 16 ⇒ 下限 40）。
///
/// @param text_width - 字段文字宽。
/// @returns 影子块宽。
pub(crate) fn shadow_block_width(text_width: f64) -> f64 {
    let shape_width = output_shape_width(EMPTY_INLINE_INPUT_HEIGHT);
    let min_width = MIN_BLOCK_WIDTH + shape_width * 2.0;
    (text_width + TEXT_FIELD_INSET * 2.0).max(min_width)
}

/// 角度影子块（`math_angle`）宽：上游 `max(textW + 2 × 12, MIN_BLOCK_WIDTH + 2 × 形状宽)`。
///
/// `field_angle` 不是 `FieldTextInput`（master 的 `ScratchFieldAngle extends
/// Blockly.FieldNumber`），上游 `getNegativeSpacing_()` 走字段基表 ⇒ 两端各 12，
/// 比数字 / 文本影子块（两端各 11）宽 2 内在。
///
/// @param text_width - 字段文字宽。
/// @returns 影子块宽。
pub(crate) fn angle_shadow_block_width(text_width: f64) -> f64 {
    let shape_width = output_shape_width(EMPTY_INLINE_INPUT_HEIGHT);
    let min_width = MIN_BLOCK_WIDTH + shape_width * 2.0;
    (text_width + FIELD_EDGE_INSET * 2.0).max(min_width)
}

/// 圆头报告器两端「字段」元素的留白：上游 zelos
/// `SHAPE_IN_SHAPE_PADDING[圆形][字段]` = 12（`core/renderers/zelos/constants.ts`）。
///
/// 上游 `getNegativeSpacing_()` 的字段分支只对**文本输入**字段（`FieldTextInput`）
/// 特判成 2.75 × `GRID_UNIT` = 11，其余字段走这张基表的 12。
pub(crate) const FIELD_EDGE_INSET: f64 = 12.0;

/// 菜单影子块宽：上游 `textW + 44`（字段宽 `textW + 20` + 两侧各 12）。
///
/// @param field_width - 下拉字段宽（文字宽 + 箭头区）。
/// @returns 影子块宽。
pub(crate) fn menu_shadow_width(field_width: f64) -> f64 {
    field_width + MENU_SHADOW_INSET
}

/// 多行圆头报告器的两端留白：上游 `getNegativeSpacing_()` 的
/// `inputRows.length > 1` 分支。
///
/// 上游原文：
/// ```js
/// const maxWidth = this.constants_.MAX_DYNAMIC_CONNECTION_SHAPE_WIDTH;
/// const width = this.height / 2 > maxWidth ? maxWidth : this.height / 2;
/// const topPadding = this.constants_.SMALL_PADDING;
/// const roundPadding =
///   width * (1 - Math.sin(Math.acos((width - topPadding) / width)));
/// return connectionWidth - roundPadding;
/// ```
///
/// 负间距 = `connectionWidth − roundPadding`，两端实际留白 =
/// `connectionWidth − 负间距` = `roundPadding`。该分支**不看元素类型**，
/// 所以多行报告器的两端留白与首尾是什么元素无关。
///
/// @param cw - 输出形状宽（= 上游的 `width`：`min(块高 / 2, 48)`）。
/// @returns 两端留白。
pub(crate) fn multi_row_round_inset(cw: f64) -> f64 {
    // 上游直接算 acos；块高极小时比值会越界，这里夹到 [-1, 1] 免得算出 NaN。
    let ratio = ((cw - SMALL_PADDING) / cw).clamp(-1.0, 1.0);
    cw * (1.0 - ratio.acos().sin())
}

/// 负间距基表取值。
///
/// @param outer - 外形。
/// @param inner - 内形。
/// @returns 基表值。
fn shape_in_shape_padding(outer: OutputShape, inner: InnerShape) -> f64 {
    let row = match outer {
        OutputShape::Hexagonal => 0,
        OutputShape::Round => 1,
    };
    let column = match inner {
        InnerShape::Field => 0,
        InnerShape::Hexagonal => 1,
        InnerShape::Round => 2,
    };
    SHAPE_IN_SHAPE_PADDING[row][column]
}

/// 槽位的行首/行尾留白。
///
/// 上游 `getNegativeSpacing_` 的 inline input 分支：子块带 statement /
/// next 连接点 ⇒ 不回收；外形六边形而内形不是六边形 ⇒ 不回收（尖角完全
/// 外凸）；其余按基表回收。
///
/// @param outer - 外形。
/// @param inner - 槽内形。
/// @param cw - 输出形状宽。
/// @returns 留白。
fn slot_inset(outer: OutputShape, inner: SlotInner, cw: f64) -> f64 {
    let inner_shape = match inner {
        SlotInner::Empty { boolean_check } => {
            if boolean_check {
                InnerShape::Hexagonal
            } else {
                InnerShape::Round
            }
        }
        // 子块没有输出形状 ⇒ 上游拿不到内形，不回收。
        SlotInner::Child { shape: None } => return cw,
        SlotInner::Child { shape: Some(shape) } => shape,
    };
    // 外形六边形 + 内形不是六边形 ⇒ 尖角完全外凸，不回收。
    if outer == OutputShape::Hexagonal && inner_shape != InnerShape::Hexagonal {
        return cw;
    }
    shape_in_shape_padding(outer, inner_shape)
}

/// 行首/行尾的留白（上游 `cw − getNegativeSpacing_(elem)`）。
///
/// @param outer - 外形。
/// @param edge - 行首/行尾元素。
/// @param cw - 输出形状宽。
/// @returns 留白。
pub(crate) fn edge_inset(outer: OutputShape, edge: EdgeShape, cw: f64) -> f64 {
    match edge {
        EdgeShape::Label => shape_in_shape_padding(outer, InnerShape::Field),
        EdgeShape::Slot(inner) => slot_inset(outer, inner, cw),
    }
}

/// 报告器 / 布尔块的宽度与两端留白。
///
/// 上游 `finalizeOutputConnection_()` 先把两端尖角（各 cw）计进块宽，
/// `finalizeHorizontalAlignment_()` 再按 `getNegativeSpacing_()` 回收；
/// 回收后不足最小宽（`MIN_BLOCK_WIDTH + 2 × cw`）时，上游把回收量在两端
/// 对半摊开。
///
/// @param outer - 外形。
/// @param content - 行内容宽（各行宽的最大值）。
/// @param cw - 输出形状宽。
/// @param left - 行首元素。
/// @param right - 行尾元素。
/// @param input_rows - 输入行数（上游的 `inputRows.length`）。
/// @returns 块宽、行首留白、行尾留白。
pub(crate) fn reporter_geometry(
    outer: OutputShape,
    content: f64,
    cw: f64,
    left: EdgeShape,
    right: EdgeShape,
    input_rows: usize,
) -> (f64, f64, f64) {
    // 上游 `getNegativeSpacing_()`：输入行数 > 1 时先走多行分支，
    // 该分支不再看元素类型——圆头外形用 roundPadding，其它外形不回收。
    let (inset_left, inset_right) = if input_rows > 1 {
        match outer {
            OutputShape::Round => {
                let inset = multi_row_round_inset(cw);
                (inset, inset)
            }
            // 负间距 = 0 ⇒ 两端留白 = 整个尖角宽。
            OutputShape::Hexagonal => (cw, cw),
        }
    } else {
        (edge_inset(outer, left, cw), edge_inset(outer, right, cw))
    };
    let base = content + cw * 2.0;
    let negative = (cw - inset_left) + (cw - inset_right);
    let min_width = MIN_BLOCK_WIDTH + cw * 2.0;
    if base - negative < min_width {
        let half = (base - min_width) / 2.0;
        return (min_width, cw - half, cw - half);
    }
    (base - negative, inset_left, inset_right)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_shape_width_follows_block_height() {
        assert_eq!(output_shape_width(40.0), 20.0);
        assert_eq!(output_shape_width(32.0), 16.0);
        assert_eq!(output_shape_width(96.0), 48.0);
        assert_eq!(output_shape_width(200.0), 48.0);
    }

    #[test]
    fn empty_inline_input_is_sixteen_plus_two_shape_widths() {
        assert_eq!(empty_inline_input_width(), 48.0);
    }

    #[test]
    fn shadow_block_width_has_forty_floor() {
        assert_eq!(shadow_block_width(0.0), 40.0);
        assert_eq!(shadow_block_width(17.8), 40.0);
        assert_eq!(shadow_block_width(40.0), 62.0);
    }

    #[test]
    fn angle_shadow_block_width_uses_field_edge_inset() {
        // 角度字段不是 `FieldTextInput` ⇒ 两端各 12（数字 / 文本影子块各 11）。
        assert_eq!(angle_shadow_block_width(0.0), 40.0);
        assert_eq!(angle_shadow_block_width(20.0), 44.0);
        assert_eq!(
            angle_shadow_block_width(20.0) - shadow_block_width(20.0),
            2.0
        );
    }

    #[test]
    fn menu_shadow_width_is_text_plus_forty_four() {
        // 字段宽 = 文字 64 + 箭头区 20 = 84，影子块两侧各 12 ⇒ 108。
        assert_eq!(menu_shadow_width(64.0 + 20.0), 108.0);
    }

    #[test]
    fn round_reporter_label_edge_keeps_twelve() {
        assert_eq!(edge_inset(OutputShape::Round, EdgeShape::Label, 20.0), 12.0);
    }

    #[test]
    fn hexagonal_outer_with_round_inner_does_not_recycle() {
        assert_eq!(
            edge_inset(
                OutputShape::Hexagonal,
                EdgeShape::Slot(SlotInner::Child {
                    shape: Some(InnerShape::Round)
                }),
                20.0
            ),
            20.0
        );
    }

    #[test]
    fn hexagonal_outer_with_hexagonal_inner_recycles_eight() {
        assert_eq!(
            edge_inset(
                OutputShape::Hexagonal,
                EdgeShape::Slot(SlotInner::Empty {
                    boolean_check: true
                }),
                20.0
            ),
            8.0
        );
    }

    #[test]
    fn empty_slot_without_boolean_check_is_round() {
        assert_eq!(
            edge_inset(
                OutputShape::Hexagonal,
                EdgeShape::Slot(SlotInner::Empty {
                    boolean_check: false
                }),
                20.0
            ),
            20.0
        );
    }
}
