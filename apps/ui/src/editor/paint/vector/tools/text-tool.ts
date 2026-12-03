// 文本工具：点击落点编辑并生成 <text> 图元（对拍 master text-tool.js /
// text-mode.jsx / lib/fonts.js）。
//
// 语义对拍与本仓实现口径：
// - 点击落点 → 在画布宿主上叠一个绝对定位 <textarea>（通过
//   helperLayer.ownerSVGElement.parentElement 取宿主，DOM 方式不依赖 Vue；
//   原生 textarea 天然支持中文输入法组字）；
// - Enter / 点击别处 / 切走工具 提交，Esc 取消，空白文本不生成；
// - 提交生成 <text x y font-family font-size fill stroke>，多行按 \n 拆 tspan
//   （行距 = 字号 × 行距系数）；fontSize 初值 40（master 初值）、字体
//   'Helvetica Neue, Helvetica, Arial, sans-serif'（master 默认 Sans Serif 的
//   CSS 近似族）；
// - fill=填充色（null 写 none）、stroke=轮廓色（null 不写），两者皆 null
//   不生成；提交后 commitChange() 一次；
// - 会话状态机抽为纯类（node:test 覆盖 提交/取消/空白拒绝），DOM 叠层
//   在工具类里做。
//
// 说明：切走工具时若有未提交文本按「点击别处」同语义提交（避免丢字），
// Esc 才是显式取消。

import {t} from '../../../../i18n/index.ts';
import {ARTBOARD_WIDTH, type Vec2} from '../geometry.ts';
import type {VectorKeyEvent, VectorPointerEvent, VectorTool, VectorToolContext} from './types.ts';

/**
 * 文本默认字号（画板单位；master text 初值 40）。
 */
export const TEXT_DEFAULT_FONT_SIZE = 40;

/**
 * 文本字体族（master 默认 Sans Serif 的 CSS 近似，对拍官方 fonts.js SANS_SERIF）。
 */
export const TEXT_FONT_FAMILY = 'Helvetica Neue, Helvetica, Arial, sans-serif';

/**
 * 多行行距系数（行高 = 字号 × 该系数；本仓自定义，官方由 paper 排版决定）。
 */
export const TEXT_LINE_HEIGHT_RATIO = 1.25;

/**
 * SVG 命名空间（与 document.ts 一致；独立声明避免循环依赖）。
 */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * 提交结果（纯状态机的产物）。
 */
export interface TextCommit {
    /**
     * 提交的文本（保留原文，仅拒绝全空白）。
     */
    text: string;
    /**
     * 画板落点（首行基线锚点）。
     */
    anchor: Vec2;
}

/**
 * 文本编辑会话状态机（纯类，零 DOM）。
 */
export class TextEditSession {
    /**
     * 是否处于编辑态。
     */
    public editing = false;

    /**
     * 画板落点。
     */
    public anchor: Vec2 = [0, 0];

    /**
     * 当前文本值。
     */
    public value = '';

    /**
     * 开始编辑（点击落点）。
     *
     * @param point - 画板落点。
     */
    public begin(point: Vec2): void {
        this.editing = true;
        this.anchor = point;
        this.value = '';
    }

    /**
     * 输入文本（编辑态才生效）。
     *
     * @param value - 输入框当前值。
     */
    public input(value: string): void {
        if (this.editing) {
            this.value = value;
        }
    }

    /**
     * 提交：全空白（仅空白字符）拒绝，返回 null 并保持编辑态（用户可继续输入）； 非空返回提交结果并回到空闲态。
     *
     * @returns 提交结果；空白文本返回 null。
     */
    public confirm(): TextCommit | null {
        if (!this.editing) {
            return null;
        }
        if (this.value.trim().length === 0) {
            // 空文本不生成图元；保持编辑态让用户继续输入或显式取消。
            return null;
        }
        this.editing = false;
        return {text: this.value, anchor: this.anchor};
    }

    /**
     * 取消（Esc）：丢弃文本回到空闲态。
     */
    public cancel(): void {
        this.editing = false;
        this.value = '';
    }
}

/**
 * 文本工具：点击落点叠 textarea 编辑，提交生成 <text> 图元。
 */
export class TextTool implements VectorTool {
    /**
     * 工具 id。
     */
    readonly id = 'text' as const;

    /**
     * 官方图标文件名。
     */
    readonly icon = 'vector-text.svg';

    /**
     * 中文工具名。
     */
    readonly labelKey = 'paint.tools.text';

    /**
     * 画布光标（官方 text 光标语义）。
     */
    readonly cursor = 'text';

