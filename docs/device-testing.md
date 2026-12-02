# 真机验证

## 准备

- HarmonyOS 7 设备（真机优先；模拟器只能验界面，见文末限制）。
- 开启开发者模式与 USB 调试，`hdc list targets` 能看到序列号。
- HarmonyOS Command Line Tools（API 26）、JDK（本机 OpenJDK 25 实测可用，
  其它版本未验证）、Rust 工具链就绪。
- 构建并装机推荐直接用（签名检查、构建、安装、启动、截图与 hilog 留档一条命令）：

```sh
pnpm ohos:run [--device <serial>]
```

产物：`apps/ohos/entry/build/dev/outputs/dev/entry-dev-signed.hap`（dev 调试包）。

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

真机 ArkWeb 支持 WebGL，模拟器不支持：模拟器上 `webgl` 与 `webgl2` 上下文创建
失败，渲染自动回退 Canvas2D，界面可用但舞台不渲染。**视觉验收一律用真机。**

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

- 模拟器无 WebGL、无蓝牙，只适合验界面与模拟外设。
- ArkWeb 在本窗口形态下不派发 `requestAnimationFrame`，播放循环用 `setTimeout(16ms)`
  驱动；帧率由核心 `stepTime` 决定。
- 系统文件选择器、权限弹窗需要真人点击。
