# TypeScript 编码规范

> 配合同目录 [AGENTS.md](AGENTS.md) 的全局约束使用。本文件是 **TS 语言级**规范；Vue 组件/模板专属规范（`<script setup>` 组织、模板、defineProps、reactive 等）见 [vue-rules.md](vue-rules.md)。

### 2.3 函数声明

- 最外层独立函数必须用 `function` 声明，禁止 `const fn = () => {}`
- 函数内部回调一律用箭头函数（`computed`、`Array.map/filter/forEach`、`.catch`、`setTimeout` 等）
- Promise 一律 `async/await` + `try/catch`，禁止 `.then/.catch` 链式调用

### 2.5 常量规范

- 模块级常量使用 `UPPER_SNAKE_CASE`：`FILTER_OPS`、`NUMBER_TYPES`
- 响应式状态使用 `camelCase`：`loading`、`tableList`、`showConfigModal`
- 私有模块变量使用 `_camelCase` 前缀：`_sqlBlurTimer`、`_pivotKeyCounter`
- 魔法字符串必须抽为常量，禁止硬编码
- 魔法字符串抽为 `const` 常量（大写+下划线）
- 公用常量集中放在公共常量模块，不散落在业务文件里

### 2.9 函数命名约定

| 前缀 | 用途 | 示例 |
|------|------|------|
| `fetch` | 获取数据（网络请求） | `fetchTableList()` |
| `load` | 加载数据（可能含缓存） | `loadSubmissions()` |
| `handle` | 事件处理 | `handleSubmit()`、`handleFileChange()` |
| `on` | 组件事件回调 | `onMenuSelect()` |
| `do` | 执行操作 | `doLogout()`、`doDelete()` |
| `open` | 打开弹窗/页面 | `openEditRow()` |
| `close` | 关闭弹窗 | `closeModal()` |

### 2.10 JSDoc 函数注释

- **所有函数必须有注释，没有例外**：对外暴露的函数（`defineExpose` 的方法、composable 导出的函数、模块导出入口）用**多行 JSDoc**；内部私有函数也必须有注释——用多行 JSDoc 或一行 `//` 说明意图，禁止零注释函数
- **块注释必须换行**：`/**` 之后必须换行，禁止 `/** xxx */` 单行形式；interface / enum / type 顶部的定性注释同样必须多行（格式细则见 [vue-rules.md](vue-rules.md) 2.2）

```typescript
/**
 * 打开编辑弹窗
 *
 * @param row - 要编辑的行
 */
function openEditRow(row: Record<string, unknown>) { ... }
```

> **注释格式（2.2 / 2.10）管"怎么写"，下方 2.12 管"写什么、写不写"。两者配合使用。**（2.2 见 [vue-rules.md](vue-rules.md)）

### 2.12 注释内容质量原则（强制）

> 注释的本质是**补充代码无法表达的信息**，不是给代码配翻译。下面是从实际项目提炼的注释质量准则，与 2.2（格式要求，见 [vue-rules.md](vue-rules.md)）配合使用。本原则语言无关。

#### ① 注释密度与代码复杂度成正比，不平均用力

注释投入应聚焦于收益最高的地方，而不是逐行覆盖：

- **复杂业务逻辑**（异步重连、状态机、坐标计算、防抖/节流、并发控制、复杂 SQL）→ **密集注释**，每一步意图都要写清。
- **纯数据/配置类**（简单 model、type、enum、API wrapper、常量声明）→ **近乎零注释**，类型与命名已自解释。

判断标准：**删掉这条注释，读代码的人还能不能在合理时间内看懂？** 能看懂 → 不该写；看不懂（隐藏了决策、边界、约束）→ 必须写。

#### ② 行内注释只解释"为什么"，禁止复述"是什么"

**好的行内注释**讲的是代码读不出来的东西——决策依据、边界条件、兜底策略、踩坑记录：

