// 位图↔矢量转换的栅格化辅助（P5）：SVG 文本 → 画布 / PNG 字节 / ImageData。
//
// 走浏览器解码（Image + data: URI）而不是 wasm resvg：与 normalizeToPng 的
// 非 player 分支同链路，文本图元不会被无 text 特性的 resvg 丢掉。
// 仅浏览器可用；纯数据构造在 convert.ts。

import {t} from '../../i18n/index.ts';

/**
 * SVG data: URI 前缀（utf8 载荷；# 号需 encodeURIComponent，master bitmap.js 同款）。
 */
const SVG_DATA_URI_PREFIX = 'data:image/svg+xml;utf8,';

/**
 * PNG 导出 MIME（canvas.toBlob 固定参数）。
 */
const PNG_BLOB_MIME = 'image/png';

/**
 * 栅格化产物（PNG 字节与像素尺寸一起返回，转换载荷与本地重导入共用一次解码）。
 */
export interface RasterizedPng {
    /**
     * PNG 字节。
     */
    bytes: ArrayBuffer;
    /**
     * 像素宽。
     */
    width: number;
    /**
     * 像素高。
     */
    height: number;
}

/**
 * 解码 SVG 文本为 HTMLImageElement（data: URI，等待 load）。
 *
 * @param svgText - SVG 文本（根节点需带 width/height，exportDocument 产物满足）。
 * @returns 图片元素；解码失败为 null。
 */
export async function decodeSvgImage(svgText: string): Promise<HTMLImageElement | null> {
    const image = new Image();
    try {
        await new Promise<void>((resolve, reject) => {
            image.addEventListener('load', () => resolve());
            image.addEventListener('error', () =>
                reject(new Error(t('paint.status.svgDecodeFailed')))
            );
            image.src = SVG_DATA_URI_PREFIX + encodeURIComponent(svgText);
        });
        return image;
    } catch {
        return null;
    }
}

/**
 * 把解码出的 SVG 画到指定像素尺寸的新画布（透明底）。
 *
 * @param image - 已解码图片。
 * @param widthPx - 目标像素宽。
 * @param heightPx - 目标像素高。
 * @returns 画布；2D 上下文不可用为 null。
 */
export function drawImageToCanvas(
    image: HTMLImageElement,
    widthPx: number,
    heightPx: number
): HTMLCanvasElement | null {
    const canvas = document.createElement('canvas');
    canvas.width = widthPx;
    canvas.height = heightPx;
    const context = canvas.getContext('2d');
    if (context === null) {
        return null;
    }
    context.drawImage(image, 0, 0, widthPx, heightPx);
    return canvas;
}

/**
 * SVG 文本 → 指定像素尺寸画布（解码 + 绘制一步完成）。
 *
 * @param svgText - SVG 文本。
 * @param widthPx - 目标像素宽。
 * @param heightPx - 目标像素高。
 * @returns 画布；解码或绘制失败为 null。
 */
export async function rasterizeSvgToCanvas(
    svgText: string,
    widthPx: number,
    heightPx: number
): Promise<HTMLCanvasElement | null> {
    const image = await decodeSvgImage(svgText);
    if (image === null) {
        return null;
    }
    return drawImageToCanvas(image, widthPx, heightPx);
}

/**
 * SVG 文本 → ImageData（本地会话重导入用）。
 *
 * @param svgText - SVG 文本。
 * @param widthPx - 目标像素宽。
 * @param heightPx - 目标像素高。
 * @returns ImageData；失败为 null。
 */
/**
 * 画布内容导出为 PNG 字节。
 *
 * @param source - 源画布。
 * @returns PNG 字节；toBlob 失败为 null。
 */
export async function canvasToPngBytes(source: HTMLCanvasElement): Promise<ArrayBuffer | null> {
    const blob = await new Promise<Blob | null>(resolve => source.toBlob(resolve, PNG_BLOB_MIME));
    if (blob === null) {
        return null;
    }
    return blob.arrayBuffer();
}
