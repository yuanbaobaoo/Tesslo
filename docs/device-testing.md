# 真机验证

## 准备

- HarmonyOS 7 设备，开启开发者模式与 USB 调试。
- `hdc list targets` 能看到设备序列号。
- 命令行工具 26、JDK 21、.NET 9.0.104 就绪。
- 已构建 Web 编辑器、C# Link。

```sh
pnpm build:hap
pnpm dev:ohos -- --device <serial>
```

`dev:ohos` 会签名、安装、启动，等待权限弹窗后收集日志与截图。它部署的是 dev 身份
（包名 `io.github.yuanbaobaooo.tesslo.dev`、桌面名 `Tesslo-dev`），与设备上的正式版
共存、互不覆盖；首次运行会用 devecocli 生成 dev 调试签名，需要已登录华为账号
（`devecocli auth login`）。签名失效或新设备装不上时加 `--resign` 重签，详见
[构建与打包](build.md)的"dev 身份"与"签名"两节。

### 首次运行（零干预）

新机器 `pnpm install` 后直接 `pnpm dev:ohos` 即可：

- **未登录**：提示按回车，`devecocli auth login` 拉起浏览器完成登录（等待回调最长
  10 分钟）；
- **无设备**：自动启动第一个已停止的模拟器实例；没有实例则交互选择设备类型
  （`2in1` / `tablet`）与系统版本（缺镜像先下载，可能耗时数十分钟），创建并启动
  后轮询 `hdc list targets`（最长 180s）；
- 模拟器协议未接受时提示执行 `devecocli emulator license`（脚本不代签）；模拟器
  能力不可用（Linux、未装 DevEco Studio）时按"无设备"给出真机接入指引。

脚本化场景用参数跳过菜单（仅在无设备时生效）：

| 参数 | 作用 |
| --- | --- |
| `--emulator <name>` | 直接启动指定实例 |
| `--emulator-device-type <t>` + `--emulator-os-version "<v>"` | 非交互创建新实例（两者必须成对） |
| `--no-emulator` | 禁止自动启动/创建，无设备直接报错 |

设计与交互决策见 [dev:ohos 首次运行体验](dev-ohos-onboarding.md)。

```text
build/verify/<serial>-tesslo-main.log
build/verify/<serial>-tesslo.jpeg
```

首次录音或使用响度侦测时会申请麦克风权限；首次在编辑器中启用视频侦测
摄像头时会申请相机权限；蓝牙权限不在启动时申请，首次在编辑器中扫描或连接
蓝牙设备（micro:bit / WeDo）时才会弹出。
权限清单与回归重点见[权限](permissions.md)。

## 编辑器界面

- 顶部是 Tesslo 自绘导航条：左侧 logo 与作品名，右侧「设置 / 保存项目 / 导出项目」，
  最右「关于」；不显示 Scratch 菜单栏（`TESSLO_LEGACY=1` 的旧入口除外）。
- 点击「关于」里的 GitHub 链接应打开系统默认浏览器，编辑器页面保持在
  原处不跳转；日志出现 `external link in new window` / `external link intercepted`。
  教程卡片、扩展帮助等外链同样走系统浏览器（见
  [ArkWeb 宿主](arkweb-host.md)的“外部链接”）。
- 打开角色库、造型库或背景库时，缩略图应从本地素材服务加载，不访问外网。
- 添加「视频侦测」扩展并启用摄像头时应弹出相机授权，授权后舞台显示摄像头
  画面，动作/方向值随画面变化。
- 授权麦克风后，声音库录音与舞台响度侦测应可用。
- 默认作品显示 Tesslo 大象（不是 Scratch 猫），舞台可以运行。

## 模拟外设

模拟器镜像自动启用；真机通过启动参数启用：

```sh
pnpm dev:ohos -- --ble-sim --device <serial>
```

在编辑器中加载 micro:bit 或 WeDo 2.0 扩展，连接名称带 `[tesslo]` 的设备：

- **micro:bit**：discover → connect → getServices → 订阅 TX → 写 RX
  （显示文字）→ 收到通知。
- **WeDo 2.0**：discover → connect → getServices → 读电池 → 订阅 ATTACHED_IO
  → 写 LED/电机命令。

模拟状态只存在于 ArkTS BLE 桥进程内。强制停止应用后重新开始，需要重新扫描。

