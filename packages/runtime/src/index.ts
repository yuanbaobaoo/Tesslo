// Tesslo 自研运行引擎的产品层胶水。
//
// 当前是 R1 的 Blockly 桥：sb3 积木 JSON ↔ Blockly 工程 XML，
// 以及 Blockly 编辑事件的增量应用。wasm 加载、帧解码与 VmFacade 在 R4 加入。

export {
    blockToXmlNode,
    blocksToXml,
    xmlNodeToBlocks,
    xmlToBlocks,
    type BlockMap,
    type Sb3Block
} from './bridge/blocks-xml.ts';
export {
    applyBlocklyEvent,
    blockXmlOf,
    type BlocklyEvent,
    type ChangeEvent,
    type CreateEvent,
    type DeleteEvent,
    type MoveEvent
} from './bridge/events.ts';
export {childOf, escapeXml, parseXml, serializeXml, XmlError, type XmlNode} from './bridge/xml.ts';
export {
    decodeBlockLayout,
    BlockLayoutError,
    type BlockElement
} from './wasm/blocks.ts';
export {
    decodeRenderList,
    RenderListError,
    type RenderOp
} from './wasm/render.ts';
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
export {signatureOfTargets, VmFacade, type TargetView, type VmCore, type VmFacadeOptions, type VmListener} from './facade/vm-facade.ts';
export {RenderAdapter, type RendererLike, type SkinResolver} from './render/render-adapter.ts';
