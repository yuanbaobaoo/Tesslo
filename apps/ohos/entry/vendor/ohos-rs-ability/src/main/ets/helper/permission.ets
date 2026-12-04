/*
 * 系统权限辅助：同步查询授权状态 + 异步申请授权。
 *
 * 返回码约定（ArkTS 与 Rust 侧共用，详见 README.tesslo.md）：
 *   0  = 已授权；
 *   -1 = 本次弹窗后被用户拒绝；
 *   -2 = 已处于拒绝态 / 权限无效 / 受限，本次未弹窗（需去系统设置手动开启）。
 *
 * 多个权限时按输入顺序逐项对应，单个权限返回单个码。
 */

import abilityAccessCtrl, { Permissions } from "@ohos.abilityAccessCtrl";
import common from "@ohos.app.ability.common";
import hilog from "@ohos.hilog";

const TAG = "TessloWebPerm";

/** 申请结果：已授权。 */
export const PERMISSION_RESULT_GRANTED: number = 0;
/** 申请结果：本次弹窗后被拒绝。 */
export const PERMISSION_RESULT_DENIED: number = -1;
/** 申请结果：已处于拒绝态，本次未弹窗。 */
export const PERMISSION_RESULT_BLOCKED: number = -2;

/** PermissionStatus.GRANTED。 */
export const PERMISSION_STATUS_GRANTED: number = 0;
/** PermissionStatus.DENIED。 */
export const PERMISSION_STATUS_DENIED: number = -1;
/** PermissionStatus.NOT_DETERMINED：已声明但尚未询问过用户。 */
export const PERMISSION_STATUS_NOT_DETERMINED: number = 1;
/** PermissionStatus.INVALID：应用未声明该权限。 */
export const PERMISSION_STATUS_INVALID: number = 2;
/** PermissionStatus.RESTRICTED：不允许再向用户申请。 */
export const PERMISSION_STATUS_RESTRICTED: number = 3;

/** 内部判定：还需弹系统框询问用户。 */
const DECISION_PENDING: number = 1;

/**
 * 把捕获到的异常转成可读文本。
 *
 * @param error 捕获到的异常对象。
 * @returns 异常描述文本。
 */
function errorText(error: Error): string {
  const bizError = error as BusinessError;
  return bizError?.message ?? JSON.stringify(error);
}

/**
 * 读取当前应用对单个权限的授权状态（同步）。
 *
 * @param permission 系统权限名，如 ohos.permission.MICROPHONE。
 * @returns PermissionStatus 数值：0=已授权，1=未询问，-1=已拒绝，2=无效，3=受限。
 * @throws 权限名非法或系统服务异常时抛出原始异常，由调用方兜底。
 */
export function getPermissionStatus(permission: string): number {
  const atManager = abilityAccessCtrl.createAtManager();
  return atManager.getSelfPermissionStatus(permission as Permissions);
}

/**
 * 申请一个或多个系统权限。
 *
 * 先同步读状态：已授权直接放行；已拒绝 / 无效 / 受限则本次不弹窗；只有
 * 「已声明但尚未询问」（NOT_DETERMINED）才调 requestPermissionsFromUser 弹框。
 *
 * @param context 弹权限框用的 UIAbility 上下文。
 * @param permission 单个权限名，或权限名数组。
 * @returns 单权限返回单个码；多权限按输入顺序逐项对应。
 * @throws 系统弹框调用失败时抛出原始异常。
 */
export async function requestPermission(
  context: common.UIAbilityContext,
  permission: string | string[],
): Promise<number | number[]> {
  const isArrayInput = Array.isArray(permission);
  const permissionList: string[] = isArrayInput
    ? (permission as string[])
    : [permission as string];

  // results[i] 是第 i 个权限的最终码；pendingSlots 记录还需弹窗的下标。
  const results: number[] = [];
  const pendingSlots: number[] = [];
  const pendingNames: string[] = [];

  for (const item of permissionList) {
    if (item.length === 0) {
      results.push(PERMISSION_RESULT_BLOCKED);
      continue;
    }
    let status: number = PERMISSION_STATUS_INVALID;
    try {
      status = getPermissionStatus(item);
    } catch (error) {
      hilog.error(
        0x0000,
        TAG,
        "requestPermission: status query failed: %{public}s",
        errorText(error as Error),
      );
      throw error as Error;
    }
    hilog.info(
      0x0000,
      TAG,
      "requestPermission: permission=%{public}s status=%{public}d",
      item,
      status,
    );
    if (status === PERMISSION_STATUS_GRANTED) {
      results.push(PERMISSION_RESULT_GRANTED);
    } else if (status === PERMISSION_STATUS_NOT_DETERMINED) {
      results.push(DECISION_PENDING);
      pendingSlots.push(results.length - 1);
      pendingNames.push(item);
    } else {
      results.push(PERMISSION_RESULT_BLOCKED);
    }
  }

  if (pendingNames.length > 0) {
    const atManager = abilityAccessCtrl.createAtManager();
    const result = await atManager.requestPermissionsFromUser(
      context,
      pendingNames as Array<Permissions>,
    );
    const authResults: number[] = result.authResults ?? [];
    for (let i = 0; i < pendingSlots.length; i++) {
      const granted = (authResults[i] ?? -1) === 0;
      results[pendingSlots[i]] = granted
        ? PERMISSION_RESULT_GRANTED
        : PERMISSION_RESULT_DENIED;
    }
  }

  return isArrayInput ? results : results[0];
}
