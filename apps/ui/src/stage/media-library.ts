// 内置媒体库清单：角色 / 背景 / 造型。
//
// 清单与素材由 `scripts/sync-media-library.mts` 生成到 `public/library/`；
// 页面只读清单与缩略图，选中后把素材字节写进项目库再改工程 JSON。

/**
 * 造型 / 背景条目。
 */
export interface LibraryCostume {
    readonly name: string;
    readonly assetId?: string;
    readonly md5ext: string;
    readonly dataFormat: string;
    readonly bitmapResolution: number;
    readonly rotationCenterX: number;
    readonly rotationCenterY: number;
    /**
     * 分类标签（master 库清单的 tags，供 chips 筛选与搜索匹配）。
     */
    readonly tags?: readonly string[];
}

/**
 * 声音条目。
 */
export interface LibrarySound {
    readonly name: string;
    readonly assetId?: string;
    readonly md5ext: string;
    readonly dataFormat: string;
    readonly rate: number;
    readonly sampleCount: number;
    /**
     * 分类标签（master 库清单的 tags，供 chips 筛选与搜索匹配）。
     */
    readonly tags?: readonly string[];
}

/**
 * 角色条目。
 */
export interface LibrarySprite {
    readonly name: string;
    /**
     * 分类标签（master spriteTags 的全集，chips 只展示其子集）。
     */
    readonly tags?: readonly string[];
    readonly costumes: readonly LibraryCostume[];
    readonly sounds: readonly LibrarySound[];
}

/**
 * 清单。
 */
export interface MediaLibrary {
    readonly sprites: readonly LibrarySprite[];
    readonly backdrops: readonly LibraryCostume[];
    readonly costumes: readonly LibraryCostume[];
    readonly sounds: readonly LibrarySound[];
}

/**
 * 读取内置媒体库清单。
 *
 * @returns 清单。
 */
export const loadMediaLibrary = async (): Promise<MediaLibrary> => {
    const response = await fetch(new URL('library/library.json', document.baseURI));
    if (!response.ok) {
        throw new Error(`读取素材库失败：${response.status}`);
    }
    return (await response.json()) as MediaLibrary;
};

/**
 * 素材 URL（缩略图与字节加载共用）。
 *
 * @param md5ext - 素材名。
 * @returns 绝对 URL。
 */
export const libraryAssetUrl = (md5ext: string): string =>
    new URL(`library/assets/${md5ext}`, document.baseURI).href;

/**
 * 读取素材字节。
 *
 * @param md5ext - 素材名。
 * @returns 字节。
 */
export const loadLibraryAsset = async (md5ext: string): Promise<ArrayBuffer> => {
    const response = await fetch(libraryAssetUrl(md5ext));
    if (!response.ok) {
        throw new Error(`读取素材失败：${response.status}`);
    }
    return await response.arrayBuffer();
};
