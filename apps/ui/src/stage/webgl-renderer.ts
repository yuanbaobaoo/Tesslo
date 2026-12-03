// WebGL 舞台后端：按 Rust 显示列表画纹理四边形。
//
// 画笔层仍是 2D 离屏画布，每帧上传为纹理插在舞台与角色之间；气泡画在
// 上层 2D 覆盖画布。SVG/PNG 造型在首次使用时上传纹理。
import type {Frame, RenderOp} from '@/engine';

import {readTokenColor} from '../styles/token-color.ts';
import {
    STAGE_HEIGHT,
    STAGE_WIDTH,
    drawStampIntoPenLayer,
    traceRoundedRect
} from './canvas-renderer.ts';
import {formatRgba} from './color.ts';
import type {ProjectSkins, Skin} from './project-skins.ts';
import {TEXTURE_REUSE_KEEP, textureReusePlan, type TextureSource} from './texture-cache.ts';

/**
 * 画笔历史上限（与 Canvas2D 渲染器一致，超限裁最旧）。
 */
const PEN_HISTORY_MAX = 20_000;

/**
 * 3×3 列主序矩阵。
 */
type Mat3 = Float32Array;

/**
 * 矩阵乘法 `a * b`（列主序）。
 */
const multiply = (a: Mat3, b: Mat3): Mat3 => {
    const out = new Float32Array(9);
    for (let column = 0; column < 3; column += 1) {
        for (let row = 0; row < 3; row += 1) {
            out[column * 3 + row] =
                a[row]! * b[column * 3]! +
                a[3 + row]! * b[column * 3 + 1]! +
                a[6 + row]! * b[column * 3 + 2]!;
        }
    }
    return out;
};

/**
 * 平移矩阵。
 */
const translation = (x: number, y: number): Mat3 => new Float32Array([1, 0, 0, 0, 1, 0, x, y, 1]);

/**
 * 旋转矩阵（弧度，屏幕坐标顺时针）。
 */
const rotation = (angle: number): Mat3 => {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return new Float32Array([cos, sin, 0, -sin, cos, 0, 0, 0, 1]);
};

/**
 * 缩放矩阵。
 */
const scaling = (x: number, y: number): Mat3 => new Float32Array([x, 0, 0, 0, y, 0, 0, 0, 1]);

/**
 * 像素坐标 → 裁剪空间。
 */
const BASE: Mat3 = new Float32Array([2 / STAGE_WIDTH, 0, 0, 0, -2 / STAGE_HEIGHT, 0, -1, 1, 1]);

const VERTEX_SOURCE = `
attribute vec2 a_position;
attribute vec2 a_uv;
uniform mat3 u_matrix;
varying vec2 v_uv;
void main() {
    vec3 position = u_matrix * vec3(a_position, 1.0);
    gl_Position = vec4(position.xy, 0.0, 1.0);
    v_uv = a_uv;
}`;

const FRAGMENT_SOURCE = `
precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_texture;
uniform float u_alpha;
uniform float u_brightness;
void main() {
    vec4 color = texture2D(u_texture, v_uv);
    color.rgb *= (1.0 + u_brightness / 100.0);
    gl_FragColor = vec4(color.rgb, color.a * u_alpha);
}`;

/**
 * 编译着色器。
 */
const compile = (gl: WebGLRenderingContext, type: number, source: string): WebGLShader => {
    const shader = gl.createShader(type);
    if (shader === null) {
        throw new Error('无法创建着色器');
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader) ?? '';
        gl.deleteShader(shader);
        throw new Error(`着色器编译失败：${log}`);
    }
    return shader;
};

/**
 * WebGL 舞台渲染器。
 */
export class WebGLRenderer {
    /**
     * 渲染器类型（UI 显示用）。
     */
    public readonly kind = 'webgl' as const;
    /**
     * 主画布。
     */
    private readonly canvas: HTMLCanvasElement;
    /**
     * 气泡覆盖画布。
     */
    private readonly overlay: HTMLCanvasElement;
    /**
     * WebGL 上下文。
     */
    private readonly gl: WebGLRenderingContext;
    /**
     * 着色器程序。
     */
    private readonly program: WebGLProgram;
    /**
     * 顶点缓冲（位置 + UV）。
     */
    private readonly buffer: WebGLBuffer;
    /**
     * 纹理缓存（按 md5ext）。
     */
    private readonly textures = new Map<string, WebGLTexture>();
    /**
     * 各缓存纹理的上传源图片（同 md5ext 原地覆盖素材后按图片身份失效缓存）。
     */
    private readonly textureSources = new Map<string, TextureSource>();
    /**
     * 画笔层。
     */
    private readonly penCanvas: HTMLCanvasElement;
    /**
     * 画笔上下文。
     */
    private readonly penContext: CanvasRenderingContext2D;
    /**
     * 画笔纹理。
     */
    private readonly penTexture: WebGLTexture;
    /**
     * 覆盖层上下文。
     */
    private readonly overlayContext: CanvasRenderingContext2D;
    /**
     * 累计画笔命令（resize 重建画笔层后按历史重放，笔迹与图章不丢）。
     */
    private penHistory: Array<Frame['commands'][number]> = [];
    /**
     * 最近一帧的皮肤表（重放图章时按造型素材键取图）。
     */
    private lastSkins: ProjectSkins | null = null;
    /**
     * 设备像素比。
     */
    private ratio = 1;