    /**
     * 工具上下文（activate 时注入）。
     */
    private _context: VectorToolContext | null = null;

    /**
     * 编辑会话。
     */
    private readonly _session = new TextEditSession();

    /**
     * 叠层输入框（编辑期间存在，提交/取消/停用移除）。
     */
    private _textarea: HTMLTextAreaElement | null = null;

    /**
     * 延迟开输入框的定时器（deactivate 时清掉，避免停用后还往宿主里挂 DOM）。
     */
    private _openTimer: number | null = null;

    /**
     * 是否可用（本工具已实现）。
     *
     * @returns 恒真。
     */
    isAvailable(): boolean {
        return true;
    }

    /**
     * 激活：注入上下文。
     *
     * @param context - 工具上下文。
     */
    activate(context: VectorToolContext): void {
        this._context = context;
    }

    /**
     * 停用：未提交文本按「点击别处」提交（避免丢字；空文本直接取消， 不留挂起的编辑会话），并移除输入框。
     */
    deactivate(): void {
        if (this._session.editing && (this._textarea?.value ?? '').trim().length === 0) {
            this._session.cancel();
        } else {
            this._commitIfEditing();
        }
        this._clearOpenTimer();
        this._removeTextarea();
        this._context = null;
    }

    /**
     * 指针按下：编辑中 → 提交并吞掉本次点击（空文本直接取消，不占住会话）； 空闲 → 在落点开始编辑。
     *
     * @param event - 画板坐标事件。
     */
    onPointerDown(event: VectorPointerEvent): void {
        const context = this._context;
        if (context === null || event.buttons === 0) {
            return;
        }
        if (this._session.editing) {
            // 点击别处提交；同一次点击不再开新编辑（官方语义）。
            if ((this._textarea?.value ?? '').trim().length === 0) {
                this._session.cancel();
                this._removeTextarea();
            } else {
                this._commitIfEditing();
            }
            return;
        }
        this._session.begin(event.point);
        // 延迟到本次点击的焦点默认行为落定后再叠输入框：mousedown 会把焦点 从 textarea 抢回画布宿主，同一拍里开框会立刻失焦被清掉。
        this._clearOpenTimer();
        this._openTimer = window.setTimeout(() => {
            this._openTimer = null;
            this._openTextarea();
        }, 0);
    }

    /**
     * 键盘：Esc 取消编辑并清输入框（画布转发来的按键；textarea 内的按键 由输入框自己的监听处理，画布侧对 INPUT/TEXTAREA 目标不转发）。
     *
     * @param event - 键盘事件快照。
     */
    onKeyDown(event: VectorKeyEvent): void {
        if (event.key === 'Escape' && this._session.editing) {
            this._session.cancel();
            this._clearOpenTimer();
            this._removeTextarea();
        }
    }

    /**
     * 提交编辑（有会话且非空才生成图元）。
     */
    private _commitIfEditing(): void {
        const context = this._context;
        if (context === null) {
            this._session.cancel();
            return;
        }
        if (this._textarea !== null) {
            this._session.input(this._textarea.value);
        }
        const commit = this._session.confirm();
        this._removeTextarea();
        if (commit === null) {
            return;
        }
        const element = buildTextElement(
            commit,
            context.fillColor,
            context.strokeColor,
            context.strokeWidth
        );
        context.document.createItem(element);
        // 新图元保持选中，撤销栈记「改动后」快照（undo 即回改动前）。
        const newId = element.getAttribute('data-tesslo-id') ?? '';
        if (newId !== '') {
            context.selection.replace([newId]);
        }
        context.commitChange();
        context.requestRender();
    }

