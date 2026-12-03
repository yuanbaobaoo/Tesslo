// 矢量文档模型：SVG DOM 即数据模型（路径 B，见 spike-vector.md §2/§5）。
//
// 仅在浏览器运行：依赖 DOMParser / XMLSerializer / createElementNS；
// 纯计算部分（矩阵/包围盒/换算）全部走同目录 geometry.ts。
// 结构：根 <svg width=480 height=360 viewBox="0 0 480 360"> + <g id="content">，
// content 的直接子元素即图元（<g> 也算一项，组合用），每项带稳定 data-tesslo-id。

import {t} from '../../../i18n/index.ts';
import {
    applyToBBox,
    bboxIsEmpty,
    bboxSize,
    computeImportTransform,
    computeRotationCenterFromBBox,
    matrixToTransformString,
    multiplyMatrix,
    parseTransformMatrix,
    unionBBox,
    type BBox
} from './geometry.ts';

/**
 * SVG 命名空间（document.ts 内唯一允许的硬编码 URI，抽常量避免散落）。
 */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * XLink 命名空间（旧素材的 xlink:href 清洗用）。
 */
const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink';

/**
 * 图元稳定标识属性名。
 */
export const ITEM_ID_ATTRIBUTE = 'data-tesslo-id';

/**
 * 辅助层标记属性：带该属性的元素是编辑器临时覆盖物，导出时整棵移除。
 */
export const HELPER_ATTRIBUTE = 'data-tesslo-helper';

/**
 * 内容容器组的 id。
 */
export const CONTENT_GROUP_ID = 'content';

/**
 * 画板宽（SVG 语义 480×360，官方 SVG_ART_BOARD_WIDTH）。
 */
export const DOCUMENT_WIDTH = 480;

/**
 * 画板高。
 */
export const DOCUMENT_HEIGHT = 360;

/**
 * 根节点的 viewBox（画板坐标直接使用 480×360，无偏移）。
 */
export const DOCUMENT_VIEW_BOX = '0 0 480 360';

/**
 * 图元 id 前缀（id 形如 `tesslo-12`）。
 */
export const ITEM_ID_PREFIX = 'tesslo';

/**
 * 撤销栈深度（PM-K11 认定 12 步可接受；官方 reducers/undo.js 上限 100）。
 */
export const UNDO_DEPTH_LIMIT = 12;

/**
 * 安全清洗白名单：允许保留的 SVG 元素（局部名，区分大小写）。 拒绝清单（未列出即拒绝）：script、foreignObject、a、iframe、embed、object、
 * audio、video、source、title、desc、metadata、handler， 以及全部 SMIL
 * 动画（animate/animateMotion/animateTransform/set）与 filter 及 fe* 系滤镜原语——官方导出也不产这些，拒绝可显著缩小攻击面。 style
 * 元素刻意保留（Inkscape/Illustrator 导出靠 CSS 上色），但其文本内容过 sanitizeCssText 清洗。
 */
const ALLOWED_ELEMENTS: ReadonlySet<string> = new Set([
    'svg',
    'g',
    'defs',
    'symbol',
    'use',
    'path',
    'rect',
    'circle',
    'ellipse',
    'line',
    'polyline',
    'polygon',
    'text',
    'tspan',
    'style',
    'image',
    'clipPath',
    'mask',
    'marker',
    'pattern',
    'linearGradient',
    'radialGradient',
    'stop'
]);

/**
 * 安全清洗白名单：允许保留的属性（按 localName 匹配）。 style 与 class 刻意保留（对齐官方 DOMPurify 默认行为：带样式的第三方 SVG
 * 才能正常显示），两者值分别过 sanitizeCssText / 仅作选择器引用不执行，脚本注入面由元素与 href 白名单兜住。
 */
const ALLOWED_ATTRIBUTES: ReadonlySet<string> = new Set([
    'id',
    'd',
    'x',
    'y',
    'x1',
    'y1',
    'x2',
    'y2',
    'cx',
    'cy',
    'r',
    'rx',
    'ry',
    'width',
    'height',
    'points',
    'transform',
    'path',
    'offset',
    'fill',
    'fill-opacity',
    'fill-rule',
    'stroke',
    'stroke-width',
    'stroke-linecap',
    'stroke-linejoin',
    'stroke-dasharray',
    'stroke-dashoffset',
    'stroke-miterlimit',
    'stroke-opacity',
    'opacity',
    'color',
    'stop-color',
    'stop-opacity',
    'clip-path',
    'clip-rule',
    'mask',
    'marker-start',
    'marker-mid',
    'marker-end',
    'font-family',
    'font-size',
    'font-weight',
    'font-style',
    'text-anchor',
    'display',
    'preserveAspectRatio',
    'gradientUnits',
    'gradientTransform',
    'spreadMethod',
    'patternUnits',
    'patternContentUnits',
    'patternTransform',
    'markerWidth',
    'markerHeight',
    'refX',
    'refY',
    'orient',
    'version',
    'style',
    'class'
]);