    /**
     * @param canvas - 主画布。
     * @param overlay - 气泡覆盖画布。
     */
    public constructor(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement) {
        const attributes: WebGLContextAttributes = {alpha: true, premultipliedAlpha: true};
        const gl = (canvas.getContext('webgl2', attributes) ??
            canvas.getContext('webgl', attributes)) as WebGLRenderingContext | null;
        if (gl === null) {
            throw new Error('WebGL 不可用');
        }
        const overlayContext = overlay.getContext('2d');
        if (overlayContext === null) {
            throw new Error('无法创建覆盖画布');
        }
        this.canvas = canvas;
        this.overlay = overlay;
        this.gl = gl;
        this.overlayContext = overlayContext;
        const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SOURCE);
        const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SOURCE);
        const program = gl.createProgram();
        if (program === null) {
            throw new Error('无法创建着色器程序');
        }
        gl.attachShader(program, vertex);
        gl.attachShader(program, fragment);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error(`着色器链接失败：${gl.getProgramInfoLog(program) ?? ''}`);
        }
        this.program = program;
        // 单位四边形：两个三角形，UV 与位置一致（配合 flipY）。
        const vertices = new Float32Array([0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 1, 1, 1]);
        const buffer = gl.createBuffer();
        if (buffer === null) {
            throw new Error('无法创建顶点缓冲');
        }
        this.buffer = buffer;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
        const penCanvas = document.createElement('canvas');
        const penContext = penCanvas.getContext('2d');
        if (penContext === null) {
            throw new Error('无法创建画笔层');
        }
        this.penCanvas = penCanvas;
        this.penContext = penContext;
        const penTexture = gl.createTexture();
        if (penTexture === null) {
            throw new Error('无法创建画笔纹理');
        }
        this.penTexture = penTexture;
        this.configureTexture(penTexture);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        this.resize();
    }

    /**
     * 按设备像素比重建画布与画笔层；重建后按历史重放画笔命令。
     */
    public resize(): void {
        this.ratio = Math.min(window.devicePixelRatio || 1, 3);
        const width = Math.round(STAGE_WIDTH * this.ratio);
        const height = Math.round(STAGE_HEIGHT * this.ratio);
        this.canvas.width = width;
        this.canvas.height = height;
        this.overlay.width = width;
        this.overlay.height = height;
        this.penCanvas.width = width;
        this.penCanvas.height = height;
        const overlayContext = this.overlayContext;
        overlayContext.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
        this.penContext.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
        this.gl.viewport(0, 0, width, height);
        // 帧命令是消费式的，重建画笔层会把已消费的笔迹/图章一并清掉；
        // 与 Canvas2D 后端一样按历史重放一次补回来。
        const skins = this.lastSkins;
        if (skins !== null) {
            for (const command of this.penHistory) {
                this.paintPenCommand(command, skins);
            }
        }
    }

    /**
     * WebGL 暂不支持颜色侦测（ArkWeb 无 WebGL，实际回退 Canvas2D）。
     */
    public colorProbe(
        _targetId: string,
        _first: number,
        _second: number,
        _tolerance: number
    ): boolean {
        return false;
    }

    /**
     * 清空画笔层。
     */
    public clearPen(): void {
        this.penHistory = [];
        this.penContext.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    }

    /**
     * 画一帧。
     *
     * @param frame - 核心帧。
     * @param skins - 皮肤表。
     * @param ops - 显示列表。
     * @param overrides - 拖拽预览：目标 ID → 临时坐标。
     */
    public draw(
        frame: Frame,
        skins: ProjectSkins,
        ops: readonly RenderOp[],
        overrides?: ReadonlyMap<string, {x: number; y: number}>
    ): void {
        const gl = this.gl;
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        this.lastSkins = skins;
        this.applyPenCommands(frame.commands, skins);
        gl.useProgram(this.program);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        const position = gl.getAttribLocation(this.program, 'a_position');
        const uv = gl.getAttribLocation(this.program, 'a_uv');
        gl.enableVertexAttribArray(position);
        gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(uv);
        gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 16, 8);
        const matrix = gl.getUniformLocation(this.program, 'u_matrix');
        const alpha = gl.getUniformLocation(this.program, 'u_alpha');
        const brightness = gl.getUniformLocation(this.program, 'u_brightness');
        let penUploaded = false;
        for (const op of ops) {
            if (op.isStage) {
                const skin = skins.getById(op.skin);
                if (skin !== undefined) {
                    this.drawTexture(
                        skin,
                        multiply(BASE, scaling(STAGE_WIDTH, STAGE_HEIGHT)),
                        1,
                        0,
                        matrix,
                        alpha,
                        brightness
                    );
                }
                // 舞台之后、角色之前画画笔层。
                if (!penUploaded) {
                    this.uploadPen();
                    penUploaded = true;
                    this.drawTextureRaw(
                        this.penTexture,
                        multiply(BASE, scaling(STAGE_WIDTH, STAGE_HEIGHT)),
                        matrix,
                        alpha,
                        brightness
                    );
                }
                continue;
            }
            const skin = skins.getById(op.skin);
            if (skin === undefined) {
                continue;
            }
            if (!penUploaded) {
                this.uploadPen();
                penUploaded = true;
                this.drawTextureRaw(
                    this.penTexture,
                    multiply(BASE, scaling(STAGE_WIDTH, STAGE_HEIGHT)),
                    matrix,
                    alpha,
                    brightness
                );
            }
            const inv = 1 / skin.bitmapResolution;
            const override = overrides?.get(op.targetId);
            const x = override === undefined ? op.x : override.x;
            const y = override === undefined ? op.y : override.y;
            let transform = multiply(BASE, translation(STAGE_WIDTH / 2 + x, STAGE_HEIGHT / 2 - y));
            transform = multiply(transform, rotation(op.angle));
            transform = multiply(transform, scaling(op.scaleX, op.scaleY));
            transform = multiply(
                transform,
                translation(-skin.rotationCenterX * inv, -skin.rotationCenterY * inv)
            );
            transform = multiply(transform, scaling(skin.width * inv, skin.height * inv));
            this.drawTexture(skin, transform, op.alpha, op.brightness, matrix, alpha, brightness);
        }
        this.drawOverlay(frame);
    }

    /**
     * 画一个皮肤。
     */
    private drawTexture(
        skin: Skin,
        transform: Mat3,
        opacity: number,
        brightnessValue: number,
        matrix: WebGLUniformLocation | null,
        alpha: WebGLUniformLocation | null,
        brightness: WebGLUniformLocation | null
    ): void {
        const texture = this.textureOf(skin);
        this.drawTextureRaw(
            texture,
            transform,
            matrix,
            alpha,
            brightness,
            opacity,
            brightnessValue
        );
    }

    /**
     * 用已绑定纹理画一个四边形。
     */
    private drawTextureRaw(
        texture: WebGLTexture,
        transform: Mat3,
        matrix: WebGLUniformLocation | null,
        alphaLocation: WebGLUniformLocation | null,
        brightnessLocation: WebGLUniformLocation | null,
        opacity = 1,
        brightnessValue = 0
    ): void {
        const gl = this.gl;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniformMatrix3fv(matrix, false, transform);
        gl.uniform1f(alphaLocation, opacity);
        gl.uniform1f(brightnessLocation, brightnessValue);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    /**
     * 取（或创建）皮肤纹理。
     */
    private textureOf(skin: Skin): WebGLTexture {
        const existing = this.textures.get(skin.md5ext);
        if (
            existing !== undefined &&
            textureReusePlan(this.textureSources.get(skin.md5ext), skin.image) ===
                TEXTURE_REUSE_KEEP
        ) {
            return existing;
        }
        // 画板对同 md5ext 原地覆盖素材时皮肤表会换新图片对象：旧纹理必须删除重传，
        // 否则舞台永远显示旧位图并按新皮肤几何拉伸（原内容放大裁切、新图元不可见）。
        if (existing !== undefined) {
            this.gl.deleteTexture(existing);
        }
        const gl = this.gl;
        const texture = gl.createTexture();
        if (texture === null) {
            throw new Error('无法创建纹理');
        }
        this.configureTexture(texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, skin.image);
        this.textures.set(skin.md5ext, texture);
        this.textureSources.set(skin.md5ext, skin.image);
        return texture;
    }

    /**
     * 纹理参数（NPOT 用 CLAMP + LINEAR）。
     */
    private configureTexture(texture: WebGLTexture): void {
        const gl = this.gl;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }

    /**
     * 上传画笔层。
     */
    private uploadPen(): void {
        const gl = this.gl;
        gl.bindTexture(gl.TEXTURE_2D, this.penTexture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.penCanvas);
    }

    /**
     * 画气泡（上层 2D）。
     */
    private drawOverlay(frame: Frame): void {
        const context = this.overlayContext;
        context.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
        for (const target of frame.targets) {
            if (!target.isStage && target.visible && target.say !== '') {
                this.drawBubble(target.x, target.y, target.say);
            }
        }
    }

    /**
     * 说话气泡。
     */
    private drawBubble(x: number, y: number, text: string): void {
        const context = this.overlayContext;
        context.save();
        context.font = '14px "Helvetica Neue", Helvetica, Arial, sans-serif';
        const maxWidth = 170;
        const lines: string[] = [];
        let line = '';
        for (const char of text) {
            const candidate = line + char;
            if (context.measureText(candidate).width > maxWidth && line !== '') {
                lines.push(line);
                line = char;
            } else {
                line = candidate;
            }
        }
        if (line !== '') {
            lines.push(line);
        }
        const width = Math.min(
            maxWidth + 16,
            Math.max(40, ...lines.map(item => context.measureText(item).width)) + 16
        );
        const height = lines.length * 18 + 14;
        const centerX = STAGE_WIDTH / 2 + x;
        const centerY = STAGE_HEIGHT / 2 - y - 60;
        const left = Math.min(Math.max(4, centerX - width / 2), STAGE_WIDTH - width - 4);
        const top = Math.min(Math.max(4, centerY - height), STAGE_HEIGHT - height - 4);
        context.fillStyle = readTokenColor('--t-ui-white');
        context.strokeStyle = readTokenColor('--t-ui-black-transparent');
        context.lineWidth = 1;
        context.beginPath();
        traceRoundedRect(context, left, top, width, height, 8);
        context.fill();
        context.stroke();
        context.fillStyle = readTokenColor('--t-text-primary');
        context.textBaseline = 'top';
        lines.forEach((item, index) => {
            context.fillText(item, left + 8, top + 7 + index * 18);
        });
        context.restore();
    }

    /**
     * 画笔命令 → 2D 画笔层（图章按姿态 drawImage，走与 Canvas2D 同一实现）； 同时按调用顺序累计历史，供 resize 重建画笔层后重放。
     *
     * @param commands - 本拍命令。
     * @param skins - 皮肤表（图章按造型素材键取图）。
     */
    private applyPenCommands(commands: Frame['commands'], skins: ProjectSkins): void {
        const context = this.penContext;
        for (const command of commands) {
            if (command.kind === 'clear') {
                this.penHistory = [];
                context.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
                continue;
            }
            this.penHistory.push(command);
            this.paintPenCommand(command, skins);
        }
        // 上限保护，避免长跑无限增长（与 Canvas2D 渲染器同款）。
        if (this.penHistory.length > PEN_HISTORY_MAX) {
            this.penHistory = this.penHistory.slice(-PEN_HISTORY_MAX);
        }
    }

    /**
     * 画单条画笔命令（点 / 线 / 图章；历史重放与实时绘制共用）。
     *
     * @param command - 画笔命令。
     * @param skins - 皮肤表（图章按造型素材键取图）。
     */
    private paintPenCommand(command: Frame['commands'][number], skins: ProjectSkins): void {
        const context = this.penContext;
        if (command.kind === 'stamp') {
            drawStampIntoPenLayer(context, command, skins);
            return;
        }
        // 历史里不会有 clear（收到即清空历史）；类型上仍要排除。
        if (command.kind === 'clear') {
            return;
        }
        const x1 = STAGE_WIDTH / 2 + command.x1;
        const y1 = STAGE_HEIGHT / 2 - command.y1;
        const radius = Math.max(command.diameter / 2, 0.5);
        context.fillStyle = formatRgba(command.color);
        context.strokeStyle = formatRgba(command.color);
        context.lineWidth = Math.max(command.diameter, 1);
        context.lineCap = 'round';
        if (command.kind === 'dot') {
            context.beginPath();
            context.arc(x1, y1, radius, 0, Math.PI * 2);
            context.fill();
            return;
        }
        context.beginPath();
        context.moveTo(x1, y1);
        context.lineTo(STAGE_WIDTH / 2 + command.x2, STAGE_HEIGHT / 2 - command.y2);
        context.stroke();
    }
}
