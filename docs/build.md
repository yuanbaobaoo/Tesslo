# 构建与打包（Tauri + Vue）

## 目录

```text
apps/                Tauri 应用根（Cargo.toml / Cargo.lock / tauri.conf.json /
                     tauri.dev.conf.json 在这一层；后者是 dev 身份配置变体，
                     构建时经 TAURI_CONFIG 合并）
apps/src             Rust 壳（lib.rs / main.rs / projects.rs），以及 build.rs、
                     capabilities/、icons/——构建脚本由 Cargo 的
                     [package] build = "src/build.rs" 指定，能力文件与图标位置
                     分别由 capabilities_path_pattern 与 bundle.icon 指向 src/ 下
apps/ui              Vue 3 + TS 编辑器（Vite，npm 包名 @tesslo/ui）
apps/ohos            鸿蒙壳工程（ArkTS + hvigor；一次性脚手架生成后入库，
                     之后手工维护，BLE 桥等手写内容在此）
apps/gen/schemas     tauri-build 生成的 capability schema（gen/ 整体不入库）
core/Cargo.toml      Rust 引擎工作区根（core/src/ 引擎与 wasm ABI，
                     core/src/host/ 宿主能力：项目库 / 素材 / Link）
apps/ui/src/engine   TS 引擎胶水（含 .sb3/.tess 编解码）
apps/ui/src/platform TS 宿主桥
resources/media      离线素材源（57 MB，内容寻址）
```

## 依赖

| 工具                                     | 用途                                                                                     |
| ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| Node ≥ 24 + pnpm 12                      | UI 构建、脚本与测试                                                                      |
| Rust stable + `wasm32-unknown-unknown`   | 核心 wasm                                                                                |
| HarmonyOS Command Line Tools（API 26）   | OHOS NDK、hvigor、ohpm、hdc                                                              |
| `ohrs`（ohos-rs 的鸿蒙原生模块构建工具） | 鸿蒙构建引擎的 Rust 侧：用鸿蒙 NDK 把 Rust 壳编译成 `.so` 动态库（`cargo install ohrs`） |
| JDK 21                                   | hvigor 打包                                                                              |

工具链路径约定（`scripts/ohos-common.ts` 负责拼装，不做机器路径猜测）：
`DEVECO_CLI_CLT_PATH` 指向 CLT 根（真实环境变量 > `.env`），`OHOS_NDK_HOME` 即
`<CLT>/sdk/default/openharmony`（ohrs 的交叉编译 SDK 根），子进程 PATH 前置
`<CLT>/bin`，`hvigorw`/`ohpm` 按 CLT bin 的绝对路径调用。签名材料在
`apps/ohos` 的 `build-profile.json5`（不入库，按本机配置）。

## 常用命令

```sh
pnpm install      # 依赖（postinstall 自动体检工具链）
pnpm build:ui     # 同步核心 wasm + 素材库，构建 Vue
pnpm build:wasm   # 只重建核心 wasm（改 Rust 后）
pnpm test         # TS 测试 + cargo fmt/clippy/test + wasm 测试

pnpm ohos:check   # 工具链/ohrs/签名/设备只读体检
pnpm ohos:setup   # CLT 自愈 + ohrs 存在性检查
pnpm ohos:build [--product default|dev|release] [--debug] [--skip-rust] [--skip-ui]
pnpm ohos:sign    [--product dev|release] [--resign]   # 只管签名，不构建
pnpm ohos:run     [--device <serial>] [--skip-build] [--resign] [--follow]
pnpm ohos:release [--skip-rust]                         # release HAP + 上架 .app
```

`pnpm ohos:build` 是壳工程方案的薄封装（不经过 Tauri CLI）：`pnpm build:ui` →
`ohrs build --arch arm64 [--release] --dist target/ohrs-dist --
--features custom-protocol`（cwd `apps/`；Rust 壳编成 `.so`，只把 `.so` 拷进
`apps/ohos/entry/libs/arm64-v8a/`，中间产物在 `apps/target/ohrs-dist/`）
→ `ohpm install` → `hvigorw assembleHap -p product=<p> -p buildMode=<...>`
（三个 product 都走这一步；release product 用 release，其余用 debug）。
签名与包名差异全靠 hvigor 多 product 完成；dev 身份的 Rust 侧配置
（identifier/窗口标题）由 `TAURI_CONFIG` 合并 `apps/tauri.dev.conf.json`
（tauri-build / tauri-codegen 的官方配置合并机制，编译期生效）。
**不会**生成或更新 `apps/ohos` 工程本身（该工程手工维护）。

产物（HAP 在 `apps/ohos/entry/build/<product>/outputs/<target>/`；dev product
对应 target `dev`，文件名 `entry-dev-signed.hap`；default/release 对应
target `default`）：default 为 `entry-default-unsigned.hap`；dev/release 只认
`*-signed.hap`；上架 `.app` 是 zip 文件
`apps/ohos/build/outputs/release/ohos-release-signed.app`。

构建顺序：`pnpm ohos:build` 第一步就是 `pnpm build:ui`（可 `--skip-ui` 复用）；
`pnpm build:desktop` 仍需先手动 `pnpm build:ui`（Rust 壳在编译期内嵌
`apps/ui/dist`，见 `apps/Cargo.toml` 的 `custom-protocol` feature 注释）。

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

## 说明

- 桌面三平台使用 Tauri 常规构建：`pnpm dev:desktop` / `pnpm build:desktop`
  （即 `cd apps && tauri dev | build`），编译检查用
  `pnpm check:desktop`（`cargo check --manifest-path apps/Cargo.toml`）。
- `tauri dev` 的监听范围：CLI 只把 Rust 一侧（`apps/src`，含 build.rs、
  capabilities/、icons/，以及根目录配置）纳入监听；`apps/.taurignore` 把
  `ui/src/`、`ui/public/`、`ui/dist/`、`ohos/`、`dist/` 排除在外，改动这些
  目录下的文件不会重启窗口。已实测：应用运行中改动 `apps/ui/src/main.ts`、
  `apps/ohos/oh-package.json5` 均无重建；改动 `apps/src/icons/32x32.png`
  触发 "Rebuilding application"。
- Tauri 三端版本必须同 major/minor（`tauri build` 有硬校验）：Rust 侧 fork 的
  `tauri` 是 2.12.3，npm 侧锁 `@tauri-apps/api ~2.12.5`、`@tauri-apps/cli
  ~2.12.6`（`~` 锁死小版本，避免安装时漂到 2.13）。桌面构建用 npm 的官方
  `@tauri-apps/cli`，版本校验已实测通过（`cd apps && pnpm exec tauri build
  --no-bundle` 完整成功）；桌面安装包打包未验证。
- 真机调试统一走 `pnpm ohos:run`（dev product，独立包名）。
