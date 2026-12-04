// 设备面板状态机：蓝牙外设的扫描、连接与失败分类。
//
// 只做状态与决策，不碰 DOM：宿主命令（扫描 / 连接）与偏好读写由调用方注入，
// 生产环境接 platform 的 desktopProjects 与偏好层，测试接假宿主与假偏好。
// 组件（DevicePanel.vue）只负责渲染状态与转发交互。

import {reactive} from 'vue';

import {parsePlatformErrorCode} from '../platform/errors.ts';
import type {LinkDevice} from '../platform/desktop.ts';

/**
 * 偏好键：记住「蓝牙权限被拒」，避免重复打开面板时再次触发系统授权弹窗。
 */
export const DEVICE_PERMISSION_DENIED_KEY = 'tesslo.link.permission-denied';

// 权限被拒时写入偏好层的标记值（偏好层的值一律是字符串）。
const PERMISSION_DENIED_VALUE = '1';

/**
 * 扫描阶段。
 */
export type DeviceScanPhase =
    /**
     * 扫描中。
     */
    | 'scanning'
    /**
     * 扫描完成且至少有一个设备。
     */
    | 'ready'
    /**
     * 扫描完成但没有设备。
     */
    | 'empty'
    /**
     * 权限被拒（宿主回报无授权）。
     */
    | 'denied'
    /**
     * 当前环境没有蓝牙能力。
     */
    | 'unsupported'
    /**
     * 其它失败。
     */
    | 'failed';

/**
 * 连接失败原因。
 */
export type DeviceConnectFailure =
    /**
     * 权限被拒。
     */
    | 'denied'
    /**
     * 当前环境没有蓝牙能力。
     */
    | 'unsupported'
    /**
     * 用户取消：不是错误，不提示。
     */
    | 'cancelled'
    /**
     * 其它失败。
     */
    | 'unknown';

/**
 * 连接阶段。
 */
export type DeviceConnectPhase =
    | {readonly kind: 'idle'}
    | {readonly kind: 'connecting'; readonly peripheralId: string}
    | {
          readonly kind: 'connected';
          readonly peripheralId: string;
          readonly serviceCount: number;
      }
    | {
          readonly kind: 'failed';
          readonly peripheralId: string;
          readonly reason: DeviceConnectFailure;
      };

/**
 * 面板状态。
 */
export interface DevicePanelState {
    /**
     * 扫描阶段。
     */
    scanPhase: DeviceScanPhase;
    /**
     * 扫描到的外设。
     */
    devices: LinkDevice[];
    /**
     * 连接阶段。
     */
    connectPhase: DeviceConnectPhase;
}

/**
 * 宿主能力：扫描与连接。
 */
export interface DevicePanelHost {
    /**
     * 扫描附近外设。
     */
    discover(): Promise<readonly LinkDevice[]>;
    /**
     * 连接指定外设；返回服务表（服务 UUID → 特征 UUID 列表）。
     */
    connect(peripheralId: string): Promise<Record<string, readonly string[]>>;
}

/**
 * 偏好读写（记住权限拒绝）。
 */
export interface DevicePanelPreferences {
    /**
     * 读取偏好值；未设置时为空串。
     */
    get(key: string): string;
    /**
     * 写入偏好值。
     */
    set(key: string, value: string): void;
    /**
     * 删除偏好。
     */
    remove(key: string): void;
}

/**
 * 设备面板控制器。
 */
export interface DevicePanelController {
    /**
     * 面板状态（响应式）。
     */
    readonly state: DevicePanelState;
    /**
     * 打开面板：未被记住的权限拒绝时立即扫描一次。
     */
    open(): Promise<void>;
    /**
     * 重新扫描（用户显式重试；清掉权限拒绝记忆后再扫）。
     */
    rescan(): Promise<void>;
    /**
     * 连接指定外设。
     */
    connect(peripheralId: string): Promise<void>;
    /**
     * 关闭面板：丢弃在途结果并复位状态。
     */
    close(): void;
}

// 宿主以自由文本回执权限问题时命中的关键词（鸿蒙蓝牙桥的
// 「bluetooth permission denied」等；稳定错误码优先，文本只作兜底）。
const PERMISSION_TEXT_PATTERN = /permission/i;

/**
 * 取异常文本：宿主错误是字符串或带 message 的 Error。
 *
 * @param cause - 任意捕获到的异常。
 * @returns 异常文本；无法提取时为空串。
 */
function errorText(cause: unknown): string {
    if (typeof cause === 'string') {
        return cause;
    }
    if (cause instanceof Error) {
        return cause.message;
    }
    return '';
}

/**
 * 判断异常是否在说「没有权限」。
 *
 * @param cause - 任意捕获到的异常。
 * @returns 命中权限语义时为 true。
 */
function mentionsPermission(cause: unknown): boolean {
    return PERMISSION_TEXT_PATTERN.test(errorText(cause));
}

