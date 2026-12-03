/**
 * 角度提交纯函数：文本提交与拨盘提交的统一出口。
 *
 * 口径对齐 master scratch-blocks scratch_field_angle.ts：
 *
 * - 文本提交照 doClassValidation_（parseFloat(text || '0') → mod 360 → 负角 +360 → 大于 WRAP 再 -360，落在 (-180,
 *   180]）；
 * - 拨盘提交先按 ROUND 取整再走同一归一化。 不碰 DOM，node:test 直接跑（tests/angle-model.test.ts）。
 */

import {normalizeAngle, parseFiniteNumber, ANGLE_ROUND, ANGLE_WRAP} from './field-model.ts';

/**
 * 文本提交换算（master doClassValidation_）：空串按 0，非数字返回 null； 其余 mod 360 → 负角 +360 → 大于 180 再减 360。
 *
 * @param text - 用户输入的文本。
 * @returns 归一化后的角度；非数字输入时 null（调用方回退旧值，不提交）。
 */
export function parseAngleText(text: string): number | null {
    // master 用 parseFloat(text || '0')：空串视为 0；这里用 parseFiniteNumber
    // 保持同一“空串 → 0、非数字 → null”的口径。
    const parsed = text.trim() === '' ? 0 : parseFiniteNumber(text);
    if (parsed === null) {
        return null;
    }
    let normalized = parsed % 360;
    if (normalized < 0) {
        normalized += 360;
    }
    if (normalized > ANGLE_WRAP) {
        normalized -= 360;
    }
    return normalized;
}

/**
 * 拨盘提交换算：先按 15° 取整（master 的 ROUND），再走文本同款归一化。
 *
 * @param degrees - 拨盘指针角度（任意值）。
 * @param round - 取整步长，缺省 master 的 ROUND = 15；≤ 0 表示不取整。
 * @returns 取整并归一化后的角度（落在 (-180, 180]）。
 */
export function snapDialAngle(degrees: number, round: number = ANGLE_ROUND): number {
    if (round <= 0) {
        return normalizeAngle(degrees);
    }
    return normalizeAngle(Math.round(degrees / round) * round);
}
