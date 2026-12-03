// 积木布局显示列表的解码（与 `packages/blocks` 的 `Element` 对应）。
//
// 布局（小端）：
// ```text
// u32 count
// 每条：u32 kind(0 积木 / 1 文本 / 2 槽位 / 3 尾部连接 / 4 嘴部连接 / 5 开放 C 收尾)
//       + f64 x / y / w / h + u32 fill + u32 textColor + f64 fontSize + str text
//       + str scriptId + str blockId + str input + str inputKind
//       + u32 inputType + str inputBlockId + str icon
// ```

/**
 * 一条积木显示元素。
 */
export interface BlockElement {
    /**
     * 类别。
     */
    readonly kind:
        | 'block'
        | 'text'
        | 'slot'
        | 'next-connector'
        | 'substack-connector'
        | 'c-open-foot'
        | 'else-row';
    /**
     * 左上角 X。
     */
    readonly x: number;
    /**
     * 左上角 Y。
     */
    readonly y: number;
    /**
     * 宽。
     */
    readonly w: number;
    /**
     * 高。
     */
    readonly h: number;
    /**
     * 填充色（0xRRGGBBAA）。
     */
    readonly fill: number;
    /**
     * 文本色（0xRRGGBBAA）。
     */
    readonly textColor: number;
    /**
     * 字号。
     */
    readonly fontSize: number;
    /**
     * 文本。
     */
    readonly text: string;
    /**
     * 所属脚本的顶层块 ID（拖拽整段脚本用）。
     */
    readonly scriptId: string;
    /**
     * 元素归属的积木 ID（选择/删除用）。
     */
    readonly blockId: string;
    /**
     * 槽位对应的输入名（仅槽位）。
     */
    readonly input: string;
    /**
     * 槽位类型。
     */
    readonly inputKind: 'literal' | 'menu' | 'reporter' | '';
    /**
     * 字面量类型（4 数字 / 10 文本）。
     */
    readonly inputType: number;
    /**
     * 槽位里子积木的 ID（报告器/菜单；字面量为空）。
     */
    readonly inputBlockId: string;
    /**
     * 积木左侧图标名（music/pen；仅积木本体元素带，其余为空）。
     */
    readonly icon: string;
}

/**
 * 显示列表格式错误。
 */
export class BlockLayoutError extends Error {
    /**
     * @param message - 说明。
     */
    public constructor(message: string) {
        super(message);
        this.name = 'BlockLayoutError';
    }
}

/**
 * 解码积木显示列表。
 *
 * @param bytes - 字节。
 * @returns 元素列表。
 */
export const decodeBlockLayout = (bytes: Uint8Array): BlockElement[] => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 0;
    const readU32 = (): number => {
        if (offset + 4 > bytes.byteLength) throw new BlockLayoutError('积木列表在 u32 处截断');
        const value = view.getUint32(offset, true);
        offset += 4;
        return value;
    };
    const readF64 = (): number => {
        if (offset + 8 > bytes.byteLength) throw new BlockLayoutError('积木列表在 f64 处截断');
        const value = view.getFloat64(offset, true);
        offset += 8;
        return value;
    };
    const readString = (): string => {
        if (offset + 2 > bytes.byteLength) throw new BlockLayoutError('积木列表在字符串长度处截断');
        const length = view.getUint16(offset, true);
        offset += 2;
        if (offset + length > bytes.byteLength)
            throw new BlockLayoutError('积木列表在字符串处截断');
        const text = new TextDecoder().decode(bytes.subarray(offset, offset + length));
        offset += length;
        return text;
    };
    const count = readU32();
    const elements: BlockElement[] = [];
    for (let index = 0; index < count; index += 1) {
        const code = readU32();
        const kinds = [
            'block',
            'text',
            'slot',
            'next-connector',
            'substack-connector',
            'c-open-foot',
            'else-row'
        ] as const;
        elements.push({
            kind: kinds[code] ?? 'block',
            x: readF64(),
            y: readF64(),
            w: readF64(),
            h: readF64(),
            fill: readU32(),
            textColor: readU32(),
            fontSize: readF64(),
            text: readString(),
            scriptId: readString(),
            blockId: readString(),
            input: readString(),
            inputKind: readString() as 'literal' | 'menu' | 'reporter' | '',
            inputType: readU32(),
            inputBlockId: readString(),
            icon: readString()
        });
    }
    return elements;
};
