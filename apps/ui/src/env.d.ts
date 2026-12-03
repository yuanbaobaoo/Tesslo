/// <reference types="vite/client" />

/**
 * 页面全局注入的音频自愈入口与老内核构造器（由 stage/audio-recovery.ts 安装时写入）。
 */
interface Window {
    /**
     * 恢复全部被跟踪的 AudioContext（master 同名约定）：force=false 只补非 running 的上下文；force=true 对 running 的上下文强制
     * suspend→resume。 宿主（鸿蒙壳）在系统取消静音 / onForeground 后经
     * `evaluate_script('__tessloResumeAudio(true)')` 调用。
     *
     * @param force - 是否对已 running 的上下文强制循环一轮。
     * @returns 本次触发过动作的上下文数量。
     */
    __tessloResumeAudio?: (force: boolean) => number;
    /**
     * 老内核（旧 Safari / 旧 ArkWeb）的 WebAudio 构造器；存在时同样被自愈包装替换。
     */
    webkitAudioContext?: typeof AudioContext;
}
