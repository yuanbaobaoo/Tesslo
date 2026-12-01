// MD5 摘要：素材键按内容寻址（官方 storage 的 `md5ext` 语义）。
//
// 浏览器 `crypto.subtle` 不提供 MD5，这里按 RFC 1321 实现一份纯 TS
// 版本；只用于给编辑后的 WAV 生成 `md5ext` 文件名，不涉及安全。

/**
 * 32 位左旋。
 */
const rotateLeft = (value: number, shift: number): number =>
    ((value << shift) | (value >>> (32 - shift))) >>> 0;

// 常量表 K[i] = floor(abs(sin(i + 1)) × 2^32)（RFC 1321）。
const K: readonly number[] = Array.from(
    {length: 64},
    (_, index) => Math.floor(Math.abs(Math.sin(index + 1)) * 2 ** 32) >>> 0
);

// 每轮的移位表。
const SHIFTS: readonly number[] = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9,
    14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
];

/**
 * 计算字节序列的 MD5 十六进制摘要（小写）。
 *
 * @param bytes - 输入字节。
 * @returns 32 位十六进制字符串。
 */
export const md5Hex = (bytes: Uint8Array): string => {
    // 消息填充：0x80 + 零填充到 56 mod 64 + 64 位小端比特长度。
    const paddedLength = (((bytes.length + 8) >> 6) + 1) << 6;
    const padded = new Uint8Array(paddedLength);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    const bitLength = bytes.length * 8;
    for (let index = 0; index < 8; index += 1) {
        padded[paddedLength - 8 + index] = Number((BigInt(bitLength) >> BigInt(index * 8)) & 0xffn);
    }
    const read = (index: number): number => padded[index] ?? 0;
    let a0 = 0x67452301;
    let b0 = 0xefcdab89;
    let c0 = 0x98badcfe;
    let d0 = 0x10325476;
    const words = new Uint32Array(16);
    for (let chunk = 0; chunk < paddedLength; chunk += 64) {
        for (let index = 0; index < 16; index += 1) {
            const start = chunk + index * 4;
            words[index] =
                (read(start) |
                    (read(start + 1) << 8) |
                    (read(start + 2) << 16) |
                    (read(start + 3) << 24)) >>>
                0;
        }
        let a = a0;
        let b = b0;
        let c = c0;
        let d = d0;
        for (let index = 0; index < 64; index += 1) {
            let f: number;
            let g: number;
            if (index < 16) {
                f = (b & c) | (~b & d);
                g = index;
            } else if (index < 32) {
                f = (d & b) | (~d & c);
                g = (5 * index + 1) % 16;
            } else if (index < 48) {
                f = b ^ c ^ d;
                g = (3 * index + 5) % 16;
            } else {
                f = c ^ (b | ~d);
                g = (7 * index) % 16;
            }
            f = (f + a + (K[index] ?? 0) + (words[g] ?? 0)) >>> 0;
            a = d;
            d = c;
            c = b;
            b = (b + rotateLeft(f, SHIFTS[index] ?? 0)) >>> 0;
        }
        a0 = (a0 + a) >>> 0;
        b0 = (b0 + b) >>> 0;
        c0 = (c0 + c) >>> 0;
        d0 = (d0 + d) >>> 0;
    }
    const toHex = (value: number): string =>
        Array.from({length: 4}, (_, index) =>
            ((value >>> (index * 8)) & 0xff).toString(16).padStart(2, '0')
        ).join('');
    return toHex(a0) + toHex(b0) + toHex(c0) + toHex(d0);
};
