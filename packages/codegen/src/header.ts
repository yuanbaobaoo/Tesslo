// 代码视图的固定头部：值类型、运行时契约、转换函数。
//
// 生成出来的 TypeScript 只做"读得懂"的调用，不在这里实现语义——语义在
// 核心（Rust）里；这一层是"同一份作品的可读投影"。

/** 生成文件共用的运行时契约（`./runtime` 模块）。 */
export const RUNTIME_HEADER = `// 由 Tesslo 依据积木生成，请勿手改。
// 运行语义在引擎核心；这里只保留可读的调用顺序。

export type Value = number | string | boolean;

export interface TessloRuntime {
    // 运动
    moveSteps(steps: Value): void;
    turnRight(degrees: Value): void;
    turnLeft(degrees: Value): void;
    goToXY(x: Value, y: Value): void;
    changeX(dx: Value): void;
    setX(x: Value): void;
    changeY(dy: Value): void;
    setY(y: Value): void;
    pointInDirection(direction: Value): void;
    setRotationStyle(style: string): void;
    glideToXY(seconds: Value, x: Value, y: Value): Promise<void>;
    goToFront(): void;
    goToBack(): void;
    moveForward(layers: Value): void;
    moveBackward(layers: Value): void;
    x(): Value;
    y(): Value;
    direction(): Value;

    // 外观
    say(message: Value): void;
    think(message: Value): void;
    switchCostume(name: Value): void;
    nextCostume(): void;
    show(): void;
    hide(): void;
    setSize(size: Value): void;
    changeSize(delta: Value): void;
    setEffect(effect: string, value: Value): void;
    changeEffect(effect: string, delta: Value): void;
    clearEffects(): void;
    costumeNumber(): Value;
    costumeName(): Value;

    // 运算
    join(first: Value, second: Value): Value;
    letterOf(index: Value, text: Value): Value;
    length(text: Value): Value;
    contains(text: Value, sub: Value): Value;
    switchBackdrop(name: Value): void;
    nextBackdrop(): void;

    // 数据
    readonly variables: {
        get(name: string): Value;
        set(name: string, value: Value): void;
        change(name: string, delta: Value): void;
    };
    readonly lists: {
        item(name: string, index: Value): Value;
        length(name: string): Value;
        add(name: string, value: Value): void;
        remove(name: string, index: Value): void;
        removeAll(name: string): void;
        insert(name: string, index: Value, value: Value): void;
        replace(name: string, index: Value, value: Value): void;
        contents(name: string): Value;
        indexOf(name: string, value: Value): Value;
        contains(name: string, value: Value): Value;
    };

    // 控制
    wait(seconds: Value): Promise<void>;
    yield(): Promise<void>;
    // 官方取值：all / this script / other scripts in sprite
    stop(option: string): void;

    // 事件与侦测
    broadcast(name: string): void;
    broadcastAndWait(name: string): Promise<void>;
    createClone(name: string): void;
    deleteThisClone(): void;
    distanceTo(target: string): Value;
    ask(question: Value): Promise<Value>;
    answer(): Value;
    timer(): Value;
    mouseX(): Value;
    mouseY(): Value;
    mouseDown(): Value;
    keyPressed(key: Value): Value;

    // 画笔
    readonly pen: {
        down(): void;
        up(): void;
        clear(): void;
        setSize(size: Value): void;
        changeSize(delta: Value): void;
        setColorParam(param: string, value: Value): void;
        changeColorParam(param: string, delta: Value): void;
    };
}

/** 数值转换（与核心 Cast 一致）。 */
export const toNumber = (value: Value): number => {
    if (typeof value === 'number') return value;
    if (typeof value === 'boolean') return value ? 1 : 0;
    const parsed = Number(value);
    return Number.isNaN(parsed) ? 0 : parsed;
};

/** 布尔转换（与核心 Cast 一致）。 */
export const toBoolean = (value: Value): boolean => {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0 && !Number.isNaN(value);
    const text = value.trim().toLowerCase();
    return text !== '' && text !== '0' && text !== 'false';
};

/** 字符串转换（与核心 Cast 一致）。 */
export const toString = (value: Value): string => String(value);
`;

/** 每个生成文件顶部的说明注释。 */
export const FILE_BANNER = '// 由 Tesslo 依据积木生成，请勿手改。\n';
