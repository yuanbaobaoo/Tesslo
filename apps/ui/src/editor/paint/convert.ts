// 位图↔矢量转换（P5）：转换 apply 载荷构造、旋转中心折算与位图 SVG 包装的纯函数。
//
// master 对拍：scratch-paint helper/bitmap.js 的 convertToBitmap / convertToVector
// 是编辑器内换格式；本实现按任务书改为「换素材」语义（replace 载荷），由
// EditorView 的 replace 分支落库（换 md5ext、写 dataFormat/bitmapResolution/中心）。
// 依赖 DOM 的栅格化与 base64 之外的编码在 rasterize.ts；本文件零 DOM，node:test 可直跑。

import type {PaintApplyPayload} from './paint-engine.ts';

/**
 * 矢量栅格化为位图时的倍数（master 位图画板 960x720 = 480x360 × bitmapResolution 2）。
 */
export const BITMAP_RASTER_SCALE = 2;

/**
 * 位图素材的 bitmapResolution（master 位图造型恒 2）。
 */
export const BITMAP_RESOLUTION = 2;

/**
 * 矢量素材的 bitmapResolution（位图包图转换后恒 1）。
 */
export const VECTOR_BITMAP_RESOLUTION = 1;

/**
 * 矢量画板逻辑宽（与 vector/document.ts 的 DOCUMENT_WIDTH 同值；本地常量避免本模块引入 DOM 模块）。
 */
export const CONVERT_ARTBOARD_WIDTH = 480;

/**
 * 矢量画板逻辑高。
 */
export const CONVERT_ARTBOARD_HEIGHT = 360;

/**
 * 位图 data: URI 的 MIME（包图 <image> 固定 PNG）。
 */
const PNG_DATA_URI_MIME = 'data:image/png;base64,';

/**
 * 矢量→位图转换的载荷输入。
 */
export interface BitmapConvertInput {
    /**
     * 2x 栅格化出的 PNG 字节（960x720）。
     */
    bytes: ArrayBuffer;
    /**
     * 矢量会话旋转中心 X（画板坐标；载荷按 ×2 折算成素材像素）。
     */
    rotationCenterX: number;
    /**
     * 矢量会话旋转中心 Y（画板坐标）。
     */
    rotationCenterY: number;
}

/**
 * 位图→矢量转换的载荷输入。
 */
export interface VectorConvertInput {
    /**
     * 包好的 SVG 文本（480x360 画板内嵌 PNG data:，wrapBitmapAsSvg 产物）。
     */
    svg: string;
    /**
     * 位图会话旋转中心 X（画板坐标；包图覆盖整画板，中心原样作为素材像素中心）。
     */
    rotationCenterX: number;
    /**
     * 位图会话旋转中心 Y（画板坐标）。
     */
    rotationCenterY: number;
}

/**
 * 按倍数折算旋转中心（矢量→位图 ×2：画板坐标 → 2x 素材像素）。
 *
 * @param x - 原中心 X。
 * @param y - 原中心 Y。
 * @param factor - 折算倍数。
 * @returns 折算后的中心。
 */
export function scaleRotationCenterPoint(
    x: number,
    y: number,
    factor: number
): {x: number; y: number} {
    return {x: x * factor, y: y * factor};
}

/**
 * 构造矢量→位图的 apply 载荷：replace 换素材、PNG 960x720、bitmapResolution 2、中心 ×2。
 *
 * @param input - 载荷输入。
 * @returns 直接可 emit 的 apply 载荷。
 */
export function buildBitmapConvertPayload(input: BitmapConvertInput): PaintApplyPayload {
    const center = scaleRotationCenterPoint(
        input.rotationCenterX,
        input.rotationCenterY,
        BITMAP_RASTER_SCALE
    );
    return {
        bytes: input.bytes,
        format: 'bitmap',
        replace: true,
        bitmapResolution: BITMAP_RESOLUTION,
        rotationCenterX: center.x,
        rotationCenterY: center.y
    };
}

/**
 * 把位图 PNG 包成覆盖整画板的 SVG（master convertToVector 的「位图包图」形态，不做描摹）。 画板尺寸 480x360、image 铺满；重导入按
 * rotationCenter 对位后与原位图逐像素重合。
 *
 * @param base64 - PNG 字节的 base64 文本（不含 data: 前缀）。
 * @param width - 位图像素宽（画板逻辑单位）。
 * @param height - 位图像素高。
 * @returns 独立 SVG 文本。
 */
export function wrapBitmapAsSvg(base64: string, width: number, height: number): string {
    const root = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`;
    const image = `<image width="${width}" height="${height}" href="${PNG_DATA_URI_MIME}${base64}"/>`;
    return `${root}${image}</svg>`;
}

/**
 * 空白位图转矢量的空 SVG（master getTrimmedRaster 对空白返回 null、不插图元的同语义）。
 *
 * @returns 480x360 空根 SVG 文本。
 */
export function buildEmptyVectorSvg(): string {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${CONVERT_ARTBOARD_WIDTH}" height="${CONVERT_ARTBOARD_HEIGHT}" viewBox="0 0 ${CONVERT_ARTBOARD_WIDTH} ${CONVERT_ARTBOARD_HEIGHT}"/>`;
}

/**
 * 构造位图→矢量的 apply 载荷：replace 换素材、svg 包图、bitmapResolution 1、中心原值。
 *
 * @param input - 载荷输入。
 * @returns 直接可 emit 的 apply 载荷。
 */
export function buildVectorConvertPayload(input: VectorConvertInput): PaintApplyPayload {
    return {
        bytes: new ArrayBuffer(0),
        format: 'vector',
        svg: input.svg,
        replace: true,
        bitmapResolution: VECTOR_BITMAP_RESOLUTION,
        rotationCenterX: input.rotationCenterX,
        rotationCenterY: input.rotationCenterY
    };
}

/**
 * 把 PNG 字节编码成 base64 文本（不含 data: 前缀；分块 btoa 避免超长参数栈溢出）。
 *
 * @param bytes - PNG 字节。
 * @returns Base64 文本。
 */
export function encodeBytesToBase64(bytes: ArrayBuffer): string {
    const view = new Uint8Array(bytes);
    // 0x8000 是 btoa 入参的安全分块（官方 String.fromCharCode 展开限制经验值）。
    const CHUNK_SIZE = 0x8000;
    let binary = '';
    for (let start = 0; start < view.length; start += CHUNK_SIZE) {
        const chunk = view.subarray(start, start + CHUNK_SIZE);
        binary += String.fromCharCode(...chunk);
    }
    return btoa(binary);
}
