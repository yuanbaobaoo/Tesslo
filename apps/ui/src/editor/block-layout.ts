// 积木布局的两趟自举：先不带宽度表排一遍拿到要显示的文本，用浏览器实测的
// advance 宽填表，再排第二遍得到最终几何。
//
// 上游 `dom.getTextWidth()` 是逐字段实测的；本仓的布局在 Rust 侧一次排完，
// 所以得先知道「会量哪些文本」—— 第一趟排出来的显示元素已经带齐全部文本，
// 由此收集即可，不必在前端复刻 Rust 的槽顺序与文案映射。

import type {BlockElement} from '../engine/index.ts';

import {measureTextWidth} from './text-metrics.ts';

/**
 * 带实测文字宽度排一遍积木。
 *
 * @param layout - 布局函数；传入实测宽度表就用真实宽度排版，不传则按估算
 * @param measure - 文本宽度量测函数；缺省用 canvas 实测，测试可替换
 * @returns 显示元素
 */
export function layoutWithTextMetrics(
    layout: (metrics?: Readonly<Record<string, number>>) => readonly BlockElement[],
    measure: (text: string) => number = measureTextWidth
): readonly BlockElement[] {
    const first = layout();
    const texts = new Set<string>();
    for (const element of first) {
        // 图片字段元素的 text 是资源 id（上游 field_image 的 src 文件名），
        // 不是显示文本，不进宽度表。
        if (element.kind === 'image-field' || element.text === '') {
            continue;
        }
        texts.add(element.text);
    }
    if (texts.size === 0) {
        return first;
    }
    const metrics: Record<string, number> = {};
    for (const text of texts) {
        metrics[text] = measure(text);
    }
    try {
        return layout(metrics);
    } catch {
        // 第二趟失败就退回第一趟：第一趟的宽度是估算值，积木仍能显示；
        // 让布局失败把整片积木抹掉比宽度不准更糟。
        return first;
    }
}

/**
 * 把一个显示元素整体平移（拖拽跟手用）。
 *
 * `cavities` 存的是**绝对**工作区坐标（Rust 布局里内腔左缘 = 块左缘 + 竖梁宽）， 所以平移必须连内腔一起搬；只搬 `x`/`y` 会让 C 形块的外框与内腔脱开，
 * 轮廓路径自相交后整块塌成细线。
 *
 * @param element - 显示元素。
 * @param dx - X 方向位移。
 * @param dy - Y 方向位移。
 * @returns 平移后的元素；位移为 0 时原样返回。
 */
export function translateBlockElement<T extends BlockElement>(
    element: T,
    dx: number,
    dy: number
): T {
    if (dx === 0 && dy === 0) {
        return element;
    }
    return {
        ...element,
        x: element.x + dx,
        y: element.y + dy,
        cavities: element.cavities.map(cavity => ({
            ...cavity,
            x: cavity.x + dx,
            y: cavity.y + dy
        }))
    };
}
