// 播放器双语文案（zh-cn + en），词条对齐 master scratch-l10n 的
// gui.controls / gui.stageHeader；语言选择与 master player.tsx 一致——
// 固定 zh-cn（en 文案随包保留，供双语错误页与后续语言开关使用）。

/**
 * 播放器界面文案集合。
 */
export interface PlayerMessages {
    /**
     * 绿旗按钮提示（master `gui.controls.go`）。
     */
    readonly go: string;
    /**
     * 停止按钮提示（master `gui.controls.stop`）。
     */
    readonly stop: string;
    /**
     * 进入全屏提示（master `gui.stageHeader.stageSizeFull`）。
     */
    readonly fullscreen: string;
    /**
     * 退出全屏提示（master `gui.stageHeader.stageSizeUnFull`）。
     */
    readonly unfullscreen: string;
    /**
     * 页面加载文案。
     */
    readonly loading: string;
    /**
     * 数据非法时错误页的中文行（双语固定同显）。
     */
    readonly brokenZh: string;
    /**
     * 数据非法时错误页的英文行（双语固定同显）。
     */
    readonly brokenEn: string;
}

/**
 * 播放器固定语言（与 master player.tsx 的 createPlayerStore(locale) 一致）。
 */
export const PLAYER_LOCALE = 'zh-cn';

/**
 * Zh-cn / en 双语文案表。
 */
export const PLAYER_MESSAGES: Readonly<Record<'zh-cn' | 'en', PlayerMessages>> = {
    'zh-cn': {
        go: '运行',
        stop: '停止',
        fullscreen: '进入全屏模式',
        unfullscreen: '退出全屏模式',
        loading: '正在加载作品…',
        brokenZh: '无法播放这个作品：文件数据不完整或已损坏。',
        brokenEn: 'Unable to play this project: the file data is incomplete or corrupted.'
    },
    en: {
        go: 'Go',
        stop: 'Stop',
        fullscreen: 'Enter full screen mode',
        unfullscreen: 'Exit full screen mode',
        loading: 'Loading project…',
        brokenZh: '无法播放这个作品：文件数据不完整或已损坏。',
        brokenEn: 'Unable to play this project: the file data is incomplete or corrupted.'
    }
};