## 直接检查 C# Link

将设备端口映射到主机：

```sh
hdc -t <serial> fport tcp:20111 tcp:20111
```

用任意 WebSocket 客户端连接 `ws://127.0.0.1:20111/scratch/ble`：

```json
{"jsonrpc":"2.0","id":1,"method":"getVersion"}
```

期望：

```json
{"jsonrpc":"2.0","id":1,"result":{"protocol":"1.3"}}
```

`discover` 需要 filters，例如：

```json
{"jsonrpc":"2.0","id":2,"method":"discover","params":{"filters":[{"namePrefix":"BBC"}]}}
```

结果先返回 `result: null`，随后收到 `didDiscoverPeripheral` 通知。

路径不是 `/scratch/ble` 或 `/scratch/bt` 时服务器返回 404，这是正常行为。

## 作品库服务（ProjectServer）

应用前台运行后，把设备端口映射到主机再跑验收脚本（自建自删，不碰已有作品）：

```sh
hdc -t <serial> fport tcp:20117 tcp:20117
tests/verify-projectserver-device.sh
```

覆盖列表 / 新建 / 工作区读写 / 快照与回滚 / 去重查询 / 重命名收藏 / 复制 / 删除 /
路由守卫。需要真人点击系统选择器的端点（目录选择、保存、HTML 导出、重新关联）
不在此脚本内，走下面的人工清单（或按下文"真机自动化要点"用合成点击）。
脚本在 HAD-W32 真机 24/24（2026-11-24）。

## 真实外设

不带 `--ble-sim` 启动，确认外设正在广播且未与其它主机保持连接，然后在编辑器中
选择扩展并连接。通过标准：

- 能扫描到设备；
- 能建立 GATT 连接并枚举服务；
- 读写与订阅返回成功，没有协议错误；
- micro:bit 能显示文字并上报按键/倾斜；WeDo 能上报 ATTACHED_IO、读取电量并
  控制 LED/电机。

## 日志

| 文件 | 内容 |
| --- | --- |
| `/data/app/el2/100/base/io.github.yuanbaobaoo.tesslo.dev/files/tesslo-link.log` | C# Link 监听、客户端、扫描结果（dev:ohos 部署的 dev 版；正式版去掉 `.dev`） |
| `/data/app/el2/100/base/io.github.yuanbaobaoo.tesslo.dev/haps/entry/files/tesslo-main.log` | 宿主主日志（ProjectServer / MiniHttp / WebGL 探测），带 ISO 时间戳；HAD-W32 实测落在这个路径 |
| `build/verify/<serial>-tesslo-main.log` | 上一行的本机留存（dev:ohos 拉回） |

宿主进程若被系统杀掉（如 JS 堆 OOM），原因在系统日志里而不在应用自己的日志里：

```sh
hdc -t <serial> shell "hilog -x" > hilog.txt   # 再按应用 pid 过滤，找 AppKit 的 Error message 与 PROCESS_KILL
```

WebGL 检查行：

```text
webgl probe {"webgl":true,"webgl2":true,...}
```

若为 `false`，记录 `const.product.model`、`const.ohos.apiversion` 和崩溃日志。

## 作品保存、导出与打开

1. 导航条「保存项目」：按钮状态走「保存中 → 已保存」；点 logo 返回列表后作品更新
   时间变化；杀进程重开，内容不丢。
2. 导航条「导出项目」：对话框三选一（默认 `.tess`，可选 `.sb3` / `.html`），弹系统
   保存选择器，默认文件名为 `<作品名>.<格式>`；保存后出现「已导出『作品名』.格式」
   轻提示。保存到「下载」后拉回核对哈希：

   ```sh
   hdc -t <serial> file recv "/storage/media/100/local/files/Docs/Download/<作品名>.html" out.html
   ```

3. 在浏览器打开导出的 `.html`：标题与标签页图标取自作品名与封面，绿旗可运行、
   角色渲染；断网后仍可播放。浏览器不能直接读 `file:///storage/...`（系统拒绝，
   `ERR_ACCESS_DENIED`），自动化验证用反向端口转发以 HTTP 提供同一份文件：

   ```sh
   python3 -m http.server 8765 --bind 127.0.0.1            # 在放有导出文件的目录
   hdc -t <serial> rport tcp:8765 tcp:8765
   hdc -t <serial> shell "aa start -A ohos.want.action.viewData -U 'http://127.0.0.1:8765/out.html'"
   ```

   服务器访问日志里应只有文档本身 1 次请求。"在文件管理里点开"的路径仍需人工验。