/**
 * 把宿主异常归类为扫描阶段。
 *
 * @param cause - 任意捕获到的异常。
 * @returns 扫描阶段；取消按「没有设备」处理（不是错误，不提示）。
 */
export function classifyScanFailure(cause: unknown): DeviceScanPhase {
    const code = parsePlatformErrorCode(cause);
    if (code === 'E_NO_AUTH') {
        return 'denied';
    }
    if (code === 'E_UNSUPPORTED') {
        return 'unsupported';
    }
    if (code === 'E_CANCELLED') {
        return 'empty';
    }
    if (mentionsPermission(cause)) {
        return 'denied';
    }
    return 'failed';
}

/**
 * 把宿主异常归类为连接失败原因。
 *
 * @param cause - 任意捕获到的异常。
 * @returns 失败原因分类。
 */
export function classifyConnectFailure(cause: unknown): DeviceConnectFailure {
    const code = parsePlatformErrorCode(cause);
    if (code === 'E_NO_AUTH') {
        return 'denied';
    }
    if (code === 'E_UNSUPPORTED') {
        return 'unsupported';
    }
    if (code === 'E_CANCELLED') {
        return 'cancelled';
    }
    if (mentionsPermission(cause)) {
        return 'denied';
    }
    return 'unknown';
}

/**
 * 创建设备面板控制器。
 *
 * @param host - 宿主能力（扫描 / 连接）。
 * @param preferences - 偏好读写（记住权限拒绝）。
 * @returns 控制器。
 */
export function createDevicePanelController(
    host: DevicePanelHost,
    preferences: DevicePanelPreferences
): DevicePanelController {
    const state = reactive<DevicePanelState>({
        scanPhase: 'scanning',
        devices: [],
        connectPhase: {kind: 'idle'}
    });
    // 扫描序号：关闭或重新扫描后，迟到的结果不写回状态。
    let scanToken = 0;

    /**
     * 记住「权限被拒」：下次打开面板不再自动扫描，避免反复弹系统授权框。
     */
    function rememberPermissionDenied(): void {
        preferences.set(DEVICE_PERMISSION_DENIED_KEY, PERMISSION_DENIED_VALUE);
    }

    /**
     * 是否已经记住过权限拒绝。
     *
     * @returns 记住过时为 true。
     */
    function permissionDeniedRemembered(): boolean {
        return preferences.get(DEVICE_PERMISSION_DENIED_KEY) !== '';
    }

    /**
     * 执行一次扫描并把结果落到状态。
     */
    async function runScan(): Promise<void> {
        const token = ++scanToken;
        state.scanPhase = 'scanning';
        state.devices = [];
        state.connectPhase = {kind: 'idle'};
        try {
            const devices = await host.discover();
            if (token !== scanToken) {
                return;
            }
            state.devices = [...devices];
            state.scanPhase = devices.length === 0 ? 'empty' : 'ready';
            // 扫到设备说明权限已放行：清掉拒绝记忆，下次打开仍然自动扫描。
            preferences.remove(DEVICE_PERMISSION_DENIED_KEY);
        } catch (cause) {
            if (token !== scanToken) {
                return;
            }
            const phase = classifyScanFailure(cause);
            state.scanPhase = phase;
            state.devices = [];
            if (phase === 'denied') {
                rememberPermissionDenied();
            }
        }
    }

    async function open(): Promise<void> {
        if (permissionDeniedRemembered()) {
            // 上次权限被拒：直接进入拒绝态，不自动扫描（避免反复弹授权框）。
            state.scanPhase = 'denied';
            state.devices = [];
            state.connectPhase = {kind: 'idle'};
            return;
        }
        await runScan();
    }

    async function rescan(): Promise<void> {
        // 用户显式重试：清掉拒绝记忆再扫，失败时重新记住。
        preferences.remove(DEVICE_PERMISSION_DENIED_KEY);
        await runScan();
    }

    async function connect(peripheralId: string): Promise<void> {
        // 连接中不接受第二次提交，避免同一外设并发连接。
        if (state.connectPhase.kind === 'connecting') {
            return;
        }
        state.connectPhase = {kind: 'connecting', peripheralId};
        try {
            const services = await host.connect(peripheralId);
            state.connectPhase = {
                kind: 'connected',
                peripheralId,
                serviceCount: Object.keys(services).length
            };
        } catch (cause) {
            const reason = classifyConnectFailure(cause);
            if (reason === 'cancelled') {
                // 用户取消不是错误：复位为未连接，不弹提示。
                state.connectPhase = {kind: 'idle'};
                return;
            }
            state.connectPhase = {kind: 'failed', peripheralId, reason};
            if (reason === 'denied') {
                rememberPermissionDenied();
            }
        }
    }

    function close(): void {
        // 作废在途扫描：迟到的结果不再写回已关闭的面板。
        scanToken += 1;
        state.scanPhase = 'scanning';
        state.devices = [];
        state.connectPhase = {kind: 'idle'};
    }

    return {state, open, rescan, connect, close};
}
