// 文本度量：与上游 zelos 渲染器同口径的 advance 宽。
//
// 宽度走 canvas `measureText` 的 advance 宽。上游 `core/utils/dom.ts` 的
// `getTextWidth()` 是从**渲染元素**读 `getComputedStyle`（master CSS 胜出后的
// `.blocklyText`：字重 500、字号 12pt = 16px）再交给 canvas，不硬编码字体串。
// 本仓同样不硬编码：`--t-font-family` 带 `PingFang SC` / `HarmonyOS Sans SC`
// 等中文兜底字体，写死上游字体族会让中文宽度算错。

/**
 * 隐藏测量元素的样式：与积木文字同款（字重 500、字号 16px），字体族走 `--t-font-family` 令牌。
 */
const MEASURE_STYLE = 'position:absolute;left:-9999px;top:0;visibility:hidden;white-space:nowrap;';

let _canvasContext: CanvasRenderingContext2D | null = null;
let _measureElement: HTMLElement | null = null;
const _widthCache = new Map<string, number>();

if (typeof document !== 'undefined' && document.fonts !== undefined) {
    document.fonts.ready.then(() => {
        // 字体就绪前测出的宽度可能来自回退字体，就绪后清掉让它重新测。
        _widthCache.clear();
    });
}

/**
 * 取与积木文字同款的测量元素（读它的计算样式就是实际渲染用的字体）。
 *
 * @returns 测量元素；浏览器外（Node 测试）返回 null
 */
function measureElement(): HTMLElement | null {
    if (typeof document === 'undefined') {
        return null;
    }
    if (_measureElement === null) {
        const element = document.createElement('span');
        element.style.cssText = MEASURE_STYLE;
        element.style.fontFamily = 'var(--t-font-family)';
        element.style.fontWeight = '500';
        element.style.fontSize = '16px';
        document.body.appendChild(element);
        _measureElement = element;
    }
    return _measureElement;
}

/**
 * 取一段文本的 advance 宽（浏览器实测）。
 *
 * @param text - 待量文本
 * @returns Advance 宽；与积木布局同一单位（上游 CSS px 1:1）
 */
export function measureTextWidth(text: string): number {
    const cached = _widthCache.get(text);
    if (cached !== undefined) {
        return cached;
    }
    const element = measureElement();
    if (element === null) {
        return 0;
    }
    if (_canvasContext === null) {
        const canvas = document.createElement('canvas');
        canvas.className = 'blocklyComputeCanvas';
        // 必须移出文档流：画布默认 300×150 且是 inline 盒，留在流内会排在 #app 之后
        // 把文档撑高，整页因此能上下滑动、底部露出 body 底色。
        canvas.style.cssText = MEASURE_STYLE;
        document.body.appendChild(canvas);
        _canvasContext = canvas.getContext('2d');
    }
    if (_canvasContext === null) {
        return 0;
    }
    const style = getComputedStyle(element);
    _canvasContext.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const width = _canvasContext.measureText(text).width;
    _widthCache.set(text, width);
    return width;
}
