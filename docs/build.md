# 构建与打包（Tauri + Vue）

## 目录

```text
apps/                Tauri 应用根（Cargo.toml / Cargo.lock / tauri.conf.json /
                     tauri.dev.conf.json 在这一层；后者是 dev 身份配置变体，
                     构建时经 TAURI_CONFIG 合并）。apps/ 也是独立 Cargo 工作区，
                     经 [patch.crates-io] 锁定 Tauri 社区 fork，不能与 core/ 合并
apps/src             Rust 壳（lib.rs / main.rs / projects.rs），以及 build.rs、
                     capabilities/——构建脚本由 Cargo 的
                     [package] build = "src/build.rs" 指定，能力文件位置由
                     capabilities_path_pattern 指向 src/ 下
apps/icons           Tauri 窗口图标 icon.png（256×256 RGBA，由 ohos/AppScope/
                     resources/base/media/tesslo_app_icon.png 缩放派生）；
                     tauri.conf.json 的 bundle.icon 指向它——Tauri 编译期把 RGBA
                     原始数据内嵌进动态库，且要求 PNG 必须是 RGBA，否则 proc
                     macro 直接 panic
apps/ui              Vue 3 + TS 编辑器（Vite，npm 包名 @tesslo/ui）
apps/ohos            鸿蒙壳工程（ArkTS + hvigor；入库并手工维护，BLE 桥与文件桥
                     等手写内容在此）
apps/ohos/entry/vendor/ohos-rs-ability
                     `@ohos-rs/ability` 的本地 vendor 补丁包（`file:` 依赖；
                     MIT 许可保留；补丁清单见其 README.tesslo.md）
apps/gen/schemas     tauri-build 生成的 capability schema（gen/ 整体不入库）
core/Cargo.toml      Rust 引擎 crate 清单（tesslo-core；core/src/ 引擎与
                     wasm ABI，core/src/host/ 宿主能力：项目库 / 素材 / Link）
apps/ui/src/engine   TS 引擎胶水（含 .sb3/.tess 编解码）
apps/ui/src/platform TS 宿主桥
resources/media      离线素材源（57 MB，内容寻址）
```

## 依赖

| 工具                                      | 用途                                                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Node ≥ 24 + pnpm 12                       | UI 构建、脚本与测试                                                                                    |
| Rust 1.99.0（`rust-toolchain.toml` 固定） | 核心 wasm、鸿蒙 `.so` 与 Tauri 宿主（targets：`wasm32-unknown-unknown`、`aarch64-unknown-linux-ohos`） |
| HarmonyOS Command Line Tools（API 26）    | OHOS NDK、hvigor、ohpm、hdc                                                                            |
| `ohrs`（ohos-rs 的鸿蒙原生模块构建工具）  | 鸿蒙构建引擎的 Rust 侧：用鸿蒙 NDK 把 Rust 壳编译成 `.so` 动态库（`cargo install ohrs`）               |
| JDK                                       | hvigor 打包（本机 OpenJDK 25 实测可完成构建；其它版本未验证）                                          |

工具链路径约定（`scripts/ohos-common.ts` 负责拼装，不做机器路径猜测）：
`DEVECO_CLI_CLT_PATH` 指向 CLT 根（真实环境变量 > `.env`），`OHOS_NDK_HOME` 即
`<CLT>/sdk/default/openharmony`（ohrs 的交叉编译 SDK 根），子进程 PATH 前置
`<CLT>/bin`，`hvigorw`/`ohpm` 按 CLT bin 的绝对路径调用。签名材料在
`apps/ohos` 的 `build-profile.json5`（不入库，按本机配置）。

依赖安装只装依赖，不检查鸿蒙工具链，也不下载任何工具链：需要时跑
`pnpm ohos:check`（只读体检），缺什么由使用者自行安装。

## pnpm 脚本（根目录共 18 条）

