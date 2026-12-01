/**
 * 教程数据（Scratch 3 教程库的离线收录版）。
 *
 * 结构与内容移植自 scratch-gui 官方素材：
 *
 * - 教程定义：`src/lib/libraries/decks/index.jsx`（tag `pre-d5-host-delete`）
 * - 简体中文标题/步骤文字：上游 `scratch-l10n` 的 `editor/interface/zh-cn.json` （即 scratch-gui `src/lib/intl.js` 的
 *   zh-cn 词典），键名在注释中标出； 未改动官方文案。
 * - 步骤图/缩略图：tag 内官方 zh_CN 步骤图（`decks/steps/*.zh_CN.png`）、 语言无关的 LTR 步骤图与
 *   `decks/thumbnails/*.jpg`，已复制到 `apps/ui/public/tutorials/`。
 *
 * 仅收录 Tesslo 当前功能已支持的入门教程；需要视频侦测/文字朗读/录音等 扩展的教程（对应 deck id）不收录。
 */

/**
 * 教程库的一张步骤卡步骤。
 */
export interface TutorialStep {
    /**
     * 步骤文字（官方 zh-cn 文案）；预览步骤省略。
     */
    readonly title?: string;
    /**
     * 步骤图文件名（`public/tutorials/steps/` 下）。
     */
    readonly image?: string;
    /**
     * 官方视频步骤 id；离线无视频源，渲染时按官方 showVideos=false 回退为缩略图。
     */
    readonly video?: string;
    /**
     * 结尾「再试试这些！」步骤：推荐继续的教程 id。
     */
    readonly deckIds?: readonly string[];
}

/**
 * 一套教程（对应上游 decks/index.jsx 的一条 deck）。
 */
export interface TutorialDeck {
    /**
     * 官方 deck id。
     */
    readonly id: string;
    /**
     * 教程名（官方 zh-cn 文案）。
     */
    readonly name: string;
    /**
     * 教程库缩略图 URL。
     */
    readonly img: string;
    /**
     * 步骤列表。
     */
    readonly steps: readonly TutorialStep[];
}

/**
 * 教程静态素材 URL（`public/tutorials/`，随 document.baseURI 解析）。
 */
export const tutorialsAssetUrl = (name: string): string =>
    new URL(`tutorials/${name}`, document.baseURI).href;

/**
 * 步骤卡 UI 文案，取自官方 zh-cn 词典 `gui.cards.*`。
 */
export const CARDS_STRINGS = {
    /**
     * Gui.cards.all-tutorials
     */
    tutorials: '教程',
    /**
     * Gui.cards.close
     */
    close: '关闭',
    /**
     * Gui.cards.expand
     */
    expand: '展开',
    /**
     * Gui.cards.shrink
     */
    shrink: '收起',
    /**
     * Gui.cards.more-things-to-try
     */
    moreThingsToTry: '再试试这些！',
    /**
     * Gui.cards.see-more
     */
    seeMore: '更多技巧'
} as const;

/**
 * 已收录教程（顺序沿用官方 decks/index.jsx 的定义顺序）。
 */
