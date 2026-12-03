// 页面层音频自愈（master 三重自愈的第一重，语义对齐
// `master:apps/host/ohos/web/src/index.html` 的内联脚本）：
//
// 在应用代码创建任何 AudioContext 之前，把 window.AudioContext（含存在时的
// webkitAudioContext）替换为跟踪包装，并补三类恢复路径——scratch-audio 语义下
// 上下文只在首次手势恢复一次，系统静音切换、切后台打断等造成的挂起之后没人管：
//   1. statechange 变为非 running（suspended / interrupted）时尽力 resume；
//   2. 页面回到可见 / bfcache 回显 / 聚焦 / 任意手势时对非 running 上下文补 resume；
//   3. window.__tessloResumeAudio(force) 供宿主经 evaluate_script 调用：
//      force=true 对 running 上下文走 suspend→resume，清渲染器卡死的静音位。
//
// 本模块零依赖：import 无任何副作用，包装与监听全部发生在 installAudioRecovery()。

/**
 * Statechange 事件名：上下文状态任何变化（含被外部 suspend）都会派发。
 */
const EVENT_STATE_CHANGE = 'statechange';
/**
 * 页面可见性事件名。
 */
const EVENT_VISIBILITY_CHANGE = 'visibilitychange';
/**
 * 页面回显事件名（bfcache 恢复时 persisted 为 true）。
 */
const EVENT_PAGE_SHOW = 'pageshow';
/**
 * 窗口聚焦事件名。
 */
const EVENT_FOCUS = 'focus';
/**
 * 手势事件清单：任何一次手势都可能解锁被自动播放策略挂起的上下文。
 */
const GESTURE_EVENT_TYPES = ['pointerdown', 'touchend', 'keydown'] as const;
/**
 * 运行中状态；只有非 running 的上下文才需要补 resume。
 */
const STATE_RUNNING = 'running';
/**
 * 已关闭状态；closed 的上下文不可再 resume，恢复前过滤掉。
 */
const STATE_CLOSED = 'closed';

/**
 * 原生 AudioContext 构造器类型（安装时捕获，测试复位时还原）。
 */
type NativeContextConstructor = typeof AudioContext;

/**
 * 已注册的页面监听记录（测试复位时按原参数移除）。
 */
interface ListenerRecord {
    target: EventTarget;
    type: string;
    listener: EventListener;
    options?: AddEventListenerOptions;
}

/**
 * 安装幂等闸门；重复调用 installAudioRecovery 不再包装、不再注册。
 */
let _installed = false;
/**
 * 安装前捕获的原生构造器；null 表示尚未安装。
 */
let _nativeContext: NativeContextConstructor | null = null;
/**
 * 是否替换过 webkitAudioContext（复位时决定是否还原它）。
 */
let _replacedWebkit = false;
/**
 * 被跟踪的上下文（按创建顺序；close 后不移除，恢复时过滤）。
 */
const TRACKED_CONTEXTS: AudioContext[] = [];
/**
 * 进行中的 resume（同一上下文不重复发起）。跟踪表本就持强引用，用 Map 不增加 额外滞留，且便于测试复位时整体清空。
 */
const IN_FLIGHT_RESUMES = new Map<AudioContext, Promise<void>>();
/**
 * 已注册的页面监听（供 __resetAudioRecoveryForTests 移除）。
 */
const REGISTERED_LISTENERS: ListenerRecord[] = [];

/**
 * 对单个上下文发起一次尽力 resume：进行中的不重复发起，rejection 吞掉不抛。
 *
 * 浏览器可能因缺少用户手势 reject resume（自动播放策略）；失败留给下一次 kick 重试，绝不让异常冒出监听器。
 *
 * @param context - 要恢复的上下文。
 */
async function tryResumeContext(context: AudioContext): Promise<void> {
    const inFlight = IN_FLIGHT_RESUMES.get(context);
    if (inFlight !== undefined) {
        // 已有进行中的 resume：并入等待，不重复发起。
        await inFlight;
        return;
    }
    const pending = (async () => {
        try {
            await context.resume();
        } catch {
            // 尽力恢复，失败留给下一次 kick（对齐 master 的静默策略）。
        }
    })();
    IN_FLIGHT_RESUMES.set(context, pending);
    try {
        await pending;
    } finally {
        IN_FLIGHT_RESUMES.delete(context);
    }
}

/**
 * 对单个 running 的上下文强制走一轮 suspend→resume（宿主在系统取消静音后 清渲染器卡死的静音位用）。
 *
 * @param context - 要循环的上下文。
 */
async function forceCycleContext(context: AudioContext): Promise<void> {
    try {
        await context.suspend();
        await tryResumeContext(context);
    } catch {
        // 单个 context 失败不影响其余（对齐 master 的静默策略）。
    }
}

/**
 * 对全部被跟踪且未关闭的上下文执行一轮恢复。
 *
 * @param force - True 时对 running 的上下文走 suspend→resume；false 时只补非 running。
 * @returns 本次触发过动作的上下文数量（即 master 的 touched 计数）。
 */
function resumeTrackedContexts(force: boolean): number {
    let touched = 0;
    for (const context of TRACKED_CONTEXTS) {
        try {
            if (context.state === STATE_CLOSED) {
                continue;
            }
            if (context.state !== STATE_RUNNING) {
                void tryResumeContext(context);
                touched += 1;
            } else if (force) {
                void forceCycleContext(context);
                touched += 1;
            }
        } catch {
            // 单个 context 失败不影响其余。
        }
    }
    return touched;
}