4. 在列表页导入刚导出的 `.tess` / `.sb3`：重复导入应弹窗提示已存在，不产生副本。
5. 中文作品名、带 `? : *` 等字符或很长的作品名导出后，文件名应合法且扩展名保留。

6. 打开一个无法加载的作品（project.json 不合规）：编辑器显示错误页后，点「保存项目」
   应弹「这次没有保存」，宿主日志不应出现 `project save`；点 logo 返回列表同样不写入。

旧入口（`TESSLO_LEGACY=1`）才有 Scratch 菜单栏的「文件 → 保存到电脑 / 从电脑中上传」，
默认文件名 `Scratch作品.sb3`。

## 中型作品（存储健壮性）

经 `hdc fport tcp:20117` 用接口灌入夹具：60 角色 × 约 400 积木（项目 JSON 约 3.7MB）+
素材。角色字段要齐全（以真实保存出来的作品为模板），否则编辑器会以
`Could not parse as a valid SB2 or SB3 project` 拒收——那是夹具问题，不是产品问题。
HAD-W32 上的基准（2026-11-24，分段改造后）：

| 操作 | 10MB 素材 | 30MB 素材 | 40MB 素材 |
| --- | --- | --- | --- |
| 保存（PUT） | 1.5s（17.6MB 请求体） | 3.9s（43.7MB 请求体） | 约 5s（57MB 请求体） |
| 打开（GET bundle） | — | 1.9s（45.7MB 响应） | 2.4s（59.6MB 响应） |
| 导出 HTML（宿主组装） | 0.2s | 0.34s | 0.33s |

任何一项都不应让应用退出（`pidof io.github.yuanbaobaoo.tesslo.dev` 前后一致）。
修复前的表现见 [P1 方案](plans/P1-works.md)的"中型作品真机矩阵"。

## 真机自动化要点

- **页面级操作走 ArkWeb CDP**（dev 构建已开 `setWebDebuggingAccess`）：

  ```sh
  hdc -t <serial> shell "cat /proc/net/unix | grep devtools"        # 取 @webview_devtools_remote_<pid>
  hdc -t <serial> fport tcp:9222 localabstract:webview_devtools_remote_<pid>
  node tests/cdp-arkweb.mjs http://127.0.0.1:9222 '<js 表达式>'
  ```

  套接字名带 pid：应用重启后要删掉旧映射再建，否则连接被重置。
- **hdc 的端口转发表会被清空**（hdc 服务重启后 `hdc fport ls` 为空），每一步前检查。
- **系统保存框可以接受合成点击**：`uitest dumpLayout -p <path>` 取「取消 / 保存」的
  bounds，再 `uitest uiInput click <x> <y>`（坐标是 3120×2080 的物理像素）。前提是应用在
  **前台且设备未锁屏**；后台或锁屏时保存框弹不出来，请求会一直挂到超时。
- **导出时在保存框挂起期间拉缓存成品**：
  `/data/app/el2/100/base/<bundle>/haps/entry/cache/<文件名>`，核对后点「取消」即可，
  不必往用户目录写文件。
- 经 hdc 转发灌几十 MB 的请求体比应用内慢得多，量"保存耗时"时以宿主日志
  `project save:` 的时间戳为准，别拿主机侧计时下结论。

## 模拟器限制

- 模拟器没有 WebGL，ArkWeb 报告 `webgl=false`：界面可用，舞台不渲染。
  导出 HTML 在模拟器浏览器中同样无法播放（`canvas.getContext('webgl') === null`，
  应用自身也会提示“你的浏览器不支持WebGL”）；播放端已加 WebGL 预检失败页，
  ArkWeb 渲染验收仍需真机或带 GPU/WebGL 的模拟器。
- 模拟器上安装旧 v1.0.0 包时，WebGL 弹窗仍是 Scratch 文案；当前源码已品牌化，
  需重装当前构建后再验收提示文案。
- 模拟器没有蓝牙硬件，只能使用 `--ble-sim`。
- 系统权限与文件选择器需要真人点击。
