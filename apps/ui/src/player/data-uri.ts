// dataURI 解码：导出数据块里的素材以 data:<mime>;base64,xxx 形态内联，
// 播放器启动时解码成字节交给 AssetCache / 音频采样解析器（零网络）。

/**
 * DataURI 形态（MIME 段 + base64 段；s 标志允许跨行匹配超长 base64）。
 */
const DATA_URI_PATTERN = /^data:([^;,]+);base64,(.*)$/s;

/**
 * 解码一个 dataURI 为 ArrayBuffer。
 *
 * @param dataUri - `data:<mime>;base64,xxxx` 形态字符串。
 * @returns 字节；格式非法返回 null。
 */
export function decodeDataUri(dataUri: string): ArrayBuffer | null {
    const match = dataUri.match(DATA_URI_PATTERN);
    if (match === null) {
        return null;
    }
    const binary = atob(match[2] ?? '');
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
    }
    return bytes.buffer;
}
