// 渲染显示列表的解码（与 `packages/render` 的 `RenderOp` 对应）。
//
// 布局（小端）：
// ```text
// u32 count
// 每条：u16 targetId + u32 skin + u32 flags(bit0 舞台)
//       + f64 x / y / angle / scaleX / scaleY / alpha / brightness
// ```
// 解码侧只做顺序读；`tesslo_render_build` 已经按图层顺序排好。

/**
 * 一条绘制指令。
 */
export interface RenderOp {
    /**
     * 目标 ID。
     */
    readonly targetId: string;
    /**
     * 宿主皮肤 ID。
     */
    readonly skin: number;
    /**
     * 是否舞台背景。
     */
    readonly isStage: boolean;
    /**
     * 舞台坐标 X。
     */
    readonly x: number;
    /**
     * 舞台坐标 Y。
     */
    readonly y: number;
    /**
     * 旋转角（弧度，屏幕坐标）。
     */
    readonly angle: number;
    /**
     * 水平缩放。
     */
    readonly scaleX: number;
    /**
     * 垂直缩放。
     */
    readonly scaleY: number;
    /**
     * 透明度 0..1。
     */
    readonly alpha: number;
    /**
     * 亮度 -100..100。
     */
    readonly brightness: number;
}

/**
 * 显示列表格式错误。
 */
export class RenderListError extends Error {
    /**
     * @param message - 说明。
     */
    public constructor(message: string) {
        super(message);
        this.name = 'RenderListError';
    }
}

/**
 * 解码显示列表。
 *
 * @param bytes - 字节。
 * @returns 指令列表。
 * @throws RenderListError 截断时抛出。
 */
export const decodeRenderList = (bytes: Uint8Array): RenderOp[] => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 0;
    const readU32 = (): number => {
        if (offset + 4 > bytes.byteLength) throw new RenderListError('显示列表在 u32 处截断');
        const value = view.getUint32(offset, true);
        offset += 4;
        return value;
    };
    const readF64 = (): number => {
        if (offset + 8 > bytes.byteLength) throw new RenderListError('显示列表在 f64 处截断');
        const value = view.getFloat64(offset, true);
        offset += 8;
        return value;
    };
    const readString = (): string => {
        if (offset + 2 > bytes.byteLength) throw new RenderListError('显示列表在字符串长度处截断');
        const length = view.getUint16(offset, true);
        offset += 2;
        if (offset + length > bytes.byteLength)
            throw new RenderListError('显示列表在字符串内容处截断');
        const text = new TextDecoder().decode(bytes.subarray(offset, offset + length));
        offset += length;
        return text;
    };
    const count = readU32();
    const ops: RenderOp[] = [];
    for (let index = 0; index < count; index += 1) {
        const targetId = readString();
        const skin = readU32();
        const flags = readU32();
        ops.push({
            targetId,
            skin,
            isStage: (flags & 1) !== 0,
            x: readF64(),
            y: readF64(),
            angle: readF64(),
            scaleX: readF64(),
            scaleY: readF64(),
            alpha: readF64(),
            brightness: readF64()
        });
    }
    return ops;
};