/**
 * 登记一个新创建的上下文：加入跟踪表并挂 statechange 兜底恢复。
 *
 * @param context - 刚由包装构造器产出的上下文。
 * @returns 原样返回，便于构造器直接登记。
 */
function trackContext(context: AudioContext): AudioContext {
    if (TRACKED_CONTEXTS.includes(context)) {
        return context;
    }
    TRACKED_CONTEXTS.push(context);
    try {
        context.addEventListener(EVENT_STATE_CHANGE, () => {
            // 非 running（含 suspended / interrupted）一律尝试补 resume。
            if (context.state !== STATE_RUNNING) {
                void tryResumeContext(context);
            }
        });
    } catch {
        // 老内核无 addEventListener 时只跳过监听（对齐 master）。
    }
    return context;
}

/**
 * 注册一条页面监听并留档（测试复位时按原参数移除）。监听只做补 resume， 绝不 preventDefault、不做任何其它事。
 *
 * @param target - 监听目标（window 或 document）。
 * @param type - 事件类型。
 * @param listener - 回调。
 * @param options - AddEventListener 选项（手势监听用 capture + passive）。
 */
function registerListener<E extends Event>(
    target: EventTarget,
    type: string,
    listener: (event: E) => void,
    options?: AddEventListenerOptions
): void {
    const registered = listener as EventListener;
    target.addEventListener(type, registered, options);
    REGISTERED_LISTENERS.push({target, type, listener: registered, options});
}

/**
 * 安装音频自愈包装（幂等）：替换 window.AudioContext（含 webkitAudioContext）、 挂恢复监听、定义 window.__tessloResumeAudio。
 *
 * 必须在任何应用代码创建 AudioContext 之前调用（编辑器与播放器两个入口都在 首行业务前调用）；重复调用不再包装、不再注册。
 */
export function installAudioRecovery(): void {
    if (_installed) {
        return;
    }
    if (typeof window === 'undefined') {
        // 纯 Node 等无 window 环境是安全的 no-op（保持未安装）。
        return;
    }
    const native = window.AudioContext ?? window.webkitAudioContext ?? null;
    if (native === null) {
        // 无 WebAudio 的环境装不了；保持未安装，环境就绪后可重试。
        return;
    }
    _installed = true;
    _nativeContext = native;

    // 原生构造参数原样透传；实例创建后立即登记。new 出来的就是可用的上下文，
    // instanceof 经原型链（Tracked → native.prototype）依旧成立。
    class TrackedAudioContext extends native {
        /**
         * 透传原生构造参数并登记进跟踪表。
         *
         * @param options - 原生 AudioContextOptions（可省略）。
         */
        constructor(...options: ConstructorParameters<NativeContextConstructor>) {
            super(...options);
            trackContext(this);
        }
    }
    window.AudioContext = TrackedAudioContext;
    if (window.webkitAudioContext !== undefined) {
        _replacedWebkit = true;
        window.webkitAudioContext = TrackedAudioContext;
    }

    // 全局恢复入口：宿主（鸿蒙壳 evaluate_script('__tessloResumeAudio(true)')）与
    // 本模块的手势 kick 共用同一实现；函数名与 force 语义必须与 master 一致。
    window.__tessloResumeAudio = (force: boolean): number => resumeTrackedContexts(force);

    // 页面回到可见才 kick：后台触发没有意义，也避免隐藏态反复 resume。
    registerListener<Event>(document, EVENT_VISIBILITY_CHANGE, () => {
        if (!document.hidden) {
            resumeTrackedContexts(false);
        }
    });
    // bfcache 回显：只有 persisted（从休眠整页恢复）才需要补 resume。
    registerListener<PageTransitionEvent>(window, EVENT_PAGE_SHOW, event => {
        if (event.persisted) {
            resumeTrackedContexts(false);
        }
    });
    registerListener<FocusEvent>(window, EVENT_FOCUS, () => {
        resumeTrackedContexts(false);
    });
    // 手势 kick：capture + passive，绝不阻止默认行为。
    for (const type of GESTURE_EVENT_TYPES) {
        registerListener<PointerEvent | TouchEvent | KeyboardEvent>(
            document,
            type,
            () => {
                resumeTrackedContexts(false);
            },
            {capture: true, passive: true}
        );
    }
}

/**
 * 仅供测试：查询当前跟踪的上下文总数（含已 close 的；跟踪表不做清除）。
 *
 * @returns 已跟踪上下文数量。
 */
export function trackedAudioContextCount(): number {
    return TRACKED_CONTEXTS.length;
}

/**
 * 仅供测试：完整复位——移除全部监听、还原原生构造器、清空跟踪与进行中状态， 使 installAudioRecovery 可重新走一遍全流程（验证幂等与重复安装）。
 */
export function __resetAudioRecoveryForTests(): void {
    for (const record of REGISTERED_LISTENERS) {
        record.target.removeEventListener(record.type, record.listener, record.options);
    }
    REGISTERED_LISTENERS.length = 0;
    TRACKED_CONTEXTS.length = 0;
    IN_FLIGHT_RESUMES.clear();
    if (typeof window !== 'undefined') {
        // 还原构造器与全局入口（无 window 环境本来就装不上，无需还原）。
        if (_nativeContext !== null) {
            window.AudioContext = _nativeContext;
            if (_replacedWebkit) {
                window.webkitAudioContext = _nativeContext;
                _replacedWebkit = false;
            }
            _nativeContext = null;
        }
        delete window.__tessloResumeAudio;
    }
    _installed = false;
}
