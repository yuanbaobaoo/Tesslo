// 根 ESLint（flat config）：产品层 + web 装配层 + 宿主 TS + 构建脚本 + 测试。
// 架构依据：docs/ide-architecture.md §4 依赖规则 / §17 决策记录；
// 代码规范：.agent/coding-rules.md §10 / §14.1。
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import boundaries from 'eslint-plugin-boundaries';
import pluginVue from 'eslint-plugin-vue';
import globals from 'globals';

// 边界元素定义（eslint-plugin-boundaries 按 glob 归类，不要求目录已存在）
const boundarySettings = {
    'boundaries/elements': [
        {type: 'formats', pattern: 'packages/formats/**'},
        {type: 'runtime', pattern: 'packages/runtime/**'},
        {type: 'codegen', pattern: 'packages/codegen/**'},
        {type: 'extensions', pattern: 'packages/extensions/**'},
        {type: 'adapter', pattern: 'packages/platform-adapter/**'},
        {type: 'web-ui', pattern: 'apps/ui/**'},
    ],
    'boundaries/include': [
        'packages/formats/**',
        'packages/runtime/**',
        'packages/codegen/**',
        'packages/extensions/**',
        'packages/platform-adapter/**',
        'apps/ui/**',
    ]
};

// 产品层禁止出现宿主回环细节（§10.2：adapter 是唯一出口）
const noLoopbackLiterals = {
    'no-restricted-syntax': ['error',
        {
            selector: 'Literal[value=/127\\.0\\.0\\.1/]',
            message: '产品层禁止直连回环地址：一律经 platform-adapter（§10.2）'
        },
        {
            selector: 'Literal[value=/localhost:20[0-9]{3}/]',
            message: '产品层禁止散写宿主端口：一律经 platform-adapter（§10.2）'
        }
    ]
};

export default tseslint.config(
    // 全局忽略：产物与三方目录；引擎常规 lint 走包内配置
    {
        ignores: [
            '**/node_modules/**',
            '**/dist/**',
            '**/build/**',
            '**/oh_modules/**',
            'packages/scratch-link/**',
            'apps/desktop/gen/**',
            '.pnpm-store/**',
            'docs/prototypes/**'
        ]
    },
    eslint.configs.recommended,
    ...tseslint.configs.recommended,
    ...pluginVue.configs['flat/recommended'],
    {
        files: ['apps/ui/**/*.vue'],
        languageOptions: {
            parserOptions: {parser: tseslint.parser},
            globals: globals.browser
        },
        rules: {
            'vue/multi-word-component-names': 'off',
            'vue/html-indent': ['warn', 4],
            'vue/script-indent': ['warn', 4, {baseIndent: 0}]
        }
    },

    // —— Node 侧：构建脚本 / 测试 / webpack 配置（CommonJS + Node globals）——
    {
        files: ['tests/**/*.js', 'tests/**/*.mjs', '**/*.config.{js,cjs}', 'scripts/**/*.{js,mjs,mts}',
            'apps/host/ohos/web/webpack.player.js'],
        languageOptions: {
            sourceType: 'commonjs',
            globals: globals.node
        },
        rules: {
            // CommonJS 配置文件合法使用 require
            '@typescript-eslint/no-require-imports': 'off',
            // 测试可显式遮蔽内置全局（如 import WebSocket from 'ws'）
            'no-redeclare': ['error', {builtinGlobals: false}]
        }
    },

    // —— web 装配层（apps/host/ohos/web/src）：浏览器环境；迁移期允许存量直连，
    //    P1 内由 platform-adapter 替换后收紧 ——
    {
        files: ['apps/host/ohos/web/src/**/*.{js,jsx,ts,tsx}'],
        languageOptions: {
            globals: {...globals.browser, __TESSLO_VERSION__: 'readonly'}
        }
    },

    // —— 产品层 + 装配层 + 宿主：TS strict 风格 + 边界（D8）——
    {
        files: [
            'packages/{formats,runtime,codegen,extensions,platform-adapter}/**/*.{ts,tsx}',
            'apps/ui/**/*.ts',
            'scripts/**/*.ts',
            'scripts/**/*.mts'
        ],
        plugins: {boundaries},
        settings: boundarySettings,
        rules: {
            'boundaries/element-types': ['error', {
                default: 'disallow',
                rules: [
                    // web 装配层：初始化 adapter → 挂 app（架构 §7）
                    // app → 各域包 + 引擎嵌入面（D8）
                    // state：EditorState 装配（guiReducers）+ 项目模型
                    // ui：纯 UI kit，不依赖引擎与其他域包
                    // formats：纯编解码，经引擎嵌入面取 sb3 语义
                    {from: 'formats', allow: []},
                    // runtime：引擎胶水（Blockly 桥 / wasm 装载），不依赖其它域包
                    {from: 'runtime', allow: []},
                    // codegen：积木 → TS 的纯函数，不依赖其它域包
                    {from: 'codegen', allow: []},
                    // extensions：Tesslo 扩展经引擎 extension API
                    {from: 'extensions', allow: []},
                    // adapter：零内部依赖（协议出口唯一化）
                    {from: 'adapter', allow: []},
                    // 宿主：不 import 任何 Web 侧包（桥协议解耦）
                    // 新前端：只经域包与适配器；不直连引擎/Tauri API
                    {from: 'web-ui', allow: ['formats', 'runtime', 'codegen', 'extensions', 'adapter']}
                ]
            }],
            '@typescript-eslint/consistent-type-imports': ['warn', {prefer: 'type-imports'}],
            '@typescript-eslint/no-unused-vars': ['error', {argsIgnorePattern: '^_'}]
        }
    },

    // —— 回环细节与深层引擎导入限制：仅产品包（web 装配层迁移期豁免，§10.2）——
    {
        files: ['packages/{app,state,ui,formats,runtime,extensions,platform-adapter}/**/*.{ts,tsx}'],
        rules: {
            ...noLoopbackLiterals
        }
    },

    // —— 产品包 TS：类型感知规则（各包有 tsconfig，projectService 定位最近工程）——
    {
        files: [
            'packages/{formats,runtime,codegen,extensions,platform-adapter}/**/*.{ts,tsx}',
            'apps/ui/**/*.ts',
            'scripts/**/*.ts',
            'scripts/**/*.mts'
        ],
        languageOptions: {
            parserOptions: {projectService: true}
        },
        rules: {
            '@typescript-eslint/no-floating-promises': 'error',
            '@typescript-eslint/no-misused-promises': 'error'
        }
    },

    // —— 测试文件：node:test 注册由框架管理，floating-promise 规则豁免 ——
    {
        files: ['packages/**/test/**/*.ts', 'tests/**/*.js'],
        rules: {
            '@typescript-eslint/no-floating-promises': 'off'
        }
    },

);