| 脚本                | 用途                                                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `lint`              | `oxfmt --check && oxlint .`：格式检查 + lint                                                                                |
| `format`            | `oxfmt` 写入格式化                                                                                                          |
| `typecheck`         | `tsc -p tsconfig.node.json` + `vue-tsc --noEmit`                                                                            |
| `check:styles`      | `node scripts/check-styles.mts`：样式扫描（颜色字面量 / 未定义令牌 / 死令牌）                                               |
| `test`              | `typecheck` → `check:styles` → `test:unit` → `test:core` → `check:apps` → `test:runtime`                                    |
| `test:unit`         | Node 内置测试跑单元与契约测试（594 个）                                                                                     |
| `test:core`         | `core/`：`cargo fmt --check`、`clippy --all-targets -D warnings`、`cargo test`（368 通过 / 9 ignored）                      |
| `check:apps`        | `apps/`：`cargo fmt --check`、`clippy --all-targets -D warnings`                                                            |
| `test:runtime`      | 构建 `tesslo-trace` 与 wasm，跑 66 个（金标准 29 + wasm 通路 31 + 音乐互通 6）                                              |
| `build:ui`          | 同步 wasm 与素材库到 `apps/ui/public/`，再 Vite 构建                                                                        |
| `dev:ui`            | Vite 开发服务器 `http://localhost:5173`，在桌面浏览器里调前端                                                               |
| `ohos:check`        | 只读体检：工具链、ohrs、设备、product 与签名、dev profile 有效期与设备授权                                                  |
| `ohos:build`        | `--app.product <名称>`（默认 default）、`--release`、`--debug`、`--skip-ui`、`--skip-rust`；只构建不签名，出 HAP（CI 用它） |
| `ohos:sign`         | `--app.product <名称>`（默认 dev）、`--resign`；只管签名不构建，非 dev product 只校验签名配置                               |
| `ohos:sign:keygen`  | 生成上架密钥库与 CSR                                                                                                        |
| `ohos:sign:encrypt` | 把 p12 密码加密成 hvigor 认的 DevEco 密文格式                                                                               |
| `ohos:run`          | `--device <serial>`、`--skip-build`、`--resign`、`--follow`；dev 身份装机、启动、截图与 hilog 留档                          |
| `ohos:release`      | `--app.product <名称>`（默认 release）、`--skip-rust`、`--skip-ui`；签名 HAP 加上架 `.app`                                  |

`apps/ui/package.json` 另有 `dev`、`build`（`vue-tsc --noEmit && vite build`）、
`typecheck` 三条，经 `pnpm --filter @tesslo/ui <script>` 调用。

## 鸿蒙常用命令

```sh
pnpm ohos:check   # 工具链/ohrs/签名/设备只读体检
pnpm ohos:build   [--app.product <名称>] [--release] [--debug] [--skip-rust] [--skip-ui]   # 只构建不签名；CI 用它
pnpm ohos:sign    [--app.product <名称>] [--resign]   # 只管签名，不构建（默认 dev）
pnpm ohos:run     [--device <serial>] [--skip-build] [--resign] [--follow]
pnpm ohos:release [--app.product <名称>] [--skip-rust] [--skip-ui]   # 签名 HAP + 上架 .app（default 被拒绝）
```

调用关系：`ohos:run` 与 `ohos:release` 都经由 `ohos:sign` 和 `ohos:build`；
`ohos:build` 自身不碰签名（CI 直接调它）。证书组通过 hvigor 的 product 绑定
（签名组声明在 product 上），选择证书的参数就是 product 名；新增一组证书 =
在 `build-profile.json5` 加一个 signingConfig 和一个引用它的 product。

`pnpm ohos:build` 是壳工程方案的薄封装（不经过 Tauri CLI）：`pnpm build:ui` →
`ohrs build --arch arm64 [--release] --dist target/ohrs-dist --
--features custom-protocol`（cwd `apps/`；Rust 壳编成 `.so`，只把 `.so` 拷进
`apps/ohos/entry/libs/arm64-v8a/`，中间产物在 `apps/target/ohrs-dist/`；
`--debug` 只影响 Rust profile）→ `ohpm install` → `hvigorw assembleHap
-p product=<p> -p buildMode=<...>`（buildMode 由 `--release` 决定，默认 debug）。
签名与包名差异全靠 hvigor 多 product 完成；dev 身份的 Rust 侧配置
（identifier/窗口标题）由 `TAURI_CONFIG` 合并 `apps/tauri.dev.conf.json`
（Tauri 官方的配置合并机制，tauri-build 在编译期读取）。
**不会**生成或更新 `apps/ohos` 工程本身（该工程手工维护）。