```typescript
// ✓ 解释决策：为什么这么做
// 指数退避：3s、6s、12s……封顶 60s，避免服务端故障时重连风暴
const delay = Math.min(BASE_DELAY * Math.pow(2, attempt), 60_000);

// ✓ 解释边界：什么情况下走这条分支
// 页面切到后台也保持连接（报警监控场景不能因为标签页隐藏而漏报）

// ✓ 解释兜底：处理了什么异常情况
// 防止并发请求时弹出多个提示框
```

**禁止**把变量名、函数名、语法本身复述一遍——这类注释零信息量，只会增加维护负担：

```typescript
// ✗ 复述变量名（废话）
// msg 变量
const msg = err.response?.data?.error

// ✗ 复述语法（废话）
// for 循环 / if 判断 / return 返回

// ✗ 复述函数名（废话，JSDoc 外衣也救不了）
/**
 * init
 */
function init() { ... }

// reactive
const state = reactive({ ... })
```

> **红线**：`// xxx 变量`、`// 解构结果变量`、`/** 函数名 */`、`// 初始化`（紧邻 `init` 调用）等一律视为废话注释，禁止提交。

#### ③ 类型定义是注释最该投入的区域

`enum` / `interface` / `type` 是全项目注释收益最高的地方，应重点维护：

- **每个 enum/interface 顶部**用一句话多行 JSDoc（`/**` 后换行）定性说明用途。
- **enum 成员逐个**用中文标注含义（禁止裸枚举值无注释）。
- **业务枚举**应同步提供 `label` 文本，杜绝前端魔数映射。

```typescript
/**
 * 告警级别
 */
export enum AlarmLevel {
    /** 
     * 严重
     */
    SEVERITY,
    /** 
     * 中等
     */
    MEDIUM,
    /**
     * 一般
     */
    GENERAL,
}
```

interface 字段注释按复杂度决定：简单自解释字段可不写，含业务约束的字段（如"单位为毫秒""可选，仅在 xxx 场景返回"）必须注释。

#### ④ API/工具函数的对外契约必须注释

对外暴露的函数（API 封装方法、composable 导出函数、`defineExpose` 的方法）是对外契约，必须用 JSDoc 写清：

- 第一行：**中文一句话说明功能**（不要只写函数名）。
- `@param`：参数有业务含义时**必须写中文描述**，不要只列参数名当摆设。
- `@returns`：返回值非显然时（复杂结构、特殊约定）才写，无意义的空 `@returns` 一律删掉。

```typescript
/**
 * 查询摄像机在指定时间范围内的录像文件列表
 *
 * @param cameraId - 摄像机ID
 * @param startTime - 开始时间戳（13位毫秒）
 * @param endTime - 结束时间戳（13位毫秒）
 */
export async function fetchRecordList(cameraId: string, startTime: number, endTime: number) { ... }
```

#### ⑤ 不搞形式主义

- **不写文件头注释**（作者/日期/版权）——这些 git 已有记录，不污染源码。
- **不用分隔线**（`// ====`）强行分区——靠 JSDoc + 空行天然分区即可。
- **不保留被注释的死代码**——待办用 `// TODO: 说明` 标记，调试代码用完即删，禁止把整段逻辑或 `console.log` 注释后留在源码里。

#### ⑥ 2.2「所有 const/let 必须注释」的边界澄清

2.2 要求 const/let 加注释是为了**提示命名意图**，但**不得沦为废话**。当变量名已经足够清晰时，注释可省略：

```typescript
// ✓ 变量名清晰，无需注释
const loading = ref(false)
const tableList = ref<TableItem[]>([])

// ✓ 变量名不够直观，或赋值意图不明显，才需要注释
const safe = SqlSanitizer.sanitize(raw)  // 转义后用于拼接的 SQL 片段
```

**核心判断**：注释要提供"命名/类型表达不出来的东西"，否则宁可省略。这是对 2.2 的质量约束，不是豁免——格式（用 `//`）仍按 2.2（[vue-rules.md](vue-rules.md)）执行。
