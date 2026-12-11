# 真机验证

## 准备

- HarmonyOS 7 设备（真机优先；模拟器的验收范围见「渲染后端」一节）。
- 开启开发者模式与 USB 调试，`hdc list targets` 能看到序列号。
- HarmonyOS Command Line Tools（API 26）、JDK（本机 OpenJDK 25 实测可用，
  其它版本未验证）、Rust 工具链就绪。
- 构建并装机推荐直接用（签名检查、构建、安装、启动、截图与 hilog 留档一条命令）：

```sh
pnpm ohos:run [--device <serial>]
```

产物：`apps/ohos/entry/build/dev/outputs/dev/entry-dev-signed.hap`（dev 调试包）。

**dev 包必须带 `--debug` 构建**：不带 `--debug` 的构建不产生 ArkWeb devtools
socket，CDP 不可用（无法做无损 DOM 量测）。

```sh
pnpm ohos:build --app.product dev --debug
```

## 安装与启动（手动等价操作）

```sh
hdc -t <serial> install -r apps/ohos/entry/build/dev/outputs/dev/entry-dev-signed.hap
hdc -t <serial> shell aa force-stop io.github.yuanbaobaoo.tesslo.dev
hdc -t <serial> shell aa start -b io.github.yuanbaobaoo.tesslo.dev -a EntryAbility
```

包名 `io.github.yuanbaobaoo.tesslo.dev`（dev product；正式包 `io.github.yuanbaobaoo.tesslo`，
定义在 `apps/tauri.conf.json` 的 identifier），
ability `EntryAbility`。注意设备密码锁屏会拒绝 `aa start`（错误码 10106102），
必须先人工解锁。

## 截图与坐标

```sh
hdc -t <serial> shell snapshot_display -f /data/local/tmp/shot.jpeg
hdc -t <serial> file recv /data/local/tmp/shot.jpeg /tmp/shot.jpeg
```

`uitest` 用**屏幕物理像素**坐标（例如 HAD-W32 为 3120×2080，DPR 2）；先
`uitest dumpLayout` 取真实 bounds，不要凭截图估算：

```sh
hdc -t <serial> shell "uitest dumpLayout -p /data/local/tmp/layout.json"
hdc -t <serial> file recv /data/local/tmp/layout.json /tmp/layout.json
hdc -t <serial> shell "uitest uiInput click <x> <y>"
```

文本注入：`uitest uiInput inputText <x> <y> <text>`，回车 `keyEvent 2054`，
Esc `keyEvent 2070`。`uitest drag` 在 ArkWeb 上不稳定，拖拽类交互优先用页面内
工具条（如「插入到…」按钮）。

## 页面级调试

ArkWeb 调试端口按 pid 命名，应用重启后要重建映射：

```sh
hdc -t <serial> shell "cat /proc/net/unix | grep devtools"
hdc -t <serial> fport tcp:9222 localabstract:webview_devtools_remote_<pid>
node tests/cdp-arkweb.mjs http://127.0.0.1:9222 '<js 表达式>'
```

注意 `hdc` 服务重启后端口转发表会被清空，每步之前用 `hdc fport ls` 确认。

旧转发没删就重建会报 `[Fail]TCP Port listen failed at 9222`，先删旧转发再重建。
删除时必须连本地套接字名一起给（与建立转发时同一个），只写 `tcp:9222` 会报
`ruler is not exist tcp:9222`：

```sh
hdc -t <serial> fport ls
hdc -t <serial> fport rm tcp:9222 localabstract:webview_devtools_remote_<pid>
hdc -t <serial> fport tcp:9222 localabstract:webview_devtools_remote_<pid>
```

dev 应用重启后 pid 会变，转发目标要跟着换（删旧转发时也用当前 pid 的套接字名）。

## 派发输入事件

`tests/cdp-arkweb-input.mjs` 经 ArkWeb 调试端口派发输入事件：零依赖（Node 内置
fetch + WebSocket），与 `tests/cdp-arkweb.mjs` 同风格，支持 `--targets` /
`--eval` / `--input '<json>'` / `--screenshot`。`--input` 的载荷是一个对象或
数组：`{delayMs, events:[{method, params}|{sleep}]}` 或裸数组
`[{method, params}|{sleep}]`；`delayMs` 是每个事件前的默认停顿，`{sleep}` 是显式
停顿。单个方法失败不终止整串派发，脚本逐条打印原始报错。

端口另起一个，别和上面的 9222 转发相撞：

```sh
hdc -t <serial> fport tcp:9233 localabstract:webview_devtools_remote_<pid>
node tests/cdp-arkweb-input.mjs http://127.0.0.1:9233 --targets
node tests/cdp-arkweb-input.mjs http://127.0.0.1:9233 --input '<json>'
hdc -t <serial> fport rm tcp:9233 localabstract:webview_devtools_remote_<pid>
```

删除转发仍要连本地套接字名一起给（只写 `tcp:9233` 会报
`ruler is not exist tcp:9233`）；应用重启后 pid 变了，转发目标跟着换。

以下能力在设备 `59C0225513001654`（ArkWeb 7.0.0.117 / Chrome 144）实测：

- `Input.dispatchMouseEvent`（鼠标）可用，页面收到完整的 pointerdown /
  pointermove / pointerup + click。
- `Input.emulateTouchFromMouseEvent` 产出 `pointerType: touch` 的 Pointer 事件且
  不会被打断 —— **触屏语义的拖拽验证走这条**（本仓拖拽用 Pointer Events +
  `setPointerCapture`）。
