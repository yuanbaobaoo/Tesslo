// 造型皮肤：把项目里的 `md5.ext` 解析成可绘制的图片与几何信息。
//
// 渲染器只认 `md5ext`（帧协议如此），素材字节的解析在主线程做一次并缓存：
// SVG / PNG / JPG 统一走 `Image`，由浏览器完成解码。

import {mimeOf, type AssetCache} from './assets.ts';

/**
 * 项目 JSON 里与造型有关的字段（其余字段不需要）。
 */
export interface CostumeJson {
    readonly md5ext: string;
    readonly rotationCenterX?: number;
    readonly rotationCenterY?: number;
    readonly bitmapResolution?: number;
}

/**
 * 项目 JSON 里与目标有关的字段。
 */
export interface TargetJson {
    readonly isStage?: boolean;
    readonly costumes?: readonly CostumeJson[];
}

/**
 * 项目 JSON 的最小投影。
 */
export interface ProjectJson {
    readonly targets?: readonly TargetJson[];
}

/**
 * 一个造型的绘制信息。
 */
export interface Skin {
    /**
     * 宿主皮肤 ID（登记进核心渲染器）。
     */
    readonly id: number;
    /**
     * 素材键。
     */
    readonly md5ext: string;
    /**
     * 解码后的图片（PNG/JPG 为 Image，SVG 为 Rust 栅格化后的 canvas）。
     */
    readonly image: HTMLImageElement | HTMLCanvasElement;
    /**
     * 物理像素宽（图片自身尺寸）。
     */
    readonly width: number;
    /**
     * 物理像素高。
     */
    readonly height: number;
    /**
     * 旋转中心 X（造型逻辑单位）。
     */
    readonly rotationCenterX: number;
    /**
     * 旋转中心 Y（造型逻辑单位）。
     */
    readonly rotationCenterY: number;
    /**
     * 位图分辨率（SVG 为 1）。
     */
    readonly bitmapResolution: number;
}

/**
 * 从字节解码图片：Blob URL 交给 `Image.decode()`，解完立即释放 URL。
 *
 * @param bytes - 图片字节。
 * @param md5ext - 素材名（决定 MIME）。
 * @returns 解码后的图片。
 */
const loadImage = async (bytes: ArrayBuffer, md5ext: string): Promise<HTMLImageElement> => {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], {type: mimeOf(md5ext)}));
    try {
        const image = new Image();
        image.decoding = 'async';
        image.src = url;
        await image.decode();
        return image;
    } finally {
        URL.revokeObjectURL(url);
    }
};

/**
 * 一个项目的全部皮肤。
 */
export class ProjectSkins {
    /**
     * 素材键 → 皮肤。
     */
    private readonly skins = new Map<string, Skin>();
    /**
     * 皮肤 ID → 皮肤。
     */
    private readonly byId = new Map<number, Skin>();
    /**
     * 加载失败的素材键。
     */
    private readonly failures: string[] = [];

    /**
     * @param skins - 已加载的皮肤。
     * @param failures - 加载失败的素材键。
     */
    private constructor(skins: Map<string, Skin>, failures: string[]) {
        for (const [key, skin] of skins) {
            this.skins.set(key, skin);
            this.byId.set(skin.id, skin);
        }
        this.failures = failures;
    }

    /**
     * 按项目 JSON 加载全部造型。
     *
     * @param project - 项目 JSON 的最小投影。
     * @param assets - 素材表。
     * @param rasterizeSvg - Rust SVG 栅格化器；缺省回退浏览器解码。
     * @returns 皮肤表。
     */
    static async load(
        project: ProjectJson,
        assets: AssetCache,
        rasterizeSvg?: (
            bytes: Uint8Array,
            width: number,
            height: number
        ) => {width: number; height: number; data: Uint8ClampedArray} | null,
        measureSvg?: (bytes: Uint8Array) => {width: number; height: number} | null
    ): Promise<ProjectSkins> {
        const skins = new Map<string, Skin>();
        const failures: string[] = [];
        const jobs: Promise<void>[] = [];
        let nextId = 1;
        for (const target of project.targets ?? []) {
            for (const costume of target.costumes ?? []) {
                if (skins.has(costume.md5ext)) {
                    continue;
                }
                const id = nextId;
                nextId += 1;
                jobs.push(
                    ProjectSkins.loadOne(costume, assets, id, rasterizeSvg, measureSvg).then(
                        skin => {
                            skins.set(costume.md5ext, skin);
                        },
                        () => {
                            failures.push(costume.md5ext);
                        }
                    )
                );
            }
        }
        await Promise.all(jobs);
        return new ProjectSkins(skins, failures);
    }