/**
 * 导入时不算图元的根级元素：结构/画材定义与样式表，导入后挂在根上（content 之外）， 导出时随根输出，保证 url(#id) 引用与 CSS 上色不丢。
 */
const NON_ITEM_ROOT_TAGS: ReadonlySet<string> = new Set([
    'defs',
    'title',
    'desc',
    'metadata',
    'style',
    'linearGradient',
    'radialGradient',
    'pattern',
    'clipPath',
    'mask',
    'marker',
    'symbol'
]);

/**
 * 离屏测量画布的样式：摆到视口外但保留布局，getBBox 才有非零结果 （display:none 会让 getBBox 归零，因此不能用隐藏属性）。
 */
const MEASURE_HOST_STYLE =
    'position:fixed;left:-99999px;top:0;width:10px;height:10px;overflow:hidden;';

/**
 * 序列化数字时保留的小数位上限。
 */
const SERIAL_DECIMALS = 4;

/**
 * 内容快照里一并序列化的根级画材定义标签：渐变定义挂在根 `<defs>`（或直接挂根）， 不进 `<g id="content">`；不一起快照的话撤销会留下失效 `url(#id)`
 * 或孤儿定义。
 */
const SNAPSHOT_ROOT_TAGS: ReadonlySet<string> = new Set([
    'defs',
    'linearGradient',
    'radialGradient'
]);

/**
 * 矢量文档：持有根 <svg> 与内容组，提供图元 CRUD、包围盒与快照。 root 默认不挂在页面里；需要测量时自动挪进离屏画布（UI 渲染时可自行挂载 root）。
 */
export class VectorDocument {
    /**
     * 根 <svg>（480×360 语义）。
     */
    readonly root: SVGSVGElement;

    /**
     * 图元容器 <g id="content">。
     */
    readonly content: SVGGElement;

    /**
     * 图元 id 自增计数。
     */
    private _nextItemId = 1;

    /**
     * 离屏测量画布（懒创建）。
     */
    private _measureHost: SVGSVGElement | null = null;

    /**
     * 创建空白文档。
     */
    constructor() {
        this.root = document.createElementNS(SVG_NAMESPACE, 'svg') as SVGSVGElement;
        this.root.setAttribute('width', String(DOCUMENT_WIDTH));
        this.root.setAttribute('height', String(DOCUMENT_HEIGHT));
        this.root.setAttribute('viewBox', DOCUMENT_VIEW_BOX);
        this.content = document.createElementNS(SVG_NAMESPACE, 'g');
        this.content.setAttribute('id', CONTENT_GROUP_ID);
        this.root.appendChild(this.content);
    }

    /**
     * 新增图元：分配 data-tesslo-id 并追加（或插到指定图元前）。
     *
     * @param element - 已创建的 SVG 元素（进入本模型后归文档所有）。
     * @param beforeId - 可选，插到该图元之前；缺省追加到末尾。
     * @returns 分配的图元 id。
     */
    createItem(element: Element, beforeId?: string): string {
        const id = `${ITEM_ID_PREFIX}-${this._nextItemId}`;
        this._nextItemId += 1;
        element.setAttribute(ITEM_ID_ATTRIBUTE, id);
        const anchor = beforeId === undefined ? null : this.getItem(beforeId);
        if (anchor === null) {
            this.content.appendChild(element);
        } else {
            this.content.insertBefore(element, anchor);
        }
        return id;
    }

    /**
     * 按 id 取图元。 顶层直接子层优先（组内同名 id 不干扰顶层语义）；未命中时深度遍历子树， 支持双击进组后登记过的组内子元素（P3b）。
     *
     * @param id - 图元 id。
     * @returns 对应元素；不存在返回 null。
     */
    getItem(id: string): Element | null {
        for (const child of this.content.children) {
            if (child.getAttribute(ITEM_ID_ATTRIBUTE) === id) {
                return child;
            }
        }
        return this.findDeep(id, this.content);
    }

