// 块 ID → 代码行：运行高亮联动的基础（C3）。
//
// 生成物在每条语句上方保留 `// <块 ID> <中文说明>`，这里把它解析成
// 行号映射。行号从 1 开始，与编辑器的行号一致。

import type {EmittedFile} from './emit-ts.ts';

/** 一个文件的块 ID → 行号。 */
export type LineMap = ReadonlyMap<string, number>;

/** 块 ID 注释：`// <id> <说明>`；`TODO` 不是块 ID。 */
const BLOCK_COMMENT = /^\s*\/\/ ([A-Za-z0-9_@|.[\]-]+) /;

/**
 * 从一个生成文件里解析块 ID → 行号。
 *
 * @param file - 生成文件。
 * @returns 映射（块 ID → 1 基行号）。
 */
export const lineMapOf = (file: EmittedFile): LineMap => {
    const map = new Map<string, number>();
    const lines = file.text.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
        const match = BLOCK_COMMENT.exec(lines[index] ?? '');
        const id = match?.[1];
        if (id === undefined || id === 'TODO') {
            continue;
        }
        map.set(id, index + 1);
    }
    return map;
};

/**
 * 批量解析多个文件的映射。
 *
 * @param files - 生成文件。
 * @returns 文件名 → 映射。
 */
export const lineMapsOf = (files: readonly EmittedFile[]): ReadonlyMap<string, LineMap> =>
    new Map(files.map(file => [file.name, lineMapOf(file)]));