产物（HAP 在 `apps/ohos/entry/build/<product>/outputs/<target>/`；dev product
对应 target `dev`，文件名 `entry-dev-signed.hap`；其余 product 对应
target `default`）：build-profile 里挂了签名组的 product 只认 `*-signed.hap`，
没挂签名组的（如 `default`，文件名 `entry-default-unsigned.hap`）如实列出全部
产物；上架 `.app` 在 `apps/ohos/build/outputs/<product>/` 下找 `*-signed.app`
（zip 文件）。

构建顺序：`pnpm ohos:build` 第一步就是 `pnpm build:ui`（可 `--skip-ui` 复用）。
桌面开发/打包没有仓库级脚本入口，手工命令见下方「说明」。

## 鸿蒙本地依赖：vendor 补丁包

`apps/ohos/entry/vendor/ohos-rs-ability/` 是 `@ohos-rs/ability` 的**整包 vendored
副本**（上游 `0.4.0-beta.0`，本地版本 `0.4.0-beta.0-tesslo.1`，MIT 许可保留）。
`apps/ohos/entry/oh-package.json5` 以 `"@ohos-rs/ability":
"file:./vendor/ohos-rs-ability"` 引用它——**这是本地路径依赖，不升级任何已发布
依赖版本**，也不会从 ohpm 仓库拉取该包。

- **为什么需要它**：ArkWeb 的 `Web.onPermissionRequest` 是 WebView 内麦克风 /
  相机能否使用的唯一入口，上游 `0.4.0-beta.0` 的 `WebBuilder` 没有这个回调。
  补丁包在此副本上补回调（只放行 `AUDIO_CAPTURE` 且系统态 `MICROPHONE` 已授权时
  才 `grant`，其余 `deny`），并新增 `helper/permission.ets`。`domStorageAccess`
  **未改动**。
- **为什么必须放在 `entry/` 内**：ArkTS 编译器的 OhmUrl 解析要求本地 `file:` 依赖的
  **物理路径**落在模块根（`apps/ohos/entry/`）之内，否则报 `Failed to resolve
  OhmUrl`；编译器先做 realpath，改目录名或软链接都不解决。
- **完整补丁清单、许可与真机取值**：`apps/ohos/entry/vendor/ohos-rs-ability/README.tesslo.md`。

`ohpm install`（`pnpm ohos:build` 的第三步，在 `apps/ohos` 目录执行）会按
`entry/oh-package.json5` 解析该本地依赖，lock 里该条目 `registryType` 为 `local`、
`resolved` 指向本目录；因此**改补丁后要重跑 `ohpm install`**（`pnpm ohos:build` 会
自动执行）。上游发新版时需人工比对并重放补丁，本仓不自动跟进。

## 鸿蒙壳内的回环桥（端口占用）

壳内有两个回环 TCP 桥，端口固定、互不重叠，都只监听 `127.0.0.1`：

| 端口  | 桥     | 监听方                     | 用途                                                                  |
| ----- | ------ | -------------------------- | --------------------------------------------------------------------- |
| 20113 | BLE 桥 | `ets/ble/BleTcpBridge.ets` | Rust `core/src/host/link` 与系统蓝牙之间的 Scratch Link 命令通道      |
| 20114 | 文件桥 | `ets/file/FileBridge.ets`  | Rust 宿主与鸿蒙系统文件选择器 / 按 URI 落盘之间的通道（导出保存位置） |

两个桥都在 `EntryAbility` 的 `onCreate` 启动、`onDestroy` 停止。协议一致：行式
JSON——请求行 `{"op":…,"id":N,…}`，事件行 `{"event":…,"id":N,…}`；20114 的文件桥
协议与令牌约定见[架构文档](architecture.md)。

**端口占用**：两个端口都必须空闲，否则对应桥起不来（宿主侧表现为该能力回
`E_UNSUPPORTED` / 通道异常）。改端口要**同时**改 ArkTS 侧常量
（`BLE_BRIDGE_PORT` / `FILE_BRIDGE_PORT`）与 Rust 侧常量
（`OHOS_FILE_BRIDGE_PORT`），否则宿主连不上。桌面上这两个桥都不启动。

