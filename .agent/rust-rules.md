# Rust 编码规范

> 适用于全部 Rust 代码。以 Rust 官方惯例（rustfmt / clippy / API Guidelines）为准，在 [TypeScript 规范](typescript-rules.md)与 [Vue 规范](vue-rules.md)所表达的通用原则上映射适配；与 TS/Vue 规范冲突时以本文件为准。配合同目录 [AGENTS.md](AGENTS.md) 的全局约束使用。

### 5.0 TypeScript / Vue → Rust 映射总览

| 源规范（TypeScript / Vue） | Rust 对应做法 |
|---|---|
| TypeScript 对象/类字段直接暴露 | 数据字段默认 `pub` 或同模块可见；不写 getter/setter 样板，只有需要维护不变量时才提供方法 |
| TypeScript 的 `/** */` JSDoc | rustdoc `///` / `//!`，中文说明，`///` 与文档正文之间不留空行；内部用 `//` |
| TypeScript 的 `interface` + 实现类 | trait 用小接口、按需抽象；实现类型用业务名，不加 `I`/`Impl` 样板 |
| `UPPER_SNAKE_CASE` 常量、`camelCase` 函数 | 常量和静态项用 `SCREAMING_SNAKE_CASE`；函数/变量/模块用 `snake_case`；类型/trait 用 `CamelCase` |
| TypeScript 的 `console.log` / 调试输出 | 不引入日志框架；结果输出与诊断输出分离（结果走 stdout、诊断/进度走 stderr），禁止 println 混用污染 JSON |
| TypeScript 的分层（入口 → 业务 → 数据） | 依赖方向单向：入口层 → 业务层 → 数据/配置层；数据访问收敛在数据层，入口层不直接做 IO |
| TypeScript `enum` + 中文 `label` | Rust enum + `label()`/`parse()`，禁止业务层散落硬编码字符串比较 |
| async/await + try/catch | `Result<T, E>` + `?`；错误用 `thiserror` 定义，禁止用 `unwrap` 表达可恢复失败 |
| 表驱动状态集中管理 | 用 struct/enum 集中表达状态与配置，不散落多个全局变量 |

### 5.1 基本约定

- 工具链版本用 `rust-toolchain.toml` 固定（含 `rustfmt` + `clippy` 组件）；提交前必须通过：
  - `cargo fmt --check`
  - `cargo clippy --all-targets -- -D warnings`
  - `cargo test --all-targets`
- 标识符用英文：函数/变量/模块 `snake_case`，类型/trait/enum `CamelCase`，常量/静态项 `SCREAMING_SNAKE_CASE`；
- 注释与用户可见错误用中文，注释只解释“为什么/约束”，不复述代码；
- **禁止 `unsafe`**；确有必要时必须单独评审，并写明安全前提；
- 依赖保持最小；新增依赖必须说明用途，优先标准库与项目已有依赖；
- 默认同步阻塞实现，不引入 tokio/async 运行栈；
- 内嵌资源用 `include_str!`/`build.rs` 生成，不在运行期依赖仓库相对路径；
- 单文件控制在约 500 行以内；超过时按职责拆分；生成文件除外。

### 5.2 注释风格

#### 5.2.1 格式规则

| 目标 | 格式 | 要求 |
|---|---|---|
| 公开模块 | `//!` | 文件/模块顶部，说明职责与边界 |
| 公开函数/类型/字段/常量 | `///` | 中文一句话说明用途；有约束时补充参数/返回值/错误语义 |
| 私有函数/内部实现 | `//` | 解释决策、边界、兜底；禁止复述代码 |
| 功能分组 | `// ==================== 分组 ====================` | 仅在长文件确有必要时使用 |

```rust
/// 查询指定时间范围内的记录。
///
/// `start_ms` / `end_ms` 均为 13 位毫秒时间戳；范围非法时返回 `AgentError`。
pub fn fetch_records(start_ms: i64, end_ms: i64) -> Result<Vec<Record>, AgentError> {
    // ...
}
```

- 实现 trait 时不重复 trait 已写明的文档；
- 不写作者/日期/版权头；不保留被注释的死代码；待办用 `// TODO: 说明`。

#### 5.2.2 字段注释与空行

```rust
/// 用户展示对象。
pub struct UserView {
    /// 用户 ID
    pub id: i64,
    /// 显示名称
    pub name: String,
}
```

- 多行结构体/枚举/函数定义之间空一行；简单单行声明可紧凑；
- 字段有业务单位/可选条件/默认值时必须在字段文档中写明。

#### 5.2.3 注释内容质量（继承 TypeScript 2.12）

- 注释密度与复杂度成正比：复杂状态机、重试、限速、事务、协议映射密集注释；简单 DTO/常量近乎零注释；
- 行内注释只写“为什么”：决策依据、边界条件、兜底策略、踩坑记录；
- 类型定义优先注释：业务 enum/struct 顶部说明用途，enum 成员逐个中文标注；
- 公开契约必须说明：功能一句话、参数业务含义、非显然返回值/错误；
- 禁止 `// i 变量`、`// 循环`、`// 返回` 这类废话；禁止无信息量的空文档。

### 5.3 命名规范

#### 5.3.1 常量与魔法值

- 魔法字符串/数字必须抽为常量，集中在文件顶部 `const` 区域；
- 常量用 `SCREAMING_SNAKE_CASE`，如 `MAX_OUTPUT_BYTES`、`DEFAULT_TIMEOUT_MS`；
- 私有模块常量同规则，不加 `_` 前缀。

#### 5.3.2 函数/方法动词