- `Input.dispatchTouchEvent` 在拖动位移 ≥10px 时会被手势识别接管并派发
  `pointercancel`，不能用来做长距离拖拽。
- `dispatchMouseEvent` 的 `pointerType: 'touch'` 被静默忽略（仍是鼠标语义）；
  `Input.setEmitTouchEventsForMouse` 在该端口不存在（`-32601`）。
- 坐标就是 CSS 像素（该设备视口 1643×955、dpr 1.9），不要乘 dpr；TouchEvent 的
  坐标要读 `e.touches[0]`，不在 `e.clientX`。
- 应用在这台设备上默认跑在 1101×697 CSS 的**浮动窗口**（不是全屏 1643×955）：
  舞台列展开时编辑列约 603px、收起后 1101px —— 量列宽、判分栏 / 覆盖模式时按
  这个窗口尺寸算。
- 设备上 `localStorage` 为 `null`（宿主 Web 组件没有打开 `domStorageAccess`），
  偏好走宿主 `prefs.json`（`apps/ui/src/platform/prefs.ts`），不要用 localStorage
  判断持久化。

本节只覆盖以上能力；键盘事件派发与多指手势未验证。

## 无损量测口径（dev ↔ 正式版对照）

两侧的墨迹量法必须先统一，否则会得出「图形不同 / 尺寸不同」的假结论。

| 侧     | 取图方式                                 | 墨迹判定                                 |
| ------ | ---------------------------------------- | ---------------------------------------- |
| dev 包 | CDP 读 DOM，SVG 画进 canvas 后逐像素扫描 | `alpha > 16` 即算墨迹（含 10% 透明描边） |
| 正式版 | 无损 PNG（`snapshot_display -t png`）    | 与块填充色不同即算墨迹（不吃掉抗锯齿边） |

- 截图必须是**无损 PNG**：默认的 JPEG 有 4:2:0 色度抽样，不能用于量测。
- 两侧数值**不可直接比较**：同一个图标 dev 侧量得 34.0 内在、正式版按严格白像素
  阈值量得 30.564 内在，差异来自阈值而不是图形；统一成上表的判定后两侧只差
  0.48 内在。
- 正式版侧**没有 CDP**（见「页面级调试」），只能用 PNG 像素量测；模拟器上的正式版
  是 v1.1.2 源码 debug 未签名构建（含 2 处补丁，缺 `static/blocks-media/default/`），
  图片字段块是破图占位符，任何「正式版」结论都要带上这个前提。

## 验收清单

| 项     | 通过标准                                               |
| ------ | ------------------------------------------------------ |
| 启动   | 编辑器完整渲染（顶栏、积木区、舞台、角色列表）         |
| 舞台   | 绿旗后角色按脚本移动；真机渲染后端为 `webgl`           |
| 积木   | 调色板分类、拖拽、吸附、槽位编辑、撤销                 |
| 询问   | 问题气泡 → 输入 → 确认 → 线程继续 → 气泡显示回答       |
| 持久化 | 保存后强杀重启，作品与属性仍在                         |
| 导出   | `.sb3` / `.html` 导出成功，导出的 HTML 可离线播放      |
| 素材   | 角色/背景/造型/声音选择器条数与 `resources/media` 一致 |
| 声音   | 播放、停止全部、音量/音高/声像、淡入淡出               |
| Link   | 设备面板能发现并连接外设（模拟器用内置模拟外设）       |

## 渲染后端

- **真机**：ArkWeb 支持 WebGL，渲染后端为 `webgl`。
- **模拟器 + dev 包**：`webgl` 与 `webgl2` 上下文创建失败，渲染自动回退
  Canvas2D，**舞台可渲染**；界面与积木几何均可在模拟器验收。
- **模拟器 + 正式版 debug 构建**：正式版（v1.1.2 源码的 debug 构建）没有
  Canvas2D 兜底，**舞台空白**；只能验界面与积木几何，不能验舞台画面。

舞台画面的视觉验收以真机为准（模拟器走的是 Canvas2D 兜底，与真机的 WebGL
路径不同）；模拟器上的 dev 包可用于界面与积木几何验收。

## 外设（Scratch Link）

Link 协议由 Rust `core/src/host::link` 在宿主进程内提供，鸿蒙侧经 ArkTS BLE 桥
（20113）访问系统蓝牙。模拟器没有蓝牙硬件，只能用内置模拟外设；真机需外设
正在广播且未被其它主机连接。

通过标准：能扫描到设备；能建立 GATT 连接并枚举服务；读写与订阅返回成功；
micro:bit 能显示文字并上报按键/倾斜，WeDo 2.0 能上报 ATTACHED_IO、读电量并控制
LED/电机。

## 日志

```sh
hdc -t <serial> shell "hilog -x -P <pid>" > hilog.txt   # hilog 原生按 pid 过滤
hdc -t <serial> shell pidof io.github.yuanbaobaoo.tesslo.dev
```

应用被杀（例如 JS 堆 OOM）时原因在系统日志里，不在应用自身日志里。

## 已知限制

- 模拟器无 WebGL、无蓝牙：dev 包自动回退 Canvas2D 后舞台可渲染，正式版 debug 构建没有兜底（舞台空白）；外设只能用内置模拟外设。
- ArkWeb 在本窗口形态下不派发 `requestAnimationFrame`，播放循环用 `setTimeout(16ms)`
  驱动；帧率由核心 `stepTime` 决定。
- 系统文件选择器、权限弹窗需要真人点击。