## 安装到设备

真机 USB 连接后一条命令完成签名检查、构建、装机、启动与验证留档（截图与
hilog 在 `build/verify/`）：

```sh
pnpm ohos:run                 # dev 包（io.github.yuanbaobaoo.tesslo.dev）
pnpm ohos:run --follow        # 启动后持续转发该 pid 的 hilog
```

手动等价操作：

```sh
hdc list targets                            # 记下 serial
hdc -t <serial> install -r <hap>
hdc -t <serial> shell aa start -b io.github.yuanbaobaoo.tesslo.dev -a EntryAbility
```

截图/点击：

```sh
hdc -t 127.0.0.1:5555 shell snapshot_display -f /data/local/tmp/shot.jpeg
hdc -t 127.0.0.1:5555 file recv /data/local/tmp/shot.jpeg /tmp/shot.jpeg
hdc -t 127.0.0.1:5555 shell uitest dumpLayout -p /data/local/tmp/layout.json
hdc -t 127.0.0.1:5555 shell "uitest uiInput click <x> <y>"
```

## 素材与离线

`pnpm build:ui` 从 `resources/media`（1328 个文件）同步到
`apps/ui/public/library`，元数据来自 `resources/library-meta`。构建与运行
不访问素材 CDN。

## CI

`.github/workflows/test.yml` 是 PR 门禁：`pnpm lint` + `pnpm test`（工作流
真实运行未验证）。发布规则见
[.agent/release-rule.md](../.agent/release-rule.md)：push tag `v*` 触发 CI 用
`pnpm ohos:build` 构建未签名 HAP 并发成该 tag 的 Release；工作流文件当前不在
本分支，待按规则重建（未验证）。本机签名构建 `pnpm ohos:release` 与 CI 发版
是两条独立链路。

## 说明

- 桌面三平台使用 Tauri 常规构建，均为手工命令（`cd apps && pnpm exec
  tauri dev | build`）：
    - 开发：先 `node scripts/sync-core-wasm.mts && node
      scripts/sync-media-library.mts`（页面依赖 `apps/ui/public` 下的 wasm 与
      素材），再 `cd apps && pnpm exec tauri dev`；
    - 打包：先 `pnpm build:ui`（tauri 的 `beforeBuildCommand` 只构建 UI 包，
      不同步 wasm 与素材），再 `cd apps && pnpm exec tauri build`（Rust 壳在
      编译期内嵌 `apps/ui/dist`，见 `apps/Cargo.toml` 的 `custom-protocol`
      feature 注释）；
    - 编译检查用 `pnpm check:apps`（`cd apps && cargo fmt --check && cargo
      clippy --all-targets -- -D warnings`）。
- `tauri dev` 的监听范围：CLI 只把 Rust 一侧（`apps/src`，含 build.rs、
  capabilities/，以及根目录配置）纳入监听；`apps/.taurignore` 把
  `ui/src/`、`ui/public/`、`ui/dist/`、`ohos/`、`dist/` 排除在外，改动这些
  目录下的文件不会重启窗口。已实测：应用运行中改动 `apps/ui/src/main.ts`、
  `apps/ohos/oh-package.json5` 均无重建。窗口图标 `apps/icons/icon.png` 不在
  排除列表内，按排除规则推断改动它会触发重建（未实测）。
- Tauri 三端版本必须同 major/minor（`tauri build` 有硬校验）：Rust 侧社区
  fork（`Darkatse/tauri`）的 `tauri` 是 2.12.3，npm 侧锁 `@tauri-apps/api
  ~2.12.5`、`@tauri-apps/cli ~2.12.6`（`~` 锁死小版本，避免安装时漂到
  2.13）。桌面构建用 npm 的官方 `@tauri-apps/cli`，版本校验已实测通过
  （`cd apps && pnpm exec tauri build --no-bundle` 完整成功）；桌面安装包
  打包未验证。
- 真机调试统一走 `pnpm ohos:run`（dev product，独立包名）。
