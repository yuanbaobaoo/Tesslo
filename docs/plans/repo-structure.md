# 仓库结构与边界

> 本文描述当前有效的目录职责、依赖方向与工具链决策。旧的仓库收敛方案与执行
> 记录已归档：
> [../archive/repo-consolidation-2026-12.md](../archive/repo-consolidation-2026-12.md)。
> 引擎技术方案见 [architecture-engine.md](../architecture-engine.md)；架构总览见
> [../architecture.md](../architecture.md)；构建与设备验证见
> [../build.md](../build.md)。

## 1. 目录地图

| 路径                                                      | 职责                                                                                                                                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `package.json` / `pnpm-workspace.yaml` / `pnpm-lock.yaml` | 仓库级脚本（18 条）与 devDependencies；pnpm 工作区成员只有 `apps/ui`                                                                                                                                         |
| `core/`                                                   | 唯一的 Rust 库 crate `tesslo-core`（31,675 行）                                                                                                                                                              |
| `core/src/engine/`                                        | 引擎：`model/`、`scheduler/`、`primitives/`、`value/`、`compiler/`、`audio/`、`blocks/` 与 `frame.rs`、`paint.rs`、`render.rs`、`svg.rs`                                                                     |
| `core/src/host/`                                          | 宿主能力：`store/`（项目库）、`assets/`（素材寻址）、`link/`（外设）；依赖文件与网络，仅原生编译                                                                                                             |
| `core/src/abi/`                                           | wasm ABI：project、control、tick、render、blocks、audio、sound、svg、paint、color、encode                                                                                                                    |
| `core/src/bin/`                                           | 原生可执行 `tesslo-trace`、`tesslo-bench`                                                                                                                                                                    |
| `apps/`                                                   | Tauri 应用根（独立 Cargo 工作区）：`Cargo.toml`、`Cargo.lock`、`tauri.conf.json`、`tauri.dev.conf.json`、`.taurignore`                                                                                       |
| `apps/src/`                                               | Rust 壳 `tesslo-desktop`：`lib.rs`、`main.rs`、`projects.rs`、`build.rs`，配套 `capabilities/` 与 `icons/`                                                                                                   |
| `apps/ui/`                                                | Vue 3 前端包 `@tesslo/ui`：`editor/`、`stage/`、`library/`、`player/`、`engine/`、`platform/`、`styles/`                                                                                                     |
| `apps/ohos/`                                              | 鸿蒙壳工程（ArkTS + hvigor），入库并手工维护；本机签名的 `build-profile.json5` 不入库，入库模板是 `build-profile.template.json5`                                                                             |
| `apps/gen/`、`apps/target/`                               | tauri-build 生成的 schema 与 cargo/ohrs 构建缓存，均不入库                                                                                                                                                   |
| `resources/`                                              | `media/`（1,328 个素材文件，文件名即 `md5.ext`）+ `library-meta/`（sprites / backdrops / costumes / sounds 四份清单）                                                                                        |
| `scripts/`                                                | wasm 与素材同步（`sync-core-wasm.mts`、`sync-media-library.mts`）；鸿蒙构建 / 签名 / 装机 / 发版（`ohos-*.ts`）；环境体检（`env.ts`）、上架密钥生成与密码密文化（`release-keygen.ts`、`signing-encrypt.ts`） |
| `tests/`                                                  | 单元与契约测试、金标准 `gold/`（29 个用例）与语料 `corpus/`（24 个）、wasm 运行时测试、测试支撑 `support/`                                                                                                   |
| `docs/`                                                   | 文档；`docs/archive/` 放已失效的历史文档                                                                                                                                                                     |
| `.agent/`                                                 | `AGENTS.md` + 三份语言规则（项目无关）+ `release-rule.md`（项目发版规则）                                                                                                                                    |
| `rust-toolchain.toml`                                     | Rust 工具链固定：1.99.0（rustfmt / clippy）+ `wasm32-unknown-unknown`、`aarch64-unknown-linux-ohos` 两个 target                                                                                              |
| `.oxlintrc.json` / `.oxfmtrc.json`                        | lint 与格式化规则：correctness 类规则按 error，中文文档保持原换行不重排                                                                                                                                      |
| `tsconfig.node.json`                                      | 仓库级 TS 类型检查入口（`pnpm typecheck` 先跑它，再跑前端的 vue-tsc）                                                                                                                                        |
| `.env` / `.hvigor/`                                       | 本机环境与构建缓存（均不入库）：`.env` 声明 HarmonyOS CLT 路径（`DEVECO_CLI_CLT_PATH` 等）                                                                                                                   |

规模：Rust `core/` 31,675 行、`apps/src` 3,187 行；TS/Vue（`apps/ui/src`、`scripts`、`tests`）约 9.85 万行。

## 2. 依赖方向与边界

### 2.1 依赖方向