    /**
     * 给已在 content 子树内的元素（如组的子元素）分配图元 id，不改变其 DOM 位置。 双击进组（P3b）时用于把组内子元素纳入选中集寻址。
     *
     * @param element - 待登记元素（须位于 content 子树内）。
     * @returns 分配的图元 id。
     */
    registerItem(element: Element): string {
        const existing = element.getAttribute(ITEM_ID_ATTRIBUTE);
        if (existing !== null) {
            this._bumpItemIdCounter(existing);
            return existing;
        }
        const id = `${ITEM_ID_PREFIX}-${this._nextItemId}`;
        this._nextItemId += 1;
        element.setAttribute(ITEM_ID_ATTRIBUTE, id);
        return id;
    }

    /**
     * 删除图元。
     *
     * @param id - 图元 id。
     * @returns 是否真的删除了元素。
     */
    removeItem(id: string): boolean {
        const item = this.getItem(id);
        if (item === null) {
            return false;
        }
        item.remove();
        return true;
    }

    /**
     * 顶层顺序表（DOM 顺序，画布自下而上）。
     *
     * @returns 图元元素数组。
     */
    items(): Element[] {
        return [...this.content.children];
    }

    /**
     * 顶层 id 顺序表。
     *
     * @returns 图元 id 数组。
     */
    itemIds(): string[] {
        return this.items().map(item => item.getAttribute(ITEM_ID_ATTRIBUTE) ?? '');
    }

    /**
     * 内容整体包围盒（画板坐标）：逐项 getBBox 后按各自 transform 变换再并集。 旋转过的图元取变换后 AABB（spike-1 坑：手柄框必须按变换后 bbox
     * 逐帧重算）。
     *
     * @returns 并集包围盒；无图元时为 null。
     */
    contentBBox(): BBox | null {
        this._ensureRootAttached();
        let union: BBox | null = null;
        for (const item of this.items()) {
            const measurable = item as SVGGraphicsElement;
            if (typeof measurable.getBBox !== 'function') {
                continue;
            }
            const raw = measurable.getBBox();
            const local: BBox = {
                minX: raw.x,
                minY: raw.y,
                maxX: raw.x + raw.width,
                maxY: raw.y + raw.height
            };
            const matrix = parseTransformMatrix(item.getAttribute('transform'));
            union = unionBBox(union, applyToBBox(matrix, local));
        }
        return union;
    }

    /**
     * 内容快照：序列化 `<g id="content">` 与根级渐变定义（撤销栈的存储形态）。 根级定义单独拼接在同一条字符串里，恢复时按标签分流（content 回内容组，
     * defs/linearGradient/radialGradient 回根），保证渐变改色/改类型可撤销。
     *
     * @returns XML 字符串。
     */
    snapshotContent(): string {
        const serializer = new XMLSerializer();
        const parts = [serializer.serializeToString(this.content)];
        for (const child of this.root.children) {
            if (child === this.content || child.hasAttribute(HELPER_ATTRIBUTE)) {
                continue;
            }
            if (SNAPSHOT_ROOT_TAGS.has(child.localName ?? '')) {
                parts.push(serializer.serializeToString(child));
            }
        }
        return parts.join('');
    }

    /**
     * 恢复内容快照：清空 content 后回灌，同时把快照里的根级渐变定义替换回来； data-tesslo-id 随属性还原，计数器同步到已恢复的最大序号，保证新 id 不与旧 id
     * 冲突。
     *
     * @param snapshot - SnapshotContent 的返回值。
     */
    restoreContent(snapshot: string): void {
        const parsed = new DOMParser().parseFromString(
            `<svg xmlns="${SVG_NAMESPACE}">${snapshot}</svg>`,
            'text/xml'
        );
        if (parsed.getElementsByTagName('parsererror').length > 0) {
            throw new Error(t('paint.status.snapshotCorrupt'));
        }
        // 快照是「content 的序列化」（+ 可选的根级定义）的拼接；回灌它的子节点
        // 而不是整棵 g，否则内容组里会嵌套一层同名 g，顶层图元查询全部失效。
        const sourceRoot = parsed.documentElement;
        let contentSource: Element | null = null;
        for (const child of sourceRoot.children) {
            if (child.localName === 'g' && child.getAttribute('id') === CONTENT_GROUP_ID) {
                contentSource = child;
                break;
            }
        }
        if (contentSource === null) {
            // 兼容旧快照（单个 <g>，可能没有 id）：整体当作内容组。
            const first = sourceRoot.firstElementChild;
            contentSource = first !== null && first.localName === 'g' ? first : sourceRoot;
        }
        while (this.content.firstChild !== null) {
            this.content.removeChild(this.content.firstChild);
        }
        for (const child of [...contentSource.childNodes]) {
            this.content.appendChild(document.importNode(child, true));
        }
        // 根级渐变定义：先摘掉当前定义，再回灌快照里的定义（避免 id 重复与残留）。
        for (const child of [...this.root.children]) {
            if (child === this.content || child.hasAttribute(HELPER_ATTRIBUTE)) {
                continue;
            }
            if (SNAPSHOT_ROOT_TAGS.has(child.localName ?? '')) {
                child.remove();
            }
        }
        for (const child of [...sourceRoot.children]) {
            if (child === contentSource) {
                continue;
            }
            if (SNAPSHOT_ROOT_TAGS.has(child.localName ?? '')) {
                this.root.appendChild(document.importNode(child, true));
            }
        }
        this._syncItemIdCounter();
    }

