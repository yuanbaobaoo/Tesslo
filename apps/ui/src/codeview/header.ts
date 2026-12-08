// 生成文件的固定头部：值类型、运行时契约、转换函数声明。
//
// 每个发射文件都自带这份头部，保证单独拷出去也能过 `tsc --strict`；
// 方言成员与 `dialect.ts` 的调用路径一一对应。生成物只做展示、从不执行，
// 运行语义仍在 Rust 核心（N3-C0 报告 §3.1 的架构决策）。

/**
 * 文件横幅：贴在固定头之前。
 */
export const FILE_BANNER =
    '// 本文件由 Tesslo 依据积木自动生成，仅作展示，从不执行；\n' +
    '// 运行语义在引擎核心（Rust VM）。请勿手改，也不要把它接进任何运行环境。';

/**
 * 固定头文本：`type Value`、`interface TessloRuntime`、转换函数声明与 顶层 `rt` 声明。以 `export {}`
 * 收尾，保证文件是模块、多文件同编译不冲突。
 */
export const RUNTIME_HEADER = `type Value = number | string | boolean;

interface TessloRuntime {
    // 运动
    moveSteps(steps: Value): void;
    turnRight(degrees: Value): void;
    turnLeft(degrees: Value): void;
    goTo(target: Value): void;
    goToXY(x: Value, y: Value): void;
    glideTo(seconds: Value, target: Value): Promise<void>;
    glideToXY(seconds: Value, x: Value, y: Value): Promise<void>;
    pointInDirection(direction: Value): void;
    pointTowards(target: Value): void;
    changeXBy(dx: Value): void;
    setX(x: Value): void;
    changeYBy(dy: Value): void;
    setY(y: Value): void;
    ifOnEdgeBounce(): void;
    setRotationStyle(style: Value): void;
    x(): Value;
    y(): Value;
    direction(): Value;

    // 外观
    say(message: Value): void;
    sayForSecs(message: Value, seconds: Value): Promise<void>;
    think(message: Value): void;
    thinkForSecs(message: Value, seconds: Value): Promise<void>;
    switchCostume(costume: Value): void;
    nextCostume(): void;
    switchBackdrop(backdrop: Value): void;
    switchBackdropAndWait(backdrop: Value): Promise<void>;
    nextBackdrop(): void;
    changeSizeBy(delta: Value): void;
    setSize(size: Value): void;
    changeEffect(effect: Value, delta: Value): void;
    setEffect(effect: Value, value: Value): void;
    clearGraphicEffects(): void;
    show(): void;
    hide(): void;
    goToFront(): void;
    goToBack(): void;
    goForwardLayers(layers: Value): void;
    goBackwardLayers(layers: Value): void;
    costumeNumberName(option: Value): Value;
    backdropNumberName(option: Value): Value;
    size(): Value;

    // 声音
    startSound(sound: Value): void;
    playSoundUntilDone(sound: Value): Promise<void>;
    stopAllSounds(): void;
    changeSoundEffect(effect: Value, delta: Value): void;
    setSoundEffect(effect: Value, value: Value): void;
    clearSoundEffects(): void;
    changeVolumeBy(volume: Value): void;
    setVolumeTo(volume: Value): void;
    volume(): Value;

    // 控制
    createCloneOf(target: Value): void;
    stopAll(): void;
    stopOtherScripts(): void;
    incrCounter(): void;
    clearCounter(): void;
    counter(): Value;
    yield(): Promise<void>;

    // 侦测
    touchingObject(target: Value): Value;
    touchingColor(color: Value): Value;
    colorIsTouchingColor(color: Value, color2: Value): Value;
    distanceTo(target: Value): Value;
    ask(question: Value): Promise<void>;
    answer(): Value;
    keyPressed(key: Value): Value;
    mouseDown(): Value;
    mouseX(): Value;
    mouseY(): Value;
    setDragMode(mode: Value): void;
    loudness(): Value;
    loud(): Value;
    timer(): Value;
    resetTimer(): void;
    of(target: Value, property: Value): Value;
    current(unit: Value): Value;
    daysSince2000(): Value;
    isOnline(): Value;
    userId(): Value;
    username(): Value;

    // 运算
    greaterThan(a: Value, b: Value): Value;
    lessThan(a: Value, b: Value): Value;
    equals(a: Value, b: Value): Value;
    add(a: Value, b: Value): Value;
    subtract(a: Value, b: Value): Value;
    multiply(a: Value, b: Value): Value;
    divide(a: Value, b: Value): Value;
    random(from: Value, to: Value): Value;
    and(a: Value, b: Value): Value;
    or(a: Value, b: Value): Value;
    not(a: Value): Value;
    join(a: Value, b: Value): Value;
    letterOf(index: Value, text: Value): Value;
    lengthOf(text: Value): Value;
    contains(text: Value, sub: Value): Value;
    mod(a: Value, b: Value): Value;
    round(n: Value): Value;
    mathOp(fn: Value, n: Value): Value;

    // 广播
    broadcast(name: Value): void;
    broadcastAndWait(name: Value): Promise<void>;

    // 事件注册（帽子积木）
    whenFlagClicked(body: () => Promise<void>): void;
    whenKeyPressed(key: Value, body: () => Promise<void>): void;
    whenThisSpriteClicked(body: () => Promise<void>): void;
    whenStageClicked(body: () => Promise<void>): void;
    whenBackdropSwitchesTo(backdrop: Value, body: () => Promise<void>): void;
    whenBroadcastReceived(name: Value, body: () => Promise<void>): void;
    whenCloneStarts(body: () => Promise<void>): void;
    whenGreaterThan(option: Value, value: Value, body: () => Promise<void>): void;
    whenTouchingObject(target: Value, body: () => Promise<void>): void;

    // 显示方言的内部辅助（旧工程兼容 / 引擎 no-op 的占位）
    noop(opcode: string): void;
    menuValue(value: Value): Value;

    // 变量与列表（键是「名→ID 表」解析出的显示键；同名带 #ID 后缀）
    showVariable(key: string): void;
    hideVariable(key: string): void;
    showList(key: string): void;
    hideList(key: string): void;
    readonly variables: {
        get(key: string): Value;
        set(key: string, value: Value): void;
        change(key: string, delta: Value): void;
    };
    readonly lists: {
        add(key: string, value: Value): void;
        delete(key: string, index: string): void;
        deleteAll(key: string): void;
        insert(key: string, index: string, value: Value): void;
        replace(key: string, index: string, value: Value): void;
        item(key: string, index: string): Value;
        itemNumber(key: string, value: Value): Value;
        length(key: string): Value;
        contents(key: string): Value;
        contains(key: string, value: Value): Value;
    };
    // 列表下标：接受 1 基数字与 all / last / random / any 哨兵（方言表的 listIndex 口径）
    listIndex(value: Value): string;

    // 画笔
    readonly pen: {
        clear(): void;
        stamp(): void;
        down(): void;
        up(): void;
        setColor(color: Value): void;
        setSize(size: Value): void;
        changeSizeBy(delta: Value): void;
        setShade(shade: Value): void;
        changeShadeBy(delta: Value): void;
        setHue(hue: Value): void;
        changeHueBy(delta: Value): void;
        setColorParam(param: Value, value: Value): void;
        changeColorParam(param: Value, delta: Value): void;
    };

    // 音乐
    readonly music: {
        playDrumForBeats(drum: Value, beats: Value): Promise<void>;
        playMidiDrumForBeats(drum: Value, beats: Value): Promise<void>;
        restForBeats(beats: Value): Promise<void>;
        playNoteForBeats(note: Value, beats: Value): Promise<void>;
        setInstrument(instrument: Value): void;
        setMidiInstrument(instrument: Value): void;
        setTempo(tempo: Value): void;
        changeTempo(delta: Value): void;
        tempo(): Value;
    };
}

declare function toNumber(value: Value): number;
declare function toBoolean(value: Value): boolean;
declare function toString(value: Value): string;
declare function compare(a: Value, b: Value): number;
declare function listIndex(value: Value): string;

// 顶层 rt：本文件对应目标的运行时实例（展示口径；实际的注册与求值在核心里）。
declare const rt: TessloRuntime;

export {};
`;
