// VmFacade：把核心会话包成 GUI 认得的 `vm.*` 形状。
//
// 只覆盖 GUI 容器实际用到的成员（scratch-gui 的 containers/components 里
// 出现过 58 个 `vm.*` 名字）。这里是第一批：生命周期、目标、事件。
// 资源（造型/声音）、外设、扩展在后续批次补。
//
// 刻意不做成"第二个 scratch-vm"：没有的属性/方法就不提供，让 GUI 侧显式
// 报缺，而不是悄悄返回假数据。

import type {Frame, FrameTarget} from '../wasm/frame.ts';

/** 门面依赖的核心能力（`CoreSession` 实现它，测试可注入假实现）。 */
export interface VmCore {
    /** 加载 project.json。 */
    loadProject(projectJson: string): void;
    /** 点绿旗。 */
    greenFlag(): void;
    /** 停止全部。 */
    stopAll(): void;
    /** 开关 turbo。 */
    setTurbo(on: boolean): void;
    /** 推进一拍。 */
    tick(nowMs: number): void;
    /** 取当前帧。 */
    frame(): Frame;
}

/** 目标视图（帧里的一份只读快照）。 */
export type TargetView = FrameTarget;

/** 事件监听器。 */
export type VmListener = (...args: unknown[]) => void;

/** 门面选项。 */
export interface VmFacadeOptions {
    /** 宿主时钟；默认 `Date.now`。 */
    readonly now?: () => number;
    /** 每拍间隔（毫秒）；默认 16。 */
    readonly intervalMs?: number;
}

/**
 * 目标列表的结构签名：只有它变了才发 `targetsUpdate`。
 *
 * @param targets - 目标视图。
 * @returns 签名串。
 */
export const signatureOfTargets = (targets: readonly TargetView[]): string =>
    targets
        .map(target => `${target.id}:${target.name}:${target.isClone ? 1 : 0}:${target.visible ? 1 : 0}:${target.costume}`)
        .join('|');

/**
 * 编辑器门面。
 */
export class VmFacade {
    private readonly core: VmCore;
    private readonly listeners = new Map<string, Set<VmListener>>();
    private readonly now: () => number;
    private readonly intervalMs: number;
    private targets: readonly TargetView[] = [];
    private editing: string | null = null;
    private signature = '';
    private timer: ReturnType<typeof setInterval> | null = null;

    /**
     * @param core - 核心会话。
     * @param options - 时钟与节拍间隔。
     */
    constructor(core: VmCore, options: VmFacadeOptions = {}) {
        this.core = core;
        this.now = options.now ?? ((): number => Date.now());
        this.intervalMs = options.intervalMs ?? 16;
    }

    /**
     * 加载作品并选中第一个非舞台目标。
     *
     * @param projectJson - `project.json` 文本。
     */
    loadProject(projectJson: string): void {
        this.core.loadProject(projectJson);
        // refresh(true) 负责派发一次 targetsUpdate，这里不再重复发。
        this.refresh(true);
        this.editing = this.targets.find(target => !target.isStage)?.id ?? null;
    }

    /**
     * 点绿旗。
     */
    greenFlag(): void {
        this.core.greenFlag();
        this.refresh(true);
        this.emit('greenFlag');
    }

    /**
     * 停止全部。
     */
    stopAll(): void {
        this.core.stopAll();
        this.refresh(true);
        this.emit('stopAll');
    }

    /**
     * 开关 turbo。
     *
     * @param on - 是否开启。
     */
    setTurboMode(on: boolean): void {
        this.core.setTurbo(on);
    }

    /**
     * 推进一拍（宿主或测试驱动）。
     *
     * @param nowMs - 时刻；缺省取宿主时钟。
     */
    tickOnce(nowMs?: number): void {
        this.core.tick(nowMs ?? this.now());
        this.refresh(false);
    }

    /**
     * 开始按间隔推进（编辑器里的运行循环）。
     */
    start(): void {
        if (this.timer !== null) {
            return;
        }
        this.timer = setInterval(() => {
            this.tickOnce();
        }, this.intervalMs);
    }

    /**
     * 停止推进。
     */
    stop(): void {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    /**
     * 当前编辑目标。
     *
     * @returns 目标视图；未选中为 `null`。
     */
    get editingTarget(): TargetView | null {
        if (this.editing === null) {
            return null;
        }
        return this.targets.find(target => target.id === this.editing) ?? null;
    }

    /**
     * 切换编辑目标。
     *
     * @param id - 目标 ID。
     */
    setEditingTarget(id: string | null): void {
        this.editing = id;
    }

    /**
     * 运行时视图（GUI 常读的那几个成员）。
     */
    get runtime(): {
        readonly targets: readonly TargetView[];
        getTargetById: (id: string) => TargetView | undefined;
    } {
        return {
            targets: this.targets,
            getTargetById: (id: string): TargetView | undefined =>
                this.targets.find(target => target.id === id)
        };
    }

    /**
     * 订阅事件。
     *
     * @param event - 事件名。
     * @param listener - 监听器。
     */
    on(event: string, listener: VmListener): void {
        const set = this.listeners.get(event) ?? new Set<VmListener>();
        set.add(listener);
        this.listeners.set(event, set);
    }

    /**
     * 取消订阅（与 `on` 成对）。
     *
     * @param event - 事件名。
     * @param listener - 监听器。
     */
    removeListener(event: string, listener: VmListener): void {
        this.listeners.get(event)?.delete(listener);
    }

    /**
     * `addListener` 的别名（GUI 里两种写法都有）。
     *
     * @param event - 事件名。
     * @param listener - 监听器。
     */
    addListener(event: string, listener: VmListener): void {
        this.on(event, listener);
    }

    /**
     * 派发事件。
     *
     * @param event - 事件名。
     * @param args - 参数。
     */
    emit(event: string, ...args: unknown[]): void {
        for (const listener of this.listeners.get(event) ?? []) {
            listener(...args);
        }
    }

    /**
     * 读一帧刷新目标视图；结构变化时派发 `targetsUpdate`。
     *
     * @param force - 即使签名没变也派发。
     */
    private refresh(force: boolean): void {
        const frame = this.core.frame();
        this.targets = frame.targets;
        const signature = signatureOfTargets(this.targets);
        if (force || signature !== this.signature) {
            this.signature = signature;
            this.emit('targetsUpdate');
        }
    }
}
