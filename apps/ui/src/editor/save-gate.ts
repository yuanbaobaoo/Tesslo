/**
 * 作品加载状态：从宿主读取工程到编辑器舞台就绪之间的三个阶段。
 */
import {t} from '../i18n/index.ts';

export type ProjectLoadState = 'loading' | 'loaded' | 'failed';

/**
 * 保存按钮的四种状态。
 */
export type SavePhase = 'idle' | 'saving' | 'saved' | 'failed';

/**
 * 保存门控的输入条件。
 */
export interface SaveGateInput {
    /**
     * 当前作品是否成功加载。
     */
    readonly loadState: ProjectLoadState;
    /**
     * 编辑器舞台是否完成初始化（可以生成缩略图、接收编辑）。
     */
    readonly editorReady: boolean;
}

/**
 * 保存门控结论：不允许写回时带可展示的标题与正文。
 */
export interface SaveGateResult {
    /**
     * 是否允许写回作品。
     */
    readonly allowed: boolean;
    /**
     * AlertDialog 标题。
     */
    readonly title: string;
    /**
     * AlertDialog 正文。
     */
    readonly message: string;
}

const GATE_ALLOWED: SaveGateResult = {allowed: true, title: '', message: ''};

/**
 * 判断当前是否可以安全写回作品。
 *
 * 门控优先级：加载中 → 加载失败 → 编辑器未就绪 → 允许。 加载失败必须优先拦截，否则空工程会把原作品覆盖成空文件。
 *
 * @param input - 加载状态与编辑器就绪态。
 * @returns 是否允许保存，以及拒绝时的提示文案。
 */
export function evaluateSaveGate(input: SaveGateInput): SaveGateResult {
    if (input.loadState === 'loading') {
        return {
            allowed: false,
            title: t('editor.saveGate.loadingTitle'),
            message: t('editor.saveGate.loadingMessage')
        };
    }
    if (input.loadState === 'failed') {
        return {
            allowed: false,
            title: t('editor.saveGate.loadFailedTitle'),
            message: t('editor.saveGate.loadFailedMessage')
        };
    }
    if (!input.editorReady) {
        return {
            allowed: false,
            title: t('editor.saveGate.notReadyTitle'),
            message: t('editor.saveGate.notReadyMessage')
        };
    }
    return GATE_ALLOWED;
}