    /**
     * 保证 root 在文档树里：未挂载时挪进离屏测量画布（getBBox 需要布局）。
     */
    private _ensureRootAttached(): void {
        if (!this.root.isConnected) {
            this._ensureMeasureHost().appendChild(this.root);
        }
    }

    /**
     * 懒创建离屏测量画布。
     *
     * @returns 测量画布元素。
     */
    private _ensureMeasureHost(): SVGSVGElement {
        if (this._measureHost === null) {
            const host = document.createElementNS(SVG_NAMESPACE, 'svg') as SVGSVGElement;
            host.setAttribute('style', MEASURE_HOST_STYLE);
            host.setAttribute('aria-hidden', 'true');
            document.body.appendChild(host);
            this._measureHost = host;
        }
        return this._measureHost;
    }

    /**
     * 深度遍历查找已登记 id 的子树元素（getItem 的组内分支，手写递归保持 mock 兼容）。
     *
     * @param id - 图元 id。
     * @param root - 遍历起点（content）。
     * @returns 命中元素或 null。
     */
    private findDeep(id: string, root: Element): Element | null {
        for (const child of root.children) {
            if (child.getAttribute(ITEM_ID_ATTRIBUTE) === id) {
                return child;
            }
            const nested = this.findDeep(id, child);
            if (nested !== null) {
                return nested;
            }
        }
        return null;
    }

    /**
     * 已登记 id 的序号超过计数器时推高计数器（registerItem 复用旧 id 防御）。
     *
     * @param id - 已存在的图元 id。
     */
    private _bumpItemIdCounter(id: string): void {
        const match = id.match(new RegExp(`^${ITEM_ID_PREFIX}-(\\d+)$`));
        if (match !== null) {
            this._nextItemId = Math.max(this._nextItemId, Number(match[1]) + 1);
        }
    }

    /**
     * 扫描现有图元 id，把计数器推到最大序号之后。
     */
    private _syncItemIdCounter(): void {
        const idPattern = new RegExp(`^${ITEM_ID_PREFIX}-(\\d+)$`);
        let max = 0;
        for (const id of this.itemIds()) {
            const match = id.match(idPattern);
            if (match !== null) {
                max = Math.max(max, Number(match[1]));
            }
        }
        this._nextItemId = Math.max(this._nextItemId, max + 1);
    }
}

/**
 * 创建空白矢量文档。
 *
 * @returns 新文档。
 */
export function createVectorDocument(): VectorDocument {
    return new VectorDocument();
}

/**
 * 外链 URL 的匹配片段：协议写明（http:/https:）或协议相对（//）开头的 url(...)。 同文档引用（#id）与 data: 内嵌资源是 SVG 画材的合法形态，不在拒绝之列。
 */