| 动词 | 用途 | 示例 |
|---|---|---|
| `get` / `fetch` | 获取数据（网络/查询） | `get_report_detail`、`fetch_page` |
| `list` | 查询列表 | `list_tables` |
| `load` | 加载配置/持久化数据 | `load_config` |
| `handle` | 处理请求/事件 | `handle_call` |
| `parse` | 字符串/JSON → 类型 | `parse_args`、`parse_manifest` |
| `build` | 构造复杂值 | `build_manifest` |
| `open` / `close` | 打开/关闭资源/浏览器 | `open_browser`、`close_browser` |

构造函数优先 `new`（简单值）或 `from_*`（转换）；避免 `get_` 前缀包裹 trivial 字段访问。

#### 5.3.3 trait 与实现

- trait 保持小而聚焦，按消费方需要定义；单一实现不预埋 trait；
- 不使用 `I`/`Impl` 命名；实现类型用业务名；
- 不为了“面向接口”把简单函数包成 trait；优先具体类型 + 组合。

### 5.4 类型与数据建模

- 优先定义 typed struct/enum，不用 `serde_json::Value` 贯穿业务层；只有结构确实动态的字段才在边界使用 `Value`；
- 缺失字段用 `#[serde(default)]`；上游可能返回 `null` 的字段显式处理，保持既有零值/`Option` 语义；
- JSON 字段名按契约使用 `#[serde(rename = "...")]` / `rename_all = "camelCase"`，不随意改字段名/类型；
- 时间统一使用毫秒级 `i64` Unix 时间戳；格式化按需求使用 `chrono`；
- 业务 enum 提供 `as_str`/`label`/`parse` 等集中方法，禁止业务代码散落字符串比较；
- 数据字段默认直接访问；只有需要校验、派生、脱敏或只读转换时才提供方法；
- 复杂构造用显式 `new`/`from_*`，不在 `Default` 里塞业务逻辑。

### 5.5 分层与模块边界

- 依赖方向单向：入口层 → 业务层 → 数据/配置层；入口层不直接做 IO、不直接拼输出格式；
- 配置读取集中在配置模块，环境变量覆盖只在那里处理；
- 错误码/退出码映射只维护一处，命令层不得自行 `process::exit` 多套逻辑；
- 对外返回 typed struct；不用 `serde_json::Value` 代替 DTO；
- 静态资源内嵌，不依赖运行期仓库路径。

### 5.6 错误处理

- 统一 `Result<T, E>`，`E` 为本模块的错误类型（或模块专用错误），用 `?` 传播；
- 错误类型用 `thiserror`，错误码/`retryable`/`needs_human`/`remedy` 集中定义；
- **运行期禁止 `unwrap()`/`expect()`**；仅测试、启动期不可恢复常量解析使用，并写明原因；
- 不静默吞错：空 `if let Err(_) = ...` / `let _ =` 仅允许在明确的清理/尽力而为场景，必须注释；
- 用户可见错误中文、精准；底层错误保留上下文，不暴露 token/cookie/密码；
- 禁止 `panic!` 处理正常业务失败；`panic` 只用于程序不变量被破坏；
- 退出码：
  - 退出码集中定义在一处：`0` 成功；`1` 业务失败；`64` 参数/用法错误；其余取值由项目定义并只在一处登记。

### 5.7 日志与输出契约

- stdout 只放命令结果；stderr 放错误、进度、诊断；
- 机器可读模式（如 `--json`）stdout 必须恰好一个 JSON 文档（`--pretty` 除外）；日志/进度不得污染 stdout；
- 命令失败：非零退出码 + stderr 单行 `{"error":"...","hint":"..."}`；
- 人类日志用 `eprintln!`/现有输出封装，不引入日志框架；进度事件按 JSONL 写 stderr/文件；
- 不打印 Authorization、cookie、token、账号密码；错误和调试输出同样脱敏。

### 5.8 代码组织顺序

Rust 文件内部按：

```text
① //! 模块说明
② use 导入
③ const / static
④ 类型定义（struct/enum/type）
⑤ impl / trait 实现
⑥ 公开函数
⑦ 私有函数
⑧ #[cfg(test)] 测试模块
```

- `cargo fmt` 为唯一格式标准；
- 功能分组用空行与模块拆分，不靠长分隔线；
- 删除无用 `use`/死代码，禁止 `#[allow(dead_code)]` 掩盖过期实现（确需保留时写明用途）；
- 模块级常量集中，不散落在函数内部重复定义。

### 5.9 并发、IO 与外部进程

- 默认串行阻塞；只有明确收益时才用线程，线程必须 `join`/有退出路径；
- Ctrl-C/取消用 `ctrlc` 或显式标志，清理临时文件、锁、子进程；
- 外部进程（浏览器、子进程）必须设置超时，并在退出路径关闭/回收；
- 文件写入：凭据 `0600`，临时文件 + 原子 `rename`；CSV UTF-8 BOM、标准引号、LF；
- 路径限制在工作目录/显式目录，防止路径穿越；不把业务数据拼入 URL。

### 5.10 测试与构建

- 新增能力/命令必须有单元或命令级测试，覆盖成功、参数错误、服务端/网络错误；
- 纯函数优先测试：参数解析、错误映射、CSV、manifest、JSON 序列化；
- 测试用本地 mock/fixture，不访问生产、不依赖真实账号数据；
- 表驱动测试可用 `#[test]` + 数组/迭代；测试文件与被测代码同模块或 `tests/`；
- 构建命令集中在单一脚本入口，不维护多套构建脚本；
- 交叉编译所需的 linker/CC/AR 放 `.cargo/config.toml`，不散落在脚本里；
- 构建产物不含签名与凭据；签名由发布流程单独执行，仓库不产出、不代签；
- 不提交 `target/`、`dist/`、`bin/`、临时文件。