    /**
     * 在画布宿主上叠绝对定位 textarea（DOM 方式，不走 Vue）。
     */
    private _openTextarea(): void {
        const context = this._context;
        if (context === null || this._textarea !== null || !this._session.editing) {
            // 会话已被取消/提交（延迟期间 Esc 或切工具）：不再叠输入框。
            return;
        }
        // 宿主 = helperLayer 所属 svg 的父元素（VectorCanvas 的画布 div）。
        const svg = context.helperLayer.ownerSVGElement;
        const host = svg?.parentElement;
        if (svg === null || svg === undefined || host === null || host === undefined) {
            return;
        }
        const textarea = document.createElement('textarea');
        // 画板落点 → 宿主内 CSS 坐标：按 svg 显示尺寸与画板宽等比换算。
        const rect = svg.getBoundingClientRect();
        const scale = rect.width > 0 ? rect.width / ARTBOARD_WIDTH : 1;
        textarea.style.position = 'absolute';
        textarea.style.left = `${(this._session.anchor[0] / ARTBOARD_WIDTH) * rect.width}px`;
        textarea.style.top = `${(this._session.anchor[1] / ARTBOARD_WIDTH) * rect.height}px`;
        textarea.style.width = `${Math.max(rect.width - (this._session.anchor[0] / ARTBOARD_WIDTH) * rect.width, 80)}px`;
        textarea.style.height = `${TEXT_DEFAULT_FONT_SIZE * TEXT_LINE_HEIGHT_RATIO * scale * 1.6}px`;
        textarea.style.margin = '0';
        textarea.style.border = 'none';
        textarea.style.outline = 'none';
        textarea.style.background = 'none';
        textarea.style.resize = 'none';
        textarea.style.overflow = 'hidden';
        textarea.style.whiteSpace = 'pre';
        textarea.style.fontFamily = TEXT_FONT_FAMILY;
        textarea.style.fontSize = `${TEXT_DEFAULT_FONT_SIZE * scale}px`;
        textarea.style.lineHeight = `${TEXT_DEFAULT_FONT_SIZE * TEXT_LINE_HEIGHT_RATIO * scale}px`;
        textarea.setAttribute('aria-label', t('paint.textInputAria'));
        textarea.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
                // Enter 提交（多行用 tspan 表达，输入以单行为主）。
                event.preventDefault();
                this._commitIfEditing();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                this._session.cancel();
                this._removeTextarea();
                // 焦点还给画布，连续操作不中断。
                (host as HTMLElement).focus();
            }
        });
        textarea.addEventListener('blur', () => {
            // 点击别处导致失焦：空文本直接取消（不留挂起会话），非空走提交链路。
            if (!this._session.editing) {
                return;
            }
            if ((this._textarea?.value ?? '').trim().length === 0) {
                this._session.cancel();
                this._removeTextarea();
            } else {
                this._commitIfEditing();
            }
        });
        this._textarea = textarea;
        host.appendChild(textarea);
        textarea.focus();
    }

    /**
     * 移除叠层输入框（无输入框为空操作）。
     */
    private _removeTextarea(): void {
        if (this._textarea !== null) {
            this._textarea.remove();
            this._textarea = null;
        }
    }

    /**
     * 清掉延迟开框的定时器（Esc/停用/重新开框前调用）。
     */
    private _clearOpenTimer(): void {
        if (this._openTimer !== null) {
            window.clearTimeout(this._openTimer);
            this._openTimer = null;
        }
    }
}

/**
 * 构建文本图元元素：多行按 \n 拆 tspan（首行基线在落点，行距 = 字号 × 系数）。
 *
 * @param commit - 提交结果。
 * @param fillColor - 当前填充色。
 * @param strokeColor - 当前轮廓色。
 * @param strokeWidth - 描边宽度（画板单位）。
 * @returns Text 元素（未登记 data-tesslo-id，由 document.createItem 登记）。
 */
function buildTextElement(
    commit: TextCommit,
    fillColor: string | null,
    strokeColor: string | null,
    strokeWidth: number
): SVGTextElement {
    const element = document.createElementNS(SVG_NAMESPACE, 'text');
    const lines = commit.text.split('\n');
    const anchorX = commit.anchor[0];
    const anchorY = commit.anchor[1];
    if (lines.length === 1) {
        element.setAttribute('x', String(anchorX));
        element.setAttribute('y', String(anchorY));
        // 单行直接写 textContent（多行走 tspan 分支逐行定位）。
        element.textContent = commit.text;
    } else {
        for (let i = 0; i < lines.length; i += 1) {
            const tspan = document.createElementNS(SVG_NAMESPACE, 'tspan');
            tspan.setAttribute('x', String(anchorX));
            tspan.setAttribute(
                'y',
                String(anchorY + i * TEXT_DEFAULT_FONT_SIZE * TEXT_LINE_HEIGHT_RATIO)
            );
            tspan.textContent = lines[i] ?? '';
            element.appendChild(tspan);
        }
    }
    element.setAttribute('font-family', TEXT_FONT_FAMILY);
    element.setAttribute('font-size', String(TEXT_DEFAULT_FONT_SIZE));
    element.setAttribute('fill', fillColor ?? 'none');
    if (strokeColor !== null && strokeWidth > 0) {
        element.setAttribute('stroke', strokeColor);
        element.setAttribute('stroke-width', String(strokeWidth));
    }
    return element;
}

/**
 * 文本工具实例（注册表用）。
 */
export const textTool: VectorTool = new TextTool();