export const TUTORIAL_DECKS: readonly TutorialDeck[] = [
    {
        // 官方 deck：add-sprite（gui.howtos.add-sprite.name / step_addSprite）
        id: 'add-sprite',
        name: '添加一个角色',
        img: tutorialsAssetUrl('thumbnails/add-sprite.jpg'),
        steps: [
            {title: '添加一个角色', image: tutorialsAssetUrl('steps/add-sprite.LTR.gif')},
            {deckIds: ['add-a-backdrop', 'switch-costume']}
        ]
    },
    {
        // 官方 deck：add-a-backdrop（gui.howtos.add-a-backdrop.name / step_addBackdrop）
        id: 'add-a-backdrop',
        name: '添加一个背景',
        img: tutorialsAssetUrl('thumbnails/add-backdrop.jpg'),
        steps: [
            {video: 'add-a-backdrop'},
            {title: '添加一个背景', image: tutorialsAssetUrl('steps/add-backdrop.LTR.png')},
            {deckIds: ['change-size', 'switch-costume']}
        ]
    },
    {
        // 官方 deck：move-around-with-arrow-keys（gui.howtos.move-around-with-arrow-keys.name、
        // step_moveArrowKeysLeftRight / step_moveArrowKeysUpDown）
        id: 'move-around-with-arrow-keys',
        name: '使用方向键',
        img: tutorialsAssetUrl('thumbnails/move-arrow-keys.jpg'),
        steps: [
            {video: 'move-around-with-arrow-keys'},
            {
                title: '左右移动',
                image: tutorialsAssetUrl('steps/move-arrow-keys-left-right.zh_CN.png')
            },
            {
                title: '上下移动',
                image: tutorialsAssetUrl('steps/move-arrow-keys-up-down.zh_CN.png')
            },
            {deckIds: ['make-it-fly', 'switch-costume']}
        ]
    },
    {
        // 官方 deck：change-size（gui.howtos.change-size.name / step_changeSize）
        id: 'change-size',
        name: '变大变小',
        img: tutorialsAssetUrl('thumbnails/change-size.jpg'),
        steps: [
            {video: 'change-size'},
            {title: '变大变小', image: tutorialsAssetUrl('steps/change-size.zh_CN.png')},
            {deckIds: ['glide-around', 'spin-video']}
        ]
    },
    {
        // 官方 deck：glide-around（gui.howtos.glide-around.name、
        // step_glideAroundBackAndForth / step_glideAroundPoint）
        id: 'glide-around',
        name: '滑来滑去',
        img: tutorialsAssetUrl('thumbnails/glide-around.jpg'),
        steps: [
            {video: 'glide-around'},
            {
                title: '滑来滑去',
                image: tutorialsAssetUrl('steps/glide-around-back-and-forth.zh_CN.png')
            },
            {title: '滑动到某处', image: tutorialsAssetUrl('steps/glide-around-point.zh_CN.png')},
            {deckIds: ['Tell-A-Story', 'switch-costume']}
        ]
    },
    {
        // 官方 deck：spin-video（gui.howtos.spin-video.name、
        // step_spinTurn / step_spinPointInDirection）
        id: 'spin-video',
        name: '让字母旋转',
        img: tutorialsAssetUrl('thumbnails/spin.jpg'),
        steps: [
            {video: 'spin-video'},
            {title: '转动', image: tutorialsAssetUrl('steps/spin-turn.zh_CN.png')},
            {
                title: '设置方向',
                image: tutorialsAssetUrl('steps/spin-point-in-direction.zh_CN.png')
            },
            {deckIds: ['add-a-backdrop', 'switch-costume']}
        ]
    },
    {
        // 官方 deck：hide-and-show（gui.howtos.hide-and-show.name / step_hideAndShow）
        id: 'hide-and-show',
        name: '隐藏和出现',
        img: tutorialsAssetUrl('thumbnails/hide-and-show.jpg'),
        steps: [
            {video: 'hide-and-show'},
            {title: '隐藏和出现', image: tutorialsAssetUrl('steps/hide-show.zh_CN.png')},
            {deckIds: ['add-a-backdrop', 'switch-costume']}
        ]
    },
    {
        // 官方 deck：switch-costume（gui.howtos.switch-costume.name /
        // change-size.step_switchCostumes）
        id: 'switch-costume',
        name: '角色动画',
        img: tutorialsAssetUrl('thumbnails/animate-sprite.jpg'),
        steps: [
            {video: 'switch-costume'},
            {title: '角色动画', image: tutorialsAssetUrl('steps/switch-costumes.zh_CN.png')},
            {deckIds: ['imagine', 'add-effects']}
        ]
    }
];

/**
 * 按 id 查找已收录教程。
 *
 * @param id - 官方 deck id。
 * @returns 对应教程；未收录时为 undefined。
 */
export const findTutorialDeck = (id: string): TutorialDeck | undefined =>
    TUTORIAL_DECKS.find(deck => deck.id === id);
