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

旧转发没删就重建会报 `[Fail]TCP Port listen failed at 9222`，先删旧转发再重建：

```sh
hdc -t <serial> fport ls
hdc -t <serial> fport rm tcp:9222
hdc -t <serial> fport tcp:9222 localabstract:webview_devtools_remote_<pid>
```

dev 应用重启后 pid 会变，转发目标要跟着换。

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