```text
apps/ui/src/editor、stage   →   @/engine          →   （无下游）
apps/ui/src/platform        →   @tauri-apps/api   （全仓库唯一 import 点）
apps/src（Rust 壳）         →   tesslo-core       （path 依赖）
```

- `@/engine` 是 wasm 胶水与格式编解码（`engine/wasm/`、`engine/formats/`）：
  解码引擎每拍产出的二进制帧、编解码 `.sb3` / `.tess`，不碰宿主；它是前端的
  底座，下游没有任何模块依赖它。
- `@/platform` 是前端访问宿主能力的唯一出口，也是唯一 `import @tauri-apps/api`
  的目录（当前只有 `platform/desktop.ts`）；`@/engine` 不得反向依赖
  `@/platform`，否则引擎胶水被拖进宿主依赖，无法在纯浏览器与 node 测试里运行。
- `apps/src` 只做 Tauri command 装配（项目库、导出、外设桥接的命令注册），
  业务实现都在 `core`。
- `core/src/engine/` 不做 IO；`core/src/host/` 才依赖文件与网络。host 的依赖用
  Cargo target 门控（`cfg(not(target_arch = "wasm32"))`）：wasm 构建根本编译不到
  host，`tesslo_core.wasm` 产物因此干净——这一半由编译器保证。

### 2.2 谁在守边界

| 边界                                                       | 守卫方式                                                                                                                   |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 未声明的跨包依赖                                           | **机制**：pnpm isolated 链接器。每个包的 `node_modules` 只含它自己声明的依赖，未声明的 import 在 tsc / Vite 解析期直接失败 |
| `@/engine` 不依赖 `@/platform`、UI 分层不直接 import Tauri | **评审**：oxlint 只启用 correctness 类规则，没有包边界规则，TS 层内的方向约束靠 code review                                |
| `core` 的 engine / host 分层                               | **机制**：Cargo target 门控保证 host 进不了 wasm；gate 之外的分层细节靠评审                                                |
| Rust 壳只装配不实现                                        | **评审**                                                                                                                   |

## 3. 清单与工作区

4 份清单，各管一摊：

| 清单                   | 管什么                                                                           |
| ---------------------- | -------------------------------------------------------------------------------- |
| 根 `package.json`      | 18 条仓库级脚本 + devDependencies；发版版本源（规则见 `.agent/release-rule.md`） |
| `apps/ui/package.json` | 前端包 `@tesslo/ui`：依赖与 `dev` / `build` / `typecheck` 三条脚本               |
| `core/Cargo.toml`      | 库 crate `tesslo-core`：engine + host + abi + 两个 bin                           |
| `apps/Cargo.toml`      | 壳 crate `tesslo-desktop`；`[patch.crates-io]` 锁定 Tauri 社区 fork              |

Rust 是**两个独立 Cargo 工作区**：`apps/` 自带 `[workspace]` 与 `Cargo.lock`，
因为它必须用 `[patch.crates-io]` 把 tauri / wry / tao 三个 crate 换成社区 fork 的
固定 rev；若并进 `core/` 的工作区，这套补丁会传染给引擎构建。两份 `Cargo.lock`
是这一隔离的代价。

pnpm 工作区成员只有 `apps/ui`，且 `pnpm-workspace.yaml` 必须显式存在——没有这个
文件，根目录的 `pnpm install` 不会安装 `apps/` 下的依赖。Rust crate 自带
`Cargo.toml`，不在 pnpm 成员表里。

## 4. 产物

| 产物                              | 产出方式                                                                                   | 位置                                                                           |
| --------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `tesslo_core.wasm`（唯一的 wasm） | `scripts/sync-core-wasm.mts`（cargo 构建 wasm32 后拷贝）                                   | `apps/ui/public/wasm/`；不入库，`pnpm build:ui` 每次先同步，保证页面与核心同源 |
| 鸿蒙 HAP                          | `pnpm ohos:build`（ohrs 交叉编译 + hvigor 打包，只构建不签名）                             | `apps/ohos/entry/build/<product>/outputs/<target>/`                            |
| 上架 `.app`（zip 形态）           | `pnpm ohos:release --app.product <名称>`                                                   | `apps/ohos/build/outputs/<product>/`（`*-signed.app`）                         |
| 桌面应用                          | 手工 `tauri dev` / `tauri build`（无专用脚本；`apps/.taurignore` 让 dev 只监听 Rust 一侧） | 安装包打包未验证                                                               |

鸿蒙构建链路（不经过 Tauri CLI）：

```text
pnpm build:ui          前端构建；wasm 与素材同步进 apps/ui/public/
ohrs build             Rust 壳交叉编译成 .so，拷进 apps/ohos/entry/libs/arm64-v8a/
ohpm install           在 apps/ohos 里
hvigorw assembleHap    按 product 出包（buildMode 由 --release 决定，默认 debug）
```

注意：`ohrs` 生成的 `index.d.ts` 不拷进壳工程（hvigor 的 strip 任务会对它告警）。

