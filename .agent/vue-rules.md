# Vue 编码规范

> 配合同目录 [AGENTS.md](AGENTS.md) 的全局约束使用。本文件是 **Vue 组件/模板**专属规范；TS 语言级规范（函数声明、常量、命名动词、JSDoc、注释质量原则 2.3/2.5/2.9/2.10/2.12）见 [typescript-rules.md](typescript-rules.md)。

### 2.1 `<script setup>` 代码组织顺序（强制）

所有 `.vue` 文件统一使用 `<script setup lang="ts">`，代码按以下顺序组织：

```
① import 语句
② const / let / ref / reactive / computed 声明
③ defineProps / defineEmits
④ 生命周期钩子（onMounted、onBeforeUnmount 等）
⑤ defineExpose（如有）
⑥ watch 监听器
⑦ function 声明
```

**注意**
在声明const时，如果是单行声明的，则不用空行；多行声明则需要换行。

```
// 单行声明的，不需要空行
const containerRef = ref<HTMLElement | null>(null);
// 单行声明的，不需要空行
const isFullscreen = ref(false);

// 多行声明的，必须空行
const props = defineProps<{
	cameraData?: CameraData | null;
}>();

// 多行声明的，必须空行
const emit = defineEmits<{
	(e: "click-camera", camera: CameraData): void;
}>();

...
```

### 2.2 注释风格

| 目标 | 格式 | 要求 |
|------|------|------|
| const / let 变量 | `//` 单行注释 | **所有** const/let 都必须加，包括 useRoute()、ref()、computed() |
| 对外暴露的 function 声明 | `/** */` JSDoc | `/**` 后必须换行；内部私有函数按 2.10 执行（[typescript-rules.md](typescript-rules.md)） |
| watch / onMounted | `/** */` 多行 | `/**` 后必须换行 |
| enum 枚举成员 | `//` 或 `/** */` 多行 | 禁止 `/** 中文 */` 单行形式 |

**禁止：**
- `/** 摄像机列表 */` 用于 const → 必须用 `//`
- `/** 获取列表 */` 单行 JSDoc → `/**` 后必须换行

> 注释**写什么、写不写**的质量原则见 [typescript-rules.md](typescript-rules.md) 2.12（强制，语言无关）。

### 2.4 watch 写法

```typescript
// ✓ 正确：紧凑写法
watch(() => props.modelValue, (newVal) => {
    // handle change
});

// ✗ 禁止：拆成多行参数
watch(
    () => props.modelValue,
    (newVal) => { /* ... */ }
);
```

### 2.6 模板内样式规范

- **禁止**在模板内直接写带单位的 style 属性（如 `style="width: 12px; height: 12px"`）
- **允许**仅在模板内写颜色等简单样式（如 `style="color: #666; background-color: #f5f7fa"`）
- **推荐**带单位的样式统一在 `<style scoped>` 内定义

### 2.7 defineProps / defineEmits 泛型风格

```typescript
// ✓ 推荐：TypeScript 泛型 + withDefaults
const props = withDefaults(defineProps<{
    title: string;
    required?: boolean;
}>(), {
    required: false,
});

// ✓ 推荐：Emits 泛型注解
const emit = defineEmits<{
    (e: "close"): void;
    (e: "submit", data: FormData): void;
}>();
```

### 2.8 reactive 集中状态管理

对于有 3 个以上响应式状态的组件，推荐使用 `reactive` 集中管理：

```typescript
const state = reactive({
    show: false,
    loading: false,
    editMode: false,
    data: null as UserVO | null,
});
```

- 简单状态（1-2 个）继续用 `ref` 即可
- 集中式 `state` 对象便于一眼看清组件所有状态

### 2.11 Vue 模板标签格式规范

**禁止：** 紧凑的一行式或属性不对齐的格式

```vue
<!-- ✗ 禁止：属性不对齐且内容在同一行 -->
<button
     v-for="tag in item.tags"
     :key="tag"
     type="button"
     class="site-btn-primary"
>{{ labelMap[tag] || tag }}</button>
```

**推荐格式 1（长度不超过一页）：** 属性和内容对齐

```vue
<!-- ✓ 正确：属性对齐，内容对齐 -->
<button v-for="tag in item.tags" :key="tag" type="button" >
    {{ labelMap[tag] || tag }}
</button>
```

**推荐格式 2（长度超过一页需要换行）：** 增加缩进的对齐格式

```vue
<!-- ✓ 正确：增加缩进，属性对齐，内容对齐 -->
<button
    v-for="tag in item.tags"
    :key="tag"
    type="button"
    class="site-btn-primary"
>
    {{ labelMap[tag] || tag }}
</button>
```

---

## 5.4 异步操作 UX 规范（强制）

> 所有涉及异步请求的操作（保存、提交、删除、加载等）必须遵守以下规则，**核心原则：页面展示与实际数据必须一致，不能为了交互便利而牺牲数据一致性**。

### 5.4.1 批量编辑场景：本地编辑 + 统一保存

当一个表单/弹窗/抽屉包含多项可编辑内容（如勾选列表、字段配置）时：

- **禁止即时逐项保存**：每次勾选/取消都发请求会导致竞态条件、失败不一致、无锁定等问题。
- **必须采用本地编辑模式**：所有编辑操作只更新本地状态（内存），不发请求。
- **统一保存按钮**：底部放「保存」按钮，点击后一次性提交全部变更。
- **保存成功后刷新**：`await` 保存请求成功后，重新拉取数据覆盖本地状态，确保页面展示与数据源一致。
- **保存失败保留本地状态**：失败时本地编辑内容不变，用户可重试，不能清空用户的编辑。

### 5.4.2 Loading 状态与防重复操作

任何异步操作执行期间必须：

1. **Loading 遮罩/提示**：在组件或页面层面展示 loading 效果（按钮 loading、遮罩层、文字提示等），让用户知道"正在保存"。
2. **禁止重复操作**：保存期间所有可交互元素（按钮、输入框、勾选框等）必须 `disabled`，防止用户在请求未返回时继续操作。
3. **禁止关闭**：保存期间禁止关闭弹窗/抽屉/页面（遮罩点击不关闭、关闭按钮 disabled 或拦截）。
4. **视觉提示**：至少在以下一个层面提示用户正在保存：
   - 组件层面：按钮 `loading` 状态 + disabled
   - 页面层面：全屏遮罩 + "正在保存..." 文字
   - 抽屉/弹窗层面：底部操作栏 loading + 关闭按钮 disabled

### 5.4.3 数据刷新原则

- **保存成功后必须刷新**：`await` 保存请求成功后，重新加载数据（`await loadXxx()`），用数据源返回的最新数据覆盖本地状态。
- **不信任本地状态**：保存后不要假设本地状态就是数据源的最终状态，必须以刷新后的数据为准。
- **加载时也要 loading**：初始数据加载期间展示 loading（骨架屏/文字提示），加载完成前不展示可编辑内容。

### 5.4.4 错误处理

- **请求失败**：`catch` 捕获后给出用户可见的错误提示（toast 或页面内提示），本地状态不变，用户可重试。
- **业务失败**：服务端返回业务错误（如权限不足），给出用户可见的错误提示说明具体原因。
- **不静默吞错**：`catch` 块中必须有用户可见的错误提示，禁止 `catch {}` 空块。
