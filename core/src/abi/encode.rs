//! 内存视图辅助：读文本、错误、二进制编码。

use super::*;

/// 读一段宿主内存为 UTF-8 文本。
pub(crate) fn read_text(ptr: *const u8, len: usize) -> Result<String, i32> {
    if ptr.is_null() || len == 0 {
        set_error("空的项目数据".to_string());
        return Err(1);
    }
    // SAFETY: 调用方保证 ptr 可读 len 字节。
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    match std::str::from_utf8(bytes) {
        Ok(text) => Ok(text.to_string()),
        Err(_) => {
            set_error("项目数据不是 UTF-8".to_string());
            Err(1)
        }
    }
}

/// 记录错误文本。
pub(crate) fn set_error(message: String) {
    STATE.with(|state| {
        state.borrow_mut().error = message.into_bytes();
    });
}

/// 写入 u32。
pub(crate) fn push_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// 写入 f64。
pub(crate) fn push_f64(out: &mut Vec<u8>, value: f64) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// 写入长度前缀字符串。
pub(crate) fn push_str(out: &mut Vec<u8>, text: &str) {
    let bytes = text.as_bytes();
    let len = bytes.len().min(u16::MAX as usize);
    out.extend_from_slice(&(len as u16).to_le_bytes());
    out.extend_from_slice(&bytes[..len]);
}

/// 编码一条积木显示元素。
///
/// @param out - 输出缓冲。
/// @param element - 元素。
pub(crate) fn encode_block_element(out: &mut Vec<u8>, element: &Element) {
    let kind = match element.kind {
        ElementKind::Block => 0u32,
        ElementKind::Text => 1,
        ElementKind::Slot => 2,
        ElementKind::NextConnector => 3,
        ElementKind::SubstackConnector => 4,
        ElementKind::COpenFoot => 5,
        ElementKind::ElseRow => 6,
        ElementKind::ImageField => 7,
    };
    push_u32(out, kind);
    push_f64(out, element.x);
    push_f64(out, element.y);
    push_f64(out, element.w);
    push_f64(out, element.h);
    push_u32(out, element.fill);
    push_u32(out, element.text_color);
    push_f64(out, element.font_size);
    push_str(out, &element.text);
    push_str(out, &element.script_id);
    push_str(out, &element.block_id);
    push_str(out, &element.input);
    push_str(out, &element.input_kind);
    push_u32(out, element.input_type);
    push_str(out, &element.input_block_id);
    // 积木左侧图标名（music/pen）；追加在末尾，无图标的元素为空串，
    // 解码端按同一顺序读回。
    push_str(out, &element.icon);
    // 积木轮廓形状名与 C 形内腔几何；同样追加在末尾，解码端按同一顺序读回。
    push_str(out, &element.shape);
    push_u32(out, element.cavities.len() as u32);
    for cavity in &element.cavities {
        push_f64(out, cavity.x);
        push_f64(out, cavity.y);
        push_f64(out, cavity.w);
        push_f64(out, cavity.h);
        push_u32(out, u32::from(cavity.bottom_notch));
    }
}

/// 编码一条绘制指令。
///
/// @param out - 输出缓冲。
/// @param op - 指令。
pub(crate) fn encode_op(out: &mut Vec<u8>, op: &RenderOp) {
    push_str(out, &op.target_id);
    push_u32(out, op.skin);
    let flags = u32::from(op.is_stage);
    push_u32(out, flags);
    push_f64(out, op.x);
    push_f64(out, op.y);
    push_f64(out, op.angle);
    push_f64(out, op.scale_x);
    push_f64(out, op.scale_y);
    push_f64(out, op.alpha);
    push_f64(out, op.brightness);
}

#[cfg(test)]
mod tests {
    use crate::abi::control::tesslo_green_flag;
    use crate::abi::project::tesslo_load;
    use crate::abi::tick::{
        tesslo_capture_frame, tesslo_error_len, tesslo_frame_len, tesslo_frame_ptr, tesslo_tick,
    };

    const PROJECT: &str = r#"{
      "targets": [
        {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
         "currentCostume": 0, "volume": 100, "layerOrder": 0},
        {"isStage": false, "name": "Sprite1", "id": "sprite1",
         "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
         "currentCostume": 0, "volume": 100, "layerOrder": 1,
         "blocks": {
           "hat": {"opcode": "event_whenflagclicked", "next": "move",
                   "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
           "move": {"opcode": "motion_movesteps", "next": null, "parent": "hat",
                    "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
         }}
      ]
    }"#;

    #[test]
    fn loads_ticks_and_captures() {
        let text = PROJECT.as_bytes();
        let code = unsafe { tesslo_load(text.as_ptr(), text.len()) };
        assert_eq!(code, 0);
        assert_eq!(tesslo_green_flag(), 0);
        assert_eq!(tesslo_tick(0.0), 0);
        assert_eq!(tesslo_capture_frame(), 0);
        let len = tesslo_frame_len();
        assert!(len >= 16, "帧至少要有头部");
        let ptr = tesslo_frame_ptr();
        let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
        // 头部：magic / version / threads / targets
        assert_eq!(
            u32::from_le_bytes(bytes[0..4].try_into().unwrap()),
            crate::engine::frame::FRAME_MAGIC
        );
        assert_eq!(
            u32::from_le_bytes(bytes[4..8].try_into().unwrap()),
            crate::engine::frame::FRAME_VERSION
        );
        assert_eq!(
            u32::from_le_bytes(bytes[12..16].try_into().unwrap()),
            2,
            "应当有两个目标"
        );
    }

    #[test]
    fn rejects_broken_project_with_error_text() {
        let text = b"{not json";
        let code = unsafe { tesslo_load(text.as_ptr(), text.len()) };
        assert_ne!(code, 0);
        assert!(tesslo_error_len() > 0);
    }
}
