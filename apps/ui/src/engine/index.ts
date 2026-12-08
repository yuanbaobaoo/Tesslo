// 引擎侧胶水：wasm 会话、帧解码、容器编解码。
//
// 两件事：装载 wasm 核心（会话与每拍帧解码）、把核心的显示列表解码成页面
// 可用结构；外加 `.sb3` / `.tess` 容器编解码。运行语义一律在 Rust 侧。

export {
    decodeBlockLayout,
    decodeBlockInputChecks,
    decodeBlockToolboxShadows,
    BlockLayoutError,
    type BlockElement,
    type BlockCavity,
    type BlockInputCheck,
    type BlockShapeName,
    type BlockToolboxShadow
} from './wasm/blocks.ts';
export {decodeRenderList, RenderListError, type RenderOp} from './wasm/render.ts';
export {
    DEFAULT_LOCALE,
    type CategoryName,
    type FieldMenuOption,
    type Locale
} from './wasm/locale.ts';
export {
    decodeFrame,
    FRAME_MAGIC,
    FRAME_VERSION,
    FrameError,
    type Frame,
    type FrameTarget,
    type FrameThread,
    type ListSnapshot,
    type MusicCommand,
    type MusicDrumCommand,
    type MusicNoteCommand,
    type PenCommand,
    type ClearPenCommand,
    type DotPenCommand,
    type LinePenCommand,
    type StampPenCommand,
    type PenState,
    type RotationStyle,
    type SoundCommand
} from './wasm/frame.ts';
export {
    CoreError,
    CoreSession,
    getActiveCoreSession,
    type CoreExports,
    type ListItemValue,
    type MusicMenuOption,
    type SkinRegistration
} from './wasm/session.ts';

export * from './formats/index.ts';
