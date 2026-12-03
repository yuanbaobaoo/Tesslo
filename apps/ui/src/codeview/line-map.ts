// 行号 ↔ 块 ID 双向映射：运行高亮（glowBlock → 行）与后续 C3 回填的基础。
//
// 口径：
// - 锚点注释行 `// @b:<编码 ID>` 本身就是该块的映射行（每个块恰好一行）；
// - 语句行回映射到「最近一个在其上方的锚点」的块（结构性行 `}` / `else {`
//   也算它所属的块）；空行与尚未出现锚点的行不映射；
// - 锚点 ID 用 encodeURIComponent 编码（官方 ID 可能含 `| @ + /`），读取时解码。

/**
 * 双向映射结果。
 */
export interface CodeLineMap {
    /**
     * 行号 → 块 ID（1 基行号；空行 / 头部行不在表里）。
     */
    readonly lineToBlock: ReadonlyMap<number, string>;
    /**
     * 块 ID → 行号（锚点行；每个块最多一条）。
     */
    readonly blockToLine: ReadonlyMap<string, number>;
}

/**
 * 锚点注释：`// @b:<编码 ID>`，行内提示跟在空格后（不参与解析）。
 */
const ANCHOR_PATTERN = /^\s*\/\/\s@b:(\S+)/;

/**
 * 从生成文本建双向映射。
 *
 * @param text - Emit-ts.ts 的输出文本。
 * @returns 双向映射。
 */
export function buildLineMap(text: string): CodeLineMap {
    const lineToBlock = new Map<number, string>();
    const blockToLine = new Map<string, number>();
    let currentBlock: string | null = null;
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] ?? '';
        const match = ANCHOR_PATTERN.exec(line);
        if (match !== null) {
            const decoded = decodeAnchorId(match[1] ?? '');
            if (decoded !== '' && !blockToLine.has(decoded)) {
                blockToLine.set(decoded, index + 1);
            }
            currentBlock = decoded === '' ? currentBlock : decoded;
            lineToBlock.set(index + 1, currentBlock ?? '');
            continue;
        }
        // 空行不进行映射；有内容的行归属最近的锚点块。
        if (line.trim() !== '' && currentBlock !== null) {
            lineToBlock.set(index + 1, currentBlock);
        }
    }
    return {lineToBlock, blockToLine};
}

/**
 * 解码锚点里的块 ID；解码失败原样返回（宁可错映射也不崩面板）。
 *
 * @param encoded - 编码后的 ID。
 * @returns 原始块 ID。
 */
export function decodeAnchorId(encoded: string): string {
    try {
        return decodeURIComponent(encoded);
    } catch {
        return encoded;
    }
}

/**
 * 给定 glowBlock 集合求高亮行号集合。
 *
 * @param lineMap - 双向映射。
 * @param blockIds - 发光的块 ID。
 * @returns 1 基行号集合。
 */
export function glowLines(
    lineMap: CodeLineMap,
    blockIds: ReadonlySet<string>
): ReadonlySet<number> {
    const lines = new Set<number>();
    for (const blockId of blockIds) {
        const line = lineMap.blockToLine.get(blockId);
        if (line !== undefined) {
            lines.add(line);
        }
    }
    return lines;
}