    /**
     * 加载单个造型。
     *
     * @param costume - 造型字段。
     * @param assets - 素材表。
     * @param id - 皮肤 ID。
     * @returns 皮肤。
     */
    private static async loadOne(
        costume: CostumeJson,
        assets: AssetCache,
        id: number,
        rasterizeSvg?: (
            bytes: Uint8Array,
            width: number,
            height: number
        ) => {width: number; height: number; data: Uint8ClampedArray} | null,
        measureSvg?: (bytes: Uint8Array) => {width: number; height: number} | null
    ): Promise<Skin> {
        const bytes = await assets.get(costume.md5ext);
        const resolution = costume.bitmapResolution ?? 1;
        const svg = costume.md5ext.toLowerCase().endsWith('.svg');
        let image: HTMLImageElement | HTMLCanvasElement;
        let width: number;
        let height: number;
        if (svg && rasterizeSvg !== undefined) {
            // 优先用 SVG 固有尺寸，失败再按旋转中心的两倍估算。
            const measured = measureSvg?.(new Uint8Array(bytes)) ?? null;
            width = Math.max(
                1,
                Math.round(measured?.width ?? (costume.rotationCenterX ?? 240) * 2)
            );
            height = Math.max(
                1,
                Math.round(measured?.height ?? (costume.rotationCenterY ?? 180) * 2)
            );
            const raster = rasterizeSvg(new Uint8Array(bytes), width, height);
            if (raster === null) {
                const fallback = await loadImage(bytes, costume.md5ext);
                image = fallback;
                width = fallback.naturalWidth;
                height = fallback.naturalHeight;
            } else {
                const canvas = document.createElement('canvas');
                canvas.width = raster.width;
                canvas.height = raster.height;
                const context = canvas.getContext('2d');
                if (context === null) {
                    throw new Error('无法创建 SVG 皮肤画布');
                }
                const data = new Uint8ClampedArray(raster.data.length);
                data.set(raster.data);
                context.putImageData(new ImageData(data, raster.width, raster.height), 0, 0);
                image = canvas;
            }
        } else {
            const fallback = await loadImage(bytes, costume.md5ext);
            image = fallback;
            width = fallback.naturalWidth;
            height = fallback.naturalHeight;
        }
        if (width <= 0) {
            width = (costume.rotationCenterX ?? 240) * 2;
        }
        if (height <= 0) {
            height = (costume.rotationCenterY ?? 180) * 2;
        }
        return {
            id,
            md5ext: costume.md5ext,
            image,
            width,
            height,
            rotationCenterX: costume.rotationCenterX ?? width / 2,
            rotationCenterY: costume.rotationCenterY ?? height / 2,
            bitmapResolution: resolution
        };
    }

    /**
     * 取皮肤。
     *
     * @param md5ext - 素材键。
     * @returns 皮肤；未加载到时为 undefined。
     */
    get(md5ext: string): Skin | undefined {
        return this.skins.get(md5ext);
    }

    /**
     * 全部皮肤（登记进渲染器用）。
     *
     * @returns 皮肤列表。
     */
    all(): readonly Skin[] {
        return [...this.skins.values()];
    }

    /**
     * 按宿主皮肤 ID 取皮肤。
     *
     * @param id - 皮肤 ID。
     * @returns 皮肤；未加载到为 undefined。
     */
    getById(id: number): Skin | undefined {
        return this.byId.get(id);
    }

    /**
     * 加载失败的素材键。
     *
     * @returns 素材键列表。
     */
    failed(): readonly string[] {
        return this.failures;
    }
}
