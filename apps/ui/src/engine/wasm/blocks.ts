// 积木布局显示列表的解码（与 `packages/blocks` 的 `Element` 对应）。
//
// 布局（小端）：
// ```text
// u32 count
// 每条：u32 kind(0 积木 / 1 文本 / 2 槽位 / 3 尾部连接 / 4 嘴部连接 / 5 开放 C 收尾
//       / 6 else 行 / 7 图片字段)
//       + f64 x / y / w / h + u32 fill + u32 textColor + f64 fontSize + str text
//       + str scriptId + str blockId + str input + str inputKind
//       + u32 inputType + str inputBlockId + str icon
//       + str shape + u32 cavityCount + (f64 x/y/w/h + u32 flags) × cavityCount
// ```
//
// kind 的取值与 `core/src/abi/encode.rs` 的 `encode_block_element()` 一一对应；
// 出现表里没有的取值说明 wasm 与前端不同版，直接报错，不静默降级成积木本体。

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
        | 'else-row'
        | 'image-field';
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
     * 文本；图片字段元素存的是图片 id（上游 `field_image` 的 `src` 文件名）。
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
     * 槽位类型：literal 字面量输入 / colour 颜色槽 / menu 菜单影子块 / reporter 报告器 / dropdown 字段型下拉 / getter 纯文字
     * getter。
     */
    readonly inputKind: 'literal' | 'colour' | 'menu' | 'reporter' | 'dropdown' | 'getter' | '';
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
    /**
     * 积木轮廓形状名；非积木本体元素为空串。
     */
    readonly shape: BlockShapeName | '';
    /**
     * C 形块的内腔几何（shape = "c" 时有值）。
     */
    readonly cavities: readonly BlockCavity[];
}

/**
 * 积木轮廓形状名（与 `editor/block-shape.ts` 的 `BlockShape` 一一对应）。
 */
export type BlockShapeName =
    | 'stack'
    | 'stack-end'
    | 'hat'
    | 'bowler-hat'
    | 'c'
    | 'c-end'
    | 'c-head'
    | 'c-open-foot'
    | 'reporter'
    | 'boolean';

/**
 * C 形块的内腔几何。
 */
export interface BlockCavity {
    /**
     * 内腔左缘 X（块左缘 + 竖梁宽）。
     */
    readonly x: number;
    /**
     * 内腔顶 Y。
     */
    readonly y: number;
    /**
     * 内腔宽。
     */
    readonly w: number;
    /**
     * 内腔高。
     */
    readonly h: number;
    /**
     * 内腔下沿是否挖嘴部凹口。
     */
    readonly bottomNotch: boolean;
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
 * 显示列表的元素类别（与 `core/src/abi/encode.rs` 的编码顺序一致）。
 */
const ELEMENT_KINDS = [
    'block',
    'text',
    'slot',
    'next-connector',
    'substack-connector',
    'c-open-foot',
    'else-row',
    'image-field'
] as const;

/**
 * 解码积木显示列表。
 *
 * @param bytes - 字节。
 * @returns 元素列表。
 */
export function decodeBlockLayout(bytes: Uint8Array): BlockElement[] {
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
    const readCavities = (): BlockCavity[] => {
        const total = readU32();
        const cavities: BlockCavity[] = [];
        for (let index = 0; index < total; index += 1) {
            cavities.push({
                x: readF64(),
                y: readF64(),
                w: readF64(),
                h: readF64(),
                bottomNotch: readU32() !== 0
            });
        }
        return cavities;
    };
    const count = readU32();
    const elements: BlockElement[] = [];
    for (let index = 0; index < count; index += 1) {
        const code = readU32();
        const kind = ELEMENT_KINDS[code];
        if (kind === undefined) {
            // wasm 与前端不同版：宁可报错也不要静默降级成积木本体（几何会错）。
            throw new BlockLayoutError(`积木列表出现未知的元素类别（kind = ${code}）`);
        }
        elements.push({
            kind,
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
            inputKind: readString() as
                | 'literal'
                | 'colour'
                | 'menu'
                | 'reporter'
                | 'dropdown'
                | 'getter'
                | '',
            inputType: readU32(),
            inputBlockId: readString(),
            icon: readString(),
            shape: readString() as BlockShapeName | '',
            cavities: readCavities()
        });
    }
    return elements;
}

/**
 * 输入槽的 check 登记表条目（声明了 `check: 'Boolean'` 的输入槽）。
 */
export interface BlockInputCheck {
    /**
     * 积木 opcode。
     */
    readonly opcode: string;
    /**
     * 输入槽名。
     */
    readonly input: string;
}

/**
 * 调色板影子块登记表条目（上游 toolbox 给输入槽配的默认影子）。
 */
export interface BlockToolboxShadow {
    /**
     * 宿主积木 opcode。
     */
    readonly opcode: string;
    /**
     * 输入槽名。
     */
    readonly input: string;
    /**
     * 影子块 opcode（上游 toolbox 的 `<shadow type="…">`）。
     */
    readonly shadow: string;
    /**
     * 影子块里的默认文本（字段值）。
     */
    readonly text: string;
}

/**
 * 解码 JSON 登记表（UTF-8 字节 → 对象数组）。
 *
 * 载荷非法时返回空数组：登记表只影响空槽外形与调色板默认影子， 拿不到时按「没有 Boolean 检查 / 没有默认影子」处理，不让积木画不出来。
 *
 * @param bytes - UTF-8 字节。
 * @returns 解析出的条目。
 */
function decodeJsonRecords(bytes: Uint8Array): Record<string, unknown>[] {
    if (bytes.length === 0) {
        return [];
    }
    try {
        const value = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
        if (!Array.isArray(value)) {
            return [];
        }
        const records: Record<string, unknown>[] = [];
        for (const item of value) {
            if (typeof item === 'object' && item !== null) {
                records.push(item as Record<string, unknown>);
            }
        }
        return records;
    } catch {
        return [];
    }
}

/**
 * 解码输入槽 check 登记表（`tesslo_blocks_input_checks*` 的 JSON 载荷）。
 *
 * @param bytes - UTF-8 字节。
 * @returns 登记表条目。
 */
export function decodeBlockInputChecks(bytes: Uint8Array): readonly BlockInputCheck[] {
    const checks: BlockInputCheck[] = [];
    for (const record of decodeJsonRecords(bytes)) {
        const opcode = record['opcode'];
        const input = record['input'];
        if (typeof opcode === 'string' && typeof input === 'string') {
            checks.push({opcode, input});
        }
    }
    return checks;
}

/**
 * 解码调色板影子块登记表（`tesslo_blocks_toolbox_shadows*` 的 JSON 载荷）。
 *
 * @param bytes - UTF-8 字节。
 * @returns 登记表条目。
 */
export function decodeBlockToolboxShadows(bytes: Uint8Array): readonly BlockToolboxShadow[] {
    const shadows: BlockToolboxShadow[] = [];
    for (const record of decodeJsonRecords(bytes)) {
        const opcode = record['opcode'];
        const input = record['input'];
        const shadow = record['shadow'];
        const text = record['text'];
        if (
            typeof opcode === 'string' &&
            typeof input === 'string' &&
            typeof shadow === 'string' &&
            typeof text === 'string'
        ) {
            shadows.push({opcode, input, shadow, text});
        }
    }
    return shadows;
}
