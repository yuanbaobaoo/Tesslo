// 引擎侧胶水：wasm 会话、帧解码、容器编解码。
//
// 两件事：装载 wasm 核心（会话与每拍帧解码）、把核心的显示列表解码成页面
// 可用结构；外加 `.sb3` / `.tess` 容器编解码。运行语义一律在 Rust 侧。

export {decodeBlockLayout, BlockLayoutError, type BlockElement} from './wasm/blocks.ts';
export {decodeRenderList, RenderListError, type RenderOp} from './wasm/render.ts';
export {
    decodeFrame,
    FRAME_MAGIC,
    FRAME_VERSION,
    FrameError,
    type Frame,
    type FrameTarget,
    type FrameThread,
    type PenCommand,
    type PenState,
    type SoundCommand
} from './wasm/frame.ts';
export {CoreError, CoreSession, type CoreExports, type SkinRegistration} from './wasm/session.ts';

export * from './formats/index.ts';
