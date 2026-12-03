// 纹理复用决策：WebGL 纹理按素材键（md5ext）缓存，但画板自动提交会对同 md5ext
// 原地覆盖素材字节——素材键相同不代表内容相同。是否复用只能按「该键上次上传的
// 源图片身份」判定：皮肤表换新图片对象（重解码/重栅格化）就必须删除旧纹理重传。

/**
 * 可上传为 WebGL 纹理的图片源。
 */
export type TextureSource = HTMLImageElement | HTMLCanvasElement;

/**
 * 复用决策结果：沿用缓存纹理。
 */
export const TEXTURE_REUSE_KEEP = 'keep';

/**
 * 复用决策结果：源已更换，需删除旧纹理并重传。
 */
export const TEXTURE_REUSE_REUPLOAD = 'reupload';

/**
 * 纹理复用决策（纯函数）。
 *
 * @param cachedSource - 该素材键上次上传纹理用的源图片。
 * @param nextSource - 本次皮肤携带的源图片。
 * @returns 沿用缓存或重传。
 */
export function textureReusePlan(
    cachedSource: TextureSource | undefined,
    nextSource: TextureSource
): typeof TEXTURE_REUSE_KEEP | typeof TEXTURE_REUSE_REUPLOAD {
    return cachedSource !== undefined && cachedSource === nextSource
        ? TEXTURE_REUSE_KEEP
        : TEXTURE_REUSE_REUPLOAD;
}