发版规则（tag、版本源、签名材料）见
[../../.agent/release-rule.md](../../.agent/release-rule.md) 与
[../release-signing.md](../release-signing.md)。

## 5. 工具链决策（现行）

| 决策               | 采用                                                                             | 为什么                                                                                          |
| ------------------ | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 包管理与运行时     | pnpm + Node ≥24                                                                  | 仓库脚本、依赖管理与构建签名流程统一挂在 pnpm 脚本上                                            |
| lint 与格式化      | oxlint + oxfmt                                                                   | 单包覆盖两类检查；correctness 类规则即门禁，格式检查并入 `pnpm lint`                            |
| 鸿蒙 Rust 交叉编译 | ohrs（ohos-rs 的命令行工具）                                                     | 把 Rust 壳交叉编译成鸿蒙可加载的 `.so`                                                          |
| Tauri（Rust 侧）   | 社区 fork `Darkatse/tauri` rev `ed12183`（tauri 2.12.3，配套 OHOS 版 wry / tao） | Tauri 官方没有鸿蒙后端，fork 提供 OHOS 支持；桌面与鸿蒙共用同一份壳代码                         |
| Tauri（npm 侧）    | `@tauri-apps/cli` ~2.12.6、`@tauri-apps/api` ~2.12.5                             | Tauri 要求 CLI / Rust crate / JS api 三者同 major.minor，用 `~` 锁定小版本对齐 Rust 侧 2.12.x   |
| 鸿蒙签名与包名差异 | hvigor 多 product（`default` / `release` / `dev`）                               | 三个 product 分别承载未签名产物、上架签名组、dev 调试签名组与 dev 包名，构建侧零分支逻辑        |
| dev 身份注入       | `TAURI_CONFIG` 环境变量合并 `apps/tauri.dev.conf.json`                           | Tauri 官方的配置合并机制（tauri-build 与 tauri-codegen 都读）；Rust 侧 Tauri 配置是编译期内嵌的 |

## 6. 决策记录

- **2026-12-01 包收敛**：多包布局收敛为单一 crate `tesslo-core`（engine + host +
  abi 同 crate、模块分层），wasm 产物收敛为 `tesslo_core.wasm` 一个，lint 工具换成
  oxlint + oxfmt。方案与执行记录见
  [../archive/repo-consolidation-2026-12.md](../archive/repo-consolidation-2026-12.md)。
- **2026-12-02 apps/ 布局**：`apps/` 收敛为 Tauri 应用根——Rust 壳落在 Cargo 默认的
  `apps/src/`（构建脚本、能力声明、图标一并收进），`ui/` 与 `ohos/` 作为子目录并列，
  `gen/` 不入库；`apps/.taurignore` 把前端与鸿蒙工程排除出 Tauri CLI 的 dev 监听。
  理由与细节见归档文件。
- **2026-12-02 身份恢复**：正式身份 `io.github.yuanbaobaoo.tesslo` / `Tesslo` 定义在
  `apps/tauri.conf.json`；dev 身份是它的配置变体 `apps/tauri.dev.conf.json`
  （`io.github.yuanbaobaoo.tesslo.dev` / `Tesslo-dev`），构建 dev 包时经
  `TAURI_CONFIG` 合并；dev 包与正式包同机共存。
- **2026-12-02 壳工程引擎**：鸿蒙构建走 `apps/ohos` 壳工程（ohrs + hvigor），不经过
  Tauri CLI；`scripts/ohos-*.ts` 是工具链薄封装。
- **2026-12-02 Tauri npm 侧对齐 2.12.x**：npm 侧 CLI / api 与 Rust 侧 fork
  （tauri 2.12.3）同 minor，满足 Tauri 的三方版本硬校验，桌面构建实测通过。
- **2026-12-02 脚本收敛到 17 条**：仓库级脚本收敛为根 `package.json` 的 17 条；
  没有安装钩子，`pnpm install` 不检查鸿蒙工具链，需要时显式跑 `pnpm ohos:check`。
- **2026-12-02 不替使用者下载工具链**：去掉 `ohos:setup` 与 `env.ts` 的下载 /
  自愈能力，`env.ts` 只做体检（`status`）；工具链由使用者自行安装，
  `scripts/toolchain.lock.json` 保留作为 CI 下载 CLT 的声明来源。
- **2026-12-02 证书组以 product 参数选择**：`ohos:sign` / `ohos:release` 以
  `--app.product <名称>` 选择证书组（签名组绑定在 hvigor product 上，新增一组证书 =
  在 `build-profile.json5` 加一个 signingConfig 和一个引用它的 product）；
  `ohos:build` 只构建不签名（`--release` 决定 hvigor buildMode），CI 直接调它；
  `ohos:run` 固定 dev 包名与 dev 调试证书。

各决策的取舍过程见归档文件；本文只保留现行结论。
