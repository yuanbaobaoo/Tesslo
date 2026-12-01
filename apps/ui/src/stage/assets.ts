// 作品素材：按 `md5ext` 取字节并缓存。
//
// 素材来源由装配层决定（浏览器里是静态文件，Tauri 里是项目库命令）；
// 皮肤与音频都从这里取，避免各自散写加载逻辑。

/**
 * 素材加载函数。
 */
export type AssetLoader = (md5ext: string) => Promise<ArrayBuffer>;

/**
 * 扩展名 → MIME（与素材服务/项目库一致）。
 */
const MIME: Readonly<Record<string, string>> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    wav: 'audio/wav',
    mp3: 'audio/mpeg',
    json: 'application/json'
};

/**
 * 按素材名取 MIME。
 *
 * @param md5ext - 素材名。
 * @returns MIME；未知类型回退 `application/octet-stream`。
 */
export const mimeOf = (md5ext: string): string => {
    const dot = md5ext.lastIndexOf('.');
    const extension = dot >= 0 ? md5ext.slice(dot + 1).toLowerCase() : '';
    return MIME[extension] ?? 'application/octet-stream';
};

/**
 * 带缓存的素材表。
 */
export class AssetCache {
    /**
     * 加载函数。
     */
    private readonly loader: AssetLoader;
    /**
     * 已加载的字节。
     */
    private readonly cache = new Map<string, ArrayBuffer>();

    /**
     * @param loader - 按素材名加载字节。
     */
    public constructor(loader: AssetLoader) {
        this.loader = loader;
    }

    /**
     * 取素材字节（命中缓存直接返回）。
     *
     * @param md5ext - 素材名。
     * @returns 字节。
     */
    public async get(md5ext: string): Promise<ArrayBuffer> {
        const cached = this.cache.get(md5ext);
        if (cached !== undefined) {
            return cached;
        }
        const bytes = await this.loader(md5ext);
        this.cache.set(md5ext, bytes);
        return bytes;
    }

    /**
     * 手动放入一份素材（新增角色/造型后避免二次加载）。
     *
     * @param md5ext - 素材名。
     * @param bytes - 字节。
     */
    public put(md5ext: string, bytes: ArrayBuffer): void {
        this.cache.set(md5ext, bytes);
    }

    /**
     * 已加载的素材。
     *
     * @returns [素材名, 字节] 列表。
     */
    public entries(): ReadonlyArray<readonly [string, ArrayBuffer]> {
        return [...this.cache.entries()];
    }
}
