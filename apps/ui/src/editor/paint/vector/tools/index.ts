// 矢量工具注册表：9 个工具按真机 27 图与官方 paint-editor.jsx 矢量工具表的顺序排列
// （选择/变形/画笔/橡皮/填充/文本/线段/圆/矩形），两列工具条直接按数组序渲染。
//
// 扩展方式（P2/P3/P4/P6）：新建 tools/<id>-tool.ts 实现 VectorTool 接口
// （rect-tool.ts 是样板），然后把下方注册表对应占位行替换为真实现导入。

import {rectTool} from './rect-tool.ts';
import {brushTool} from './brush-tool.ts';
import {eraserTool} from './eraser-tool.ts';
import {fillTool} from './fill-tool.ts';
import {lineTool} from './line-tool.ts';
import {ovalTool} from './oval-tool.ts';
import {reshapeTool} from './reshape-tool.ts';
import {selectTool} from './select-tool.ts';
import {textTool} from './text-tool.ts';
import type {VectorTool, VectorToolId} from './types.ts';

export type {
    VectorKeyEvent,
    VectorPointerEvent,
    VectorTool,
    VectorToolContext,
    VectorToolId
} from './types.ts';
export {normalizeRectDrag, RectDragSession, VECTOR_RECT_MIN_SIZE} from './rect-tool.ts';

/**
 * 矢量工具注册表（按真机 27 图顺序；两列网格行优先排布：选择|变形、画笔|橡皮、填充|文本、线段|圆、矩形）。
 */
export const VECTOR_TOOLS: ReadonlyArray<VectorTool> = [
    selectTool,
    reshapeTool,
    brushTool,
    eraserTool,
    fillTool,
    textTool,
    lineTool,
    ovalTool,
    rectTool
];

/**
 * 按 id 取工具；未知 id 返回 null（防御坏状态，不静默退到别的工具）。
 *
 * @param id - 工具 id。
 * @returns 工具实例或 null。
 */
export function vectorToolOf(id: VectorToolId): VectorTool | null {
    return VECTOR_TOOLS.find(tool => tool.id === id) ?? null;
}