const CSS_EXTERNAL_URL_PATTERN = /url\(\s*(['"]?)\s*(?:https?:|\/\/)[^)]*\1\s*\)/gi;

/**
 * 危险 CSS 片段的拒绝清单：@import 外联样式、expression() 脚本、 -moz-binding XBL 绑定与 javascript: 伪协议（IE 系历史旁路）。
 */
const CSS_DANGEROUS_PATTERNS: ReadonlyArray<RegExp> = [
    /@import\b[^;{]*;?/gi,
    /expression\s*\(/gi,
    /-moz-binding[^;{]*;?/gi,
    /javascript:/gi
];

/**
 * 外链 url(...) 的替换值：SVG paint 语义里 none 等价「取消该引用」， 不会产生渲染黑块或解析错误。
 */
const CSS_EXTERNAL_URL_REPLACEMENT = 'none';

/**
 * 清洗 CSS 文本（<style> 元素内容与 style 属性共用）： 剥离 @import、外链 url(...)、expression(、-moz-binding 与
 * javascript:。
 *
 * 同文档引用（url(#id)）与 data: 内嵌资源保留——渐变/裁剪路径依赖它们。 纯字符串处理（零 DOM），node:test 直接覆盖； 字符串级清洗无法覆盖 CSS
 * 解析级旁路是已知边界（安全声明见 sanitizeSvgString）。
 *
 * @param cssText - 原始 CSS 文本。
 * @returns 清洗后的 CSS 文本。
 */
export function sanitizeCssText(cssText: string): string {
    let result = cssText;
    for (const pattern of CSS_DANGEROUS_PATTERNS) {
        result = result.replace(pattern, '');
    }
    result = result.replace(CSS_EXTERNAL_URL_PATTERN, CSS_EXTERNAL_URL_REPLACEMENT);
    return result;
}

/**
 * 安全清洗 SVG 字符串：等价官方 paper-canvas.jsx:201-214 的命名空间修正， 再加自制白名单过滤（不引入 DOMPurify）。 对齐官方 DOMPurify
 * 默认行为：保留 style/class 属性与 <style> 元素， 但 CSS 文本与 style 属性值统一过 sanitizeCssText 剥离外联与脚本向量。
 *
 * 安全性声明（弱于 DOMPurify）：本清洗按静态白名单逐元素/逐属性过滤， CSS 侧是字符串级清洗（非解析器级），理论存在构造旁路的空间； 脚本注入面由 「拒绝
 * script/foreignObject/a/iframe/object/embed + 拒绝 on* 事件属性 + href 仅允许 #fragment 与 data:」覆盖， 覆盖范围见
 * ALLOWED_ELEMENTS 注释；若出现真实旁路用例，优先按官方引 DOMPurify。
 *
 * @param svgString - 原始 SVG 文本。
 * @returns 清洗后的 SVG 文本；无法解析时抛错。
 */
export function sanitizeSvgString(svgString: string): string {
    // 1. 剥离 svg: 前缀（官方 paper-canvas.jsx:203-206 同款做法）。
    let cleaned = svgString.split(/<\s*svg:/).join('<');
    cleaned = cleaned.split(/<\/\s*svg:/).join('</');
    // 2. 根节点缺 xmlns 时补上（官方 paper-canvas.jsx:207-212 同款做法）。
    const opening = cleaned.match(/<svg[^>]*>/);
    if (opening !== null && !opening[0].includes('xmlns=')) {
        cleaned = cleaned.replace(/<svg/, `<svg xmlns="${SVG_NAMESPACE}"`);
    }
    // 3. 解析并逐节点白名单过滤。
    const parsed = new DOMParser().parseFromString(cleaned, 'text/xml');
    if (parsed.getElementsByTagName('parsererror').length > 0) {
        throw new Error(t('paint.status.svgSanitizeFailed'));
    }
    sanitizeElementTree(parsed.documentElement);
    return new XMLSerializer().serializeToString(parsed.documentElement);
}

/**
 * 递归清洗单个元素子树（sanitizeSvgString 的实现细节）。
 *
 * @param element - 当前元素。
 */
function sanitizeElementTree(element: Element): void {
    // 倒序遍历子节点：移除元素不影响索引。
    for (const child of [...element.children]) {
        if (!ALLOWED_ELEMENTS.has(child.localName ?? '')) {
            child.remove();
            continue;
        }
        sanitizeElementTree(child);
    }
    // <style> 元素的 CSS 文本整体过清洗层（外联与脚本向量剥离）。
    if (element.localName === 'style' && element.textContent !== null) {
        element.textContent = sanitizeCssText(element.textContent);
    }
    for (const attr of [...element.attributes]) {
        // on* 事件属性一律拒绝（双保险：白名单本身也不含它们）。
        if (attr.name.toLowerCase().startsWith('on')) {
            element.removeAttribute(attr.name);
            continue;
        }
        // href/xlink:href 只允许同文档片段与 data:（内嵌位图），外链全部摘除。
        if (attr.localName === 'href') {
            const value = attr.value.trim();
            if (!value.startsWith('#') && !value.startsWith('data:')) {
                element.removeAttributeNS(attr.namespaceURI ?? XLINK_NAMESPACE, attr.localName);
                element.removeAttribute(attr.name);
            }
            continue;
        }
        // style 属性值过同一层 CSS 清洗后再保留。
        if (attr.localName === 'style') {
            element.setAttribute(attr.name, sanitizeCssText(attr.value));
            continue;
        }
        // 其余属性按 localName 白名单匹配，跨命名空间的杂项一律拒绝。
        if (!ALLOWED_ATTRIBUTES.has(attr.localName)) {
            element.removeAttributeNS(attr.namespaceURI ?? '', attr.localName);
            element.removeAttribute(attr.name);
        }
    }
}

/**
 * 导入已有 SVG 造型：清洗 → 解析 → 按旋转中心/viewBox/bitmapResolution 换算 成画板矩阵，平移进画布中心；根级 defs 等结构元素挂到根上（content
 * 之外）。
 *
 * 矩阵口径见 geometry.ts computeImportTransform 的依据注释（渲染端
 * project-skins.ts:185、canvas-renderer.ts:325、webgl-renderer.ts:321 同口径）。
 *
 * @param doc - 目标文档。
 * @param svgString - 造型 SVG 文本。
 * @param rotationCenterX - 造型 rotationCenterX（图片像素单位）。
 * @param rotationCenterY - 造型 rotationCenterY（图片像素单位）。
 * @param bitmapResolution - 位图分辨率（缺省 1）。
 * @returns 新增图元的 id 列表；解析失败抛错。
 */
export function parseSvgIntoDocument(
    doc: VectorDocument,
    svgString: string,
    rotationCenterX?: number,
    rotationCenterY?: number,
    bitmapResolution?: number
): string[] {
    const cleaned = sanitizeSvgString(svgString);
    const parsed = new DOMParser().parseFromString(cleaned, 'text/xml');
    if (parsed.getElementsByTagName('parsererror').length > 0) {
        throw new Error(t('paint.status.svgImportFailed'));
    }
    const sourceRoot = parsed.documentElement;
    if (sourceRoot.localName !== 'svg') {
        throw new Error(t('paint.status.svgRootFailed'));
    }
    // 读取素材 viewBox 原点（官方 paper-canvas.jsx:218-227 的解析口径）。
    const viewBoxParts = sourceRoot.getAttribute('viewBox')?.match(/\S+/g) ?? null;
    const viewBoxX = viewBoxParts === null || viewBoxParts.length < 2 ? 0 : Number(viewBoxParts[0]);
    const viewBoxY = viewBoxParts === null || viewBoxParts.length < 2 ? 0 : Number(viewBoxParts[1]);
    const matrix = computeImportTransform({
        viewBoxX: Number.isNaN(viewBoxX) ? 0 : viewBoxX,
        viewBoxY: Number.isNaN(viewBoxY) ? 0 : viewBoxY,
        rotationCenterX: rotationCenterX ?? 0,
        rotationCenterY: rotationCenterY ?? 0,
        bitmapResolution: bitmapResolution ?? 1
    });
    const addedIds: string[] = [];
    for (const child of [...sourceRoot.children]) {
        if (NON_ITEM_ROOT_TAGS.has(child.localName ?? '')) {
            // 结构/画材定义：原样搬到根上，不占图元名额，导出时随根输出。
            doc.root.appendChild(document.importNode(child, true));
            continue;
        }
        const item = document.importNode(child, true);
        // 导入矩阵作用在图元自身 transform 之前（外层包裹语义）。
        const own = parseTransformMatrix(item.getAttribute('transform'));
        item.setAttribute('transform', matrixToTransformString(multiplyMatrix(matrix, own)));
        addedIds.push(doc.createItem(item));
    }
    return addedIds;
}

/**
 * 导出为独立 SVG 造型：按内容 bbox 计算旋转中心，裁剪 viewBox 到内容尺寸 （官方 update-image-hoc.jsx:118-166 的 exportSVG
 * bounds:'content' + 平移语义）； 空内容特判旋转中心 (0,0)（画板中心语义）。
 * 编辑态属性（data-tesslo-*）与辅助层（data-tesslo-helper）不会出现在产物里。
 *
 * @param doc - 源文档。
 * @returns SVG 文本与旋转中心。
 */
export function exportDocument(doc: VectorDocument): {
    svgString: string;
    rotationCenterX: number;
    rotationCenterY: number;
} {
    const box = doc.contentBBox();
    const [centerX, centerY] = computeRotationCenterFromBBox(box);
    const root = document.createElementNS(SVG_NAMESPACE, 'svg');
    if (box === null || bboxIsEmpty(box)) {
        root.setAttribute('width', String(DOCUMENT_WIDTH));
        root.setAttribute('height', String(DOCUMENT_HEIGHT));
        root.setAttribute('viewBox', DOCUMENT_VIEW_BOX);
        appendRootDefinitions(root, doc);
        appendExportChildren(root, doc);
        return {
            svgString: new XMLSerializer().serializeToString(root),
            rotationCenterX: centerX,
            rotationCenterY: centerY
        };
    }
    const [width, height] = bboxSize(box);
    root.setAttribute('width', formatNumber(width));
    root.setAttribute('height', formatNumber(height));
    root.setAttribute('viewBox', `0 0 ${formatNumber(width)} ${formatNumber(height)}`);
    const translate = document.createElementNS(SVG_NAMESPACE, 'g');
    translate.setAttribute(
        'transform',
        `translate(${formatNumber(-box.minX)} ${formatNumber(-box.minY)})`
    );
    root.appendChild(translate);
    appendRootDefinitions(root, doc);
    appendExportChildren(translate, doc);
    return {
        svgString: new XMLSerializer().serializeToString(root),
        rotationCenterX: centerX,
        rotationCenterY: centerY
    };
}

/**
 * 导出整板 SVG：不按内容 bbox 裁剪，恒为画板 480×360 viewBox。 吸管取色用（矢量模式 PM-K07）：栅格化后画板坐标与像素坐标一比一映射， 取样无需做 bbox
 * 折算。同样剥离编辑态属性与辅助层。
 *
 * @param doc - 源文档。
 * @returns SVG 文本。
 */
export function exportArtboardDocument(doc: VectorDocument): string {
    const root = document.createElementNS(SVG_NAMESPACE, 'svg');
    root.setAttribute('width', String(DOCUMENT_WIDTH));
    root.setAttribute('height', String(DOCUMENT_HEIGHT));
    root.setAttribute('viewBox', DOCUMENT_VIEW_BOX);
    appendRootDefinitions(root, doc);
    appendExportChildren(root, doc);
    return new XMLSerializer().serializeToString(root);
}

/**
 * 把根级画材定义（defs 与直接挂在根上的渐变）克隆进导出根。 图元的 `fill="url(#id)"` 依赖这些定义，漏掉会让导出的渐变退化为黑/无填充。
 *
 * @param container - 导出根 <svg>。
 * @param doc - 源文档。
 */
function appendRootDefinitions(container: Element, doc: VectorDocument): void {
    for (const child of doc.root.children) {
        if (child === doc.content || child.hasAttribute(HELPER_ATTRIBUTE)) {
            continue;
        }
        if (!SNAPSHOT_ROOT_TAGS.has(child.localName ?? '')) {
            continue;
        }
        const clone = document.importNode(child, true) as Element;
        stripEditorState(clone);
        container.appendChild(clone);
    }
}

/**
 * 把根级画材定义与内容克隆（剥离编辑态属性、移除辅助层）追加到导出容器。
 *
 * @param container - 导出根或平移包装组。
 * @param doc - 源文档。
 */
function appendExportChildren(container: Element, doc: VectorDocument): void {
    for (const item of doc.items()) {
        if (item.hasAttribute(HELPER_ATTRIBUTE)) {
            // 辅助层（编辑器临时覆盖物）不进产物。
            continue;
        }
        const clone = document.importNode(item, true) as Element;
        stripEditorState(clone);
        container.appendChild(clone);
    }
}

/**
 * 剥离单个克隆子树的编辑态：移除内嵌的 data-tesslo-helper 辅助层与 data-tesslo-* 属性。
 *
 * @param subtree - 克隆出的子树根。
 */
function stripEditorState(subtree: Element): void {
    for (const helper of [...subtree.querySelectorAll(`[${HELPER_ATTRIBUTE}]`)]) {
        helper.remove();
    }
    for (const target of [subtree, ...subtree.querySelectorAll('*')]) {
        for (const attr of [...target.attributes]) {
            if (attr.name.startsWith('data-tesslo-')) {
                target.removeAttribute(attr.name);
            }
        }
    }
}

/**
 * 数字格式化（导出属性用）。
 *
 * @param value - 数值。
 * @returns 紧凑数字字符串。
 */
function formatNumber(value: number): string {
    const fixed = value.toFixed(SERIAL_DECIMALS).replace(/\.?0+$/, '');
    return fixed === '-0' ? '0' : fixed;
}

/**
 * 撤销栈：快照即序列化字符串（`snapshotContent()` 的产物）， 语义对拍官方 reducers/undo.js 的 stack+pointer 模型（快照栈含当前态）。
 */
export class UndoStack {
    /**
     * 快照栈（含当前态）。
     */
    private _stack: string[] = [];

    /**
     * 当前态指针。
     */
    private _pointer = -1;

    /**
     * 上一次 push 的合并键（相同键的连续 push 合并为一次）。
     */
    private _lastMergeKey: string | null = null;

    /**
     * 栈深上限。
     */
    private readonly _depth: number;

    /**
     * 创建撤销栈。
     *
     * @param depth - 深度上限（默认 12）。
     */
    constructor(depth = UNDO_DEPTH_LIMIT) {
        this._depth = Math.max(1, depth);
    }

    /**
     * 是否可撤销。
     */
    get canUndo(): boolean {
        return this._pointer > 0;
    }

    /**
     * 是否可重做。
     */
    get canRedo(): boolean {
        return this._pointer < this._stack.length - 1;
    }

    /**
     * 当前栈中快照数。
     */
    get size(): number {
        return this._stack.length;
    }

    /**
     * 推入快照：截断 redo 尾巴后追加；超出深度丢最旧； 相同 mergeKey 的连续 push 替换栈顶（拖拽过程合并成一步）。
     *
     * @param snapshot - 序列化字符串。
     * @param mergeKey - 可选合并键；跨过 undo/redo 后失效。
     */
    push(snapshot: string, mergeKey?: string): void {
        if (mergeKey !== undefined && mergeKey === this._lastMergeKey && this._pointer >= 0) {
            this._stack[this._pointer] = snapshot;
            return;
        }
        this._stack = this._stack.slice(0, this._pointer + 1);
        this._stack.push(snapshot);
        const overflow = this._stack.length - this._depth;
        if (overflow > 0) {
            this._stack = this._stack.slice(overflow);
        }
        this._pointer = this._stack.length - 1;
        this._lastMergeKey = mergeKey ?? null;
    }

    /**
     * 撤销：指针回退一格并返回需要恢复的快照。
     *
     * @returns 待恢复快照；无可撤销返回 null。
     */
    undo(): string | null {
        if (!this.canUndo) {
            return null;
        }
        this._pointer -= 1;
        this._lastMergeKey = null;
        return this._stack[this._pointer] ?? null;
    }

    /**
     * 重做：指针前进一格并返回需要恢复的快照。
     *
     * @returns 待恢复快照；无可重做返回 null。
     */
    redo(): string | null {
        if (!this.canRedo) {
            return null;
        }
        this._pointer += 1;
        this._lastMergeKey = null;
        return this._stack[this._pointer] ?? null;
    }

    /**
     * 清空（切格式/切造型时调用，对齐官方 paper-canvas.jsx:138-145 clearUndo）。
     */
    clear(): void {
        this._stack = [];
        this._pointer = -1;
        this._lastMergeKey = null;
    }
}

/**
 * 选中集：顶层图元 id 的集合（shift 加选用 toggle，框选用 replace）。
 */
export class Selection {
    /**
     * 选中的图元 id。
     */
    private _ids: Set<string> = new Set();

    /**
     * 变更监听器（工具激活时订阅，用于选中集被外部改动后刷新叠加物）。
     */
    private _listeners: Array<() => void> = [];

    /**
     * 选中数量。
     */
    get size(): number {
        return this._ids.size;
    }

    /**
     * 是否为空。
     */
    get isEmpty(): boolean {
        return this._ids.size === 0;
    }

    /**
     * 选中 id 列表（按加入顺序）。
     *
     * @returns Id 数组。
     */
    ids(): string[] {
        return [...this._ids];
    }

    /**
     * 是否选中。
     *
     * @param id - 图元 id。
     * @returns 选中为真。
     */
    has(id: string): boolean {
        return this._ids.has(id);
    }

    /**
     * 加入选中。
     *
     * @param id - 图元 id。
     */
    add(id: string): void {
        this._ids.add(id);
        this._notify();
    }

    /**
     * 移出选中。
     *
     * @param id - 图元 id。
     */
    remove(id: string): void {
        this._ids.delete(id);
        this._notify();
    }

    /**
     * 切换选中（shift 点选语义）。
     *
     * @param id - 图元 id。
     * @returns 切换后是否处于选中态。
     */
    toggle(id: string): boolean {
        if (this._ids.has(id)) {
            this._ids.delete(id);
            this._notify();
            return false;
        }
        this._ids.add(id);
        this._notify();
        return true;
    }

    /**
     * 整体替换（框选/单选语义）。
     *
     * @param ids - 新的选中集合。
     */
    replace(ids: readonly string[]): void {
        this._ids = new Set(ids);
        this._notify();
    }

    /**
     * 清空（点空白、删图元、undo 后调用）。
     */
    clear(): void {
        this._ids.clear();
        this._notify();
    }

    /**
     * 订阅选中集变更（任何增删/替换/清空都会触发）。 工具在 activate 时订阅、deactivate 时退订，用于刷新手柄等叠加物。
     *
     * @param listener - 无参回调。
     * @returns 退订函数。
     */
    onChange(listener: () => void): () => void {
        this._listeners.push(listener);
        return () => {
            this._listeners = this._listeners.filter(item => item !== listener);
        };
    }

    /**
     * 广播变更（私有：所有变更方法的统一出口）。
     */
    private _notify(): void {
        for (const listener of [...this._listeners]) {
            listener();
        }
    }
}
