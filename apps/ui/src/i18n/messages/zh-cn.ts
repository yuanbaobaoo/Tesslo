// 简体中文文案表（壳层基准文案）。嵌套结构即 MessageKey 的来源：
// 编辑器文案表（editor/**）由 L10N-EDITOR 任务在此扩展命名空间。

/**
 * 简体中文文案表（按命名空间分组的嵌套对象）。
 */
export const ZH_CN_MESSAGES = {
    common: {
        // 通用按钮与标签
        ok: '知道了',
        cancel: '取消',
        close: '关闭',
        create: '创建',
        creating: '创建中…',
        delete: '删除',
        deleting: '删除中…',
        rename: '重命名',
        duplicate: '复制',
        working: '处理中…',
        projectName: '作品名称'
    },
    app: {
        // 应用壳（App.vue）：加载、保存、导入与导出分流
        loadOpen: '载入作品',
        loadCreate: '新建作品',
        saveFailed: '作品未能保存。',
        demoName: '示例作品',
        untitled: '未命名作品',
        noHost: '当前环境没有宿主',
        exportTemplateUnavailable:
            '导出 HTML 需要构建版应用：当前页面没有内联的播放器模板，请使用打包后的版本导出。',
        readDemoFailed: '读取示例作品失败：{status}',
        readDemoAssetFailed: '读取示例素材失败：{status}',
        missingAsset: '导入包缺少素材：{name}',
        duplicateTitle: '这个作品已经存在',
        duplicateText: '作品「{name}」已经在作品库中，不能重复导入。'
    },
    library: {
        // 作品库页（LibraryView）
        title: '我的作品',
        ariaRefresh: '刷新我的作品',
        import: '导入',
        openFolder: '打开文件夹',
        openFolderBusy: '正在打开…',
        openFolderUnsupportedTitle: '暂不支持',
        openFolderUnsupportedMessage: '当前版本暂不支持打开已有目录。',
        dirPickerPrompt: '选择作品文件夹',
        alreadyOpen: '作品已在作品库中，已为你打开。',
        about: '关于',
        new: '＋新建',
        loading: '正在读取作品库…',
        emptyTitle: '还没有作品',
        emptyHint: '点右上角「新建」开始创作吧！',
        copySuffix: '{name} 副本',
        relinkUnsupportedTitle: '暂不支持',
        relinkUnsupportedMessage: '当前版本暂不支持重新关联目录。',
        card: {
            // 作品卡片（ProjectCard）：工具栏、菜单与 meta 行
            export: '导出',
            exportTitle: '导出为 .tess / .sb3 / .html',
            more: '更多',
            favorite: '收藏',
            unfavorite: '取消收藏',
            favorited: '已收藏',
            rename: '重命名',
            duplicate: '复制',
            remove: '删除',
            openHint: '打开作品',
            relinkHint: '重新关联',
            missingMeta: '目录缺失，点击重新关联',
            externalSuffix: ' · 自定义目录',
            ariaOpen: '打开作品 {name}',
            ariaRelink: '重新关联作品 {name}'
        }
    },
    dialog: {
        // 对话框群（新建 / 重命名与复制 / 删除 / 导出 / 关于 / 设备 / 播放器 / 崩溃兜底）
        newProject: {
            title: '新建作品',
            // 新建作品的默认名称：zh 沿用 master「我的作品」，en 对齐 Scratch 的 Untitled。
            defaultName: '我的作品',
            namePlaceholder: '给作品起个名字',
            storageLabel: '存储位置',
            defaultOption: '默认位置（Tesslo 作品库）',
            customOption: '自定义目录（空文件夹）',
            pickBusy: '正在打开选择器…',
            pickPrompt: '选择空文件夹…',
            pickAgain: '重新选择…',
            noFolder: '尚未选择文件夹',
            picked: '已选择：{dir}',
            customDirHint: '作品文件（.tess）会保存在这个文件夹里；文件夹必须为空。',
            pickerUnsupported: '当前版本暂不支持选择目录，作品将保存在默认位置。',
            dirRequiredTitle: '请选择文件夹',
            dirRequiredMessage: '自定义目录需要先选择一个空文件夹。'
        },
        name: {
            renameTitle: '重命名',
            duplicateTitle: '复制作品'
        },
        delete: {
            title: '删除作品',
            confirm: '确定删除「{name}」吗？',
            deleteFolder: '同时删除作品文件夹',
            clearFolder: '同时清空作品文件（文件夹保留）'
        },
        about: {
            title: '关于 Tesslo',
            lead: 'Tesslo 是一个兼容 Scratch 3 的积木编辑器。',
            version: '版本 {version}',
            githubLabel: 'GitHub：',
            licenseLabel: '开源协议：',
            host: '宿主：{name} · 壳协议 {protocol}',
            powered: 'Powered by Scratch。本应用与 Scratch 项目无隶属关系。',
            // 外链兜底（系统浏览器不可用时的手动复制弹层）
            openFailedTitle: '无法打开链接',
            openFailedText:
                '当前设备无法直接打开系统浏览器。请复制下面的链接，在浏览器中手动打开。',
            openFailedUrlLabel: '链接地址',
            copyLink: '复制链接',
            copyLinkDone: '已复制',
            copyLinkFailed: '复制失败，请手动选择链接文本'
        },
        device: {
            // 设备面板（设置菜单「设备…」入口打开的蓝牙外设面板）
            title: '设备',
            connect: '连接',
            connecting: '连接中…',
            connected: '已连接',
            rescan: '重新扫描',
            scanning: '正在扫描蓝牙设备…',
            found: '发现 {count} 个设备',
            empty: '没有发现设备',
            emptyHint:
                '请确认设备已开机并靠近电脑；若系统未授权蓝牙，请先在系统设置里允许，再点「重新扫描」。',
            denied: '没有蓝牙权限',
            deniedHint: '请在系统设置里允许 Tesslo 使用蓝牙，然后点「重新扫描」。',
            unsupported: '当前环境不支持蓝牙设备',
            unsupportedHint: '请在支持蓝牙的设备上使用本功能。',
            failed: '扫描失败',
            failedHint: '请稍后重试。',
            connectFailed: '连接失败，请重试。',
            connectedServices: '已连接 {count} 个服务'
        },
        player: {
            greenFlag: '绿旗',
            stop: '停止'
        },
        crash: {
            title: '呀，出错了。',
            message: '很抱歉，Tesslo 遇到了一点问题，请重新载入页面再试试。',
            reload: '重新载入'
        }
    },
    feedback: {
        // 告警条按钮（master en：gui.alerts.tryAgain / gui.connection.reconnect）
        retry: '重试',
        reconnect: '重新连接'
    },
    export: {
        // 导出对话框（ExportDialog + export-dialog-model）
        title: '导出「{name}」',
        busyPrepare: '正在准备导出…',
        busyPickLocation: '请在弹出的保存窗口中选择位置…',
        saveDialogPrompt: '选择导出文件的保存位置',
        success: '已导出「{name}」.{extension}',
        successPath: '已导出「{name}」到 {path}',
        // 系统保存框不可用（E_UNSUPPORTED）时回退到作品库导出目录的提示
        unsupportedFallback: '当前设备不支持选择保存位置，已导出到作品库导出目录：{path}',
        format: {
            tess: {
                label: '工程文件（.tess）',
                description: 'Tesslo 默认格式，完整数据'
            },
            sb3: {
                label: '互通文件（.sb3）',
                description: '可在官方 Scratch 打开'
            },
            html: {
                label: '执行文件（.html）',
                description: '双击即玩，无需安装'
            }
        }
    },
    error: {
        // 平台错误码文案表（library/error-text.ts）
        noAuth: {
            title: '没有访问权限',
            text: '没有访问该目录的权限，请重新授权。'
        },
        dirMissing: {
            title: '找不到作品目录',
            text: '找不到作品目录，可能被移动或删除了。'
        },
        dirNotEmpty: {
            title: '这个文件夹不能使用',
            text: '自定义目录必须是空目录，请重新选择一个空文件夹。'
        },
        dirInUse: {
            title: '这个文件夹已被使用',
            text: '这个文件夹已被作品「{name}」使用。请直接打开那个作品，或换一个文件夹。'
        },
        projectMismatch: {
            title: '文件夹属于另一个作品',
            text: '所选文件夹里的作品与这条记录不一致，请改用「打开文件夹」把它加入作品库。'
        },
        pickerFailed: {
            title: '对话框打开失败',
            text: '系统选择窗口未能打开，请再试一次。'
        },
        busy: {
            title: '已有一个选择窗口',
            text: '已有一个系统窗口在等待，请先完成或取消它再试。'
        },
        legacyTess: {
            title: '旧版作品',
            text: '这个文件夹里只有旧版 .tess 单文件作品。请在作品库选中这条作品记录，用「重新关联」把内容解包到该文件夹。'
        },
        io: {
            title: '操作失败',
            text: '读写出了问题，请再试一次。'
        },
        invalid: {
            title: '操作无法完成',
            text: '作品信息不完整或名称不合法，请检查后重试。'
        },
        unsupported: {
            title: '暂不支持',
            text: '当前环境不支持这个操作。'
        },
        // 设备没有系统文件夹选择器（鸿蒙壳的 pick_dir 返回 E_UNSUPPORTED）
        pickerUnsupported: {
            title: '暂不支持选择文件夹',
            text: '当前设备暂不支持选择文件夹。可改用默认位置，或升级宿主后再试。'
        },
        fallback: {
            title: '出了点问题',
            text: '请再试一次。'
        }
    },
    git: {
        // Git 识别与外部改动（N1 第一层：只识别与保护，不执行 git 命令）
        badge: 'Git',
        branch: '分支 {branch}',
        externalChanged: {
            title: '磁盘上的作品已被外部修改',
            text: '作品文件在磁盘上发生了变化（可能来自 Git 操作或其它程序）。重新加载会丢弃当前未保存的编辑；保留当前编辑会在下次保存时覆盖磁盘内容。'
        },
        reload: '重新加载',
        keepMine: '保留当前编辑',
        conflict: {
            title: '文件含 Git 冲突标记',
            text: 'project.json 含有未解决的 Git 冲突标记。请在版本面板里合并远端改动并按积木裁决，或放弃合并。'
        },
        merge: {
            // 积木级合并（N1 第三层：三选一裁决）
            title: '合并版本',
            diverged: '两边都有新提交（本地 {ahead} 个待推送 · 远端 {behind} 个待拉取）',
            startMerge: '合并远端改动',
            pullFailedHint: '拉取无法快进：两边都有新提交，点「合并远端改动」处理。',
            mergingBanner: '上一次合并还没完成',
            notMerging: '当前没有进行中的合并。',
            resolve: '进入裁决',
            abort: '放弃合并',
            summaryTitle: '已自动合并：',
            summaryMerged: '角色 {roles} · 积木 {blocks}',
            summaryConflicts: '需要决定：{n} 个角色',
            cardMine: '我的',
            cardTheirs: '对方的',
            cardBase: '原来',
            keepOurs: '保留我的',
            keepTheirs: '用对方',
            keepBoth: '两份都留',
            stageNoBoth: '舞台不能两份都留',
            shapeRoles: '角色',
            shapeBlocks: '积木',
            shapeCostumes: '造型',
            shapeSounds: '声音',
            shapeUnchanged: '没有变化',
            shapeDelta: '{sign}{n}',
            complete: '完成合并',
            messageLabel: '合并说明',
            messagePlaceholder: '合并远端改动',
            decideAllFirst: '每个冲突角色都要先选一项',
            mergedDone: '合并完成',
            abortedDone: '已放弃合并',
            manualTitle: '还有文件需要手工解决',
            manualText:
                '这些文件有冲突，Tesslo 不动它们；请在电脑上的 Git 工具里解决后再提交：{paths}',
            dirtyTitle: '先处理未提交的更改',
            dirty: '工作区有未提交的更改，请先提交，再合并远端改动。',
            stateTitle: '合并状态不对',
            state: '{reason}',
            invalidTitle: '合并结果有问题',
            invalid: '合并后的作品没有通过检查：{errors}',
            noUpstreamTitle: '没有可合并的远端',
            noUpstream: '当前分支没有设置上游分支，请先推送一次，或在外部 Git 里设置。',
            conflict: '合并留下 {n} 个冲突角色，需要你来决定。',
            saveFirstFailed: '保存未完成，操作已取消；请先解决保存问题再试。',
            noteBlocks: '积木：我新增 {mine} 块，对方新增 {theirs} 块，双方同删 {removed} 块',
            noteAssets: '素材：对方新增 {n} 个',
            noteData: '数据：对方新增 {n} 个',
            noteProps: '两边都改、保留我的：{fields}'
        },
        panel: {
            // 版本面板（N1 第二层：调用用户环境里的 Git）
            button: '版本',
            title: '版本管理',
            unavailableTitle: 'Git 不可用',
            unavailable: '未检测到 Git 或执行环境不可用',
            timeoutTitle: 'Git 操作超时',
            timeout: 'Git 命令超过 12 秒未完成，已被终止。请检查网络或仓库状态后重试。',
            notRepoTitle: '不是 Git 仓库',
            notRepo: '这个作品目录不是 Git 仓库，无法执行版本操作。',
            badBranchTitle: '分支名不合法',
            badBranch: '分支名不能包含空白、控制字符或 ~ ^ : ? * [ \\ 等字符。',
            loading: '正在读取 Git 状态…',
            statusTitle: '分支与状态',
            branch: '当前分支',
            detached: '分离头指针',
            ahead: '{n} 个提交待推送',
            behind: '{n} 个提交待拉取',
            clean: '工作区干净，没有未提交的更改',
            changes: '变更文件（{n}）',
            switchBranch: '切换分支',
            switch: '切换',
            historyTitle: '历史（最近 {n} 条）',
            historyEmpty: '还没有提交记录',
            commitTitle: '提交',
            commitPlaceholder: '提交说明',
            commitAll: '提交全部更改',
            commitEmpty: '提交说明不能为空',
            remoteTitle: '远端',
            pull: '拉取',
            push: '推送',
            busy: '正在执行 Git 操作…',
            resultOk: '成功',
            resultFailed: '失败（退出码 {code}）',
            stdout: '标准输出',
            stderr: '错误输出',
            raw: '原始输出',
            summaryTitle: '孩子可读摘要',
            summaryUnavailable: '无法解析 project.json，仅显示文件级差异',
            summaryNoVersion: '还没有可比较的版本',
            summaryNoChange: '工程内容没有变化',
            summaryRoles: '角色',
            summaryBlocks: '积木',
            summaryCostumes: '造型',
            summarySounds: '声音',
            summaryMetric: '{label}：{value}',
            summaryDelta: '（{sign}{n}）',
            diffTitle: 'project.json 差异',
            noHead: '还没有任何提交，提交后会出现在这里',
            folderLabel: '作品文件夹',
            copyPath: '复制路径',
            copied: '已复制',
            copyFailed: '复制失败，请手动选择路径',
            retry: '重试',
            technicalDetails: '技术详情',
            commitDone: '已提交全部更改',
            pullDone: '拉取完成',
            pushDone: '推送完成',
            switchDone: '已切换分支'
        },
        folder: {
            // 设置菜单里的「作品文件夹…」弹窗（非仓库也可用）
            menu: '作品文件夹…',
            title: '作品文件夹',
            pathLabel: '路径',
            copy: '复制路径',
            copied: '已复制',
            copyFailed: '复制失败，请手动选择路径',
            hint: '在电脑上把这个文件夹变成 Git 仓库（git init）后，编辑器里会出现「版本」按钮。'
        },
        mark: {
            // 作品文件夹弹窗的「由 Git 管理」手动标记（仓库在上级目录）
            title: '版本控制',
            description:
                '如果这个文件夹位于某个 Git 仓库中（例如上级目录有 .git），可以标记为由 Git 管理。标记只改作品库记录，不会改动文件夹。',
            enable: '由 Git 管理',
            disable: '取消标记',
            enabled: '已标记为 Git 管理',
            repoRoot: '仓库根',
            notFound: '没有在上级目录找到 .git。请确认文件夹在 Git 仓库里，或取消标记。'
        }
    },
    projectName: {
        // 作品名称校验（library/project-name.ts）
        empty: '作品名称不能为空',
        specialOnly: '请输入一个作品名称（不能只包含特殊字符）。'
    },
    friendlyTime: {
        // 作品卡片的相对时间（library/friendly-time.ts）；中文单复数同形
        justNow: '刚刚',
        minuteAgo: '{n} 分钟前',
        minutesAgo: '{n} 分钟前',
        hourAgo: '{n} 小时前',
        hoursAgo: '{n} 小时前',
        yesterday: '昨天',
        dayAgo: '{n} 天前',
        daysAgo: '{n} 天前'
    },
    editor: {
        // 编辑器壳（EditorView）与工作区 chrome
        nav: {
            back: '保存并回到我的作品',
            settings: '设置',
            saveProject: '保存项目',
            saving: '保存中…',
            saved: '已保存',
            saveFailed: '保存失败',
            exportProject: '导出项目',
            about: '关于'
        },
        settings: {
            colorMode: '颜色模式',
            defaultMode: '默认',
            highContrast: '高对比',
            language: '语言',
            touchMode: '触屏模式',
            touchAuto: '自动（跟随设备）',
            touchOn: '开',
            touchOff: '关',
            devices: '设备…',
            partialHint: '部分界面暂为中文'
        },
        tabs: {
            code: '代码',
            costumes: '造型',
            backdrops: '背景',
            sounds: '声音'
        },
        spriteInfo: {
            sprite: '角色',
            stage: '舞台',
            name: '名称',
            namePlaceholder: '名字',
            show: '显示',
            hide: '隐藏',
            size: '大小',
            sizePlaceholder: '大小',
            direction: '方向'
        },
        spriteList: {
            deleteSprite: '删除角色',
            uploadSprite: '上传角色',
            surprise: '随机',
            paint: '绘制',
            chooseSprite: '选择一个角色'
        },
        stageSelector: {
            stage: '舞台',
            backdrops: '背景',
            uploadBackdrop: '上传背景',
            chooseBackdrop: '选择一个背景'
        },
        // 分类名的 i18n 回退（wasm 会话就绪前使用；就绪后以 session.categories 为准）
        category: {
            motion: '运动',
            looks: '外观',
            sound: '声音',
            events: '事件',
            control: '控制',
            sensing: '侦测',
            operators: '运算',
            variables: '变量',
            lists: '列表',
            'my-blocks': '自制积木',
            pen: '画笔',
            music: '音乐'
        },
        palette: {
            categoriesAria: '积木分类',
            addExtension: '添加扩展',
            createVariable: '建立一个变量',
            createList: '建立一个列表',
            createBlock: '制作新的积木',
            noSounds: '该角色没有声音',
            noData: '还没有变量或列表',
            noBlocks: '还没有自制积木',
            showMonitor: '显示 {label} 监视器',
            dataManagement: '数据管理',
            item: '东西',
            nextBackdrop: '下一个背景',
            randomBackdrop: '随机背景'
        },
        // 调色板条目的回退文案（正常渲染走 wasm 布局，回退时才显示）
        block: {
            motion_movesteps: '移动 10 步',
            motion_turnright: '右转 ↻ 15 度',
            motion_turnleft: '左转 ↺ 15 度',
            motion_goto: '移到 随机位置',
            motion_gotoxy: '移到 x: 0 y: 0',
            motion_glideto: '在 1 秒内滑行到 随机位置',
            motion_glidesecstoxy: '在 1 秒内滑行到 x: 0 y: 0',
            motion_pointindirection: '面向 90 方向',
            motion_pointtowards: '面向 鼠标指针',
            motion_changexby: '将x坐标增加 10',
            motion_setx: '将x坐标设为 0',
            motion_changeyby: '将y坐标增加 10',
            motion_sety: '将y坐标设为 0',
            motion_ifonedgebounce: '碰到边缘就反弹',
            motion_setrotationstyle: '将旋转方式设为 左右翻转',
            motion_xposition: 'x 坐标',
            motion_yposition: 'y 坐标',
            event_whenflagclicked: '当 🏳 被点击',
            event_whenkeypressed: '当按下 空格 键',
            event_whenthisspriteclicked: '当角色被点击',
            event_whenbackdropswitchesto: '当背景换成 {backdrop}',
            event_whengreaterthan: '当 响度 > 10',
            event_whenbroadcastreceived: '当接收到 {message}',
            control_wait: '等待 1 秒',
            control_repeat: '重复执行 10 次',
            control_forever: '重复执行',
            control_if: '如果 那么',
            control_if_else: '如果 那么 否则',
            control_wait_until: '等待 条件',
            control_repeat_until: '重复执行直到 条件',
            control_stop: '停止 全部脚本',
            control_start_as_clone: '当作为克隆体启动时',
            control_create_clone_of: '克隆 自己',
            control_delete_this_clone: '删除此克隆体',
            sensing_touchingobject: '碰到 鼠标指针 ?',
            sensing_touchingcolor: '碰到颜色 色块 ?',
            sensing_coloristouchingcolor: '颜色 色块 碰到 色块 ?',
            sensing_distanceto: '到 鼠标指针 的距离',
            sensing_askandwait: '询问 你叫什么名字？ 并等待',
            sensing_answer: '回答',
            sensing_keypressed: '按下 空格 键?',
            sensing_mousedown: '按下鼠标?',
            sensing_mousex: '鼠标的x坐标',
            sensing_mousey: '鼠标的y坐标',
            sensing_setdragmode: '将拖动模式设为 可拖动',
            sensing_loudness: '响度',
            sensing_timer: '计时器',
            sensing_resettimer: '计时器归零',
            sensing_of: '舞台 的 背景编号',
            sensing_current: '当前时间的 年',
            sensing_dayssince2000: '2000年至今的天数',
            sensing_online: 'online?',
            sensing_username: '用户名',
            operator_add: '加法',
            operator_subtract: '减法',
            operator_multiply: '乘法',
            operator_divide: '除法',
            operator_random: '在 1 和 10 之间取随机数',
            operator_gt: '大于',
            operator_lt: '小于',
            operator_equals: '等于',
            operator_and: '与',
            operator_or: '或',
            operator_not: '不成立',
            operator_join: '连接 苹果 和 香蕉',
            operator_letter_of: '苹果 的第 1 个字符',
            operator_length: '苹果 的字符数',
            operator_contains: '苹果 包含 果 ?',
            operator_mod: '余数',
            operator_round: '四舍五入',
            operator_mathop: '数学函数',
            pen_clear: '全部擦除',
            pen_stamp: '图章',
            pen_penDown: '落笔',
            pen_penUp: '抬笔',
            pen_setPenColorToColor: '将笔的颜色设为 红色',
            pen_changePenColorParamBy: '将笔的颜色增加 10',
            pen_setPenColorParamTo: '将笔的颜色设为 50',
            pen_changePenSizeBy: '将笔的粗细增加 1',
            pen_setPenSizeTo: '将笔的粗细设为 4',
            pen_changePenShadeBy: '将笔的亮度增加 1',
            pen_setPenShadeToNumber: '将笔的亮度设为 1',
            pen_changePenHueBy: '将笔的颜色增加 1',
            pen_setPenHueToNumber: '将笔的颜色设为 1',
            music_playDrumForBeats: '击打 (1) 小军鼓 (0.25) 拍',
            music_restForBeats: '休止 (0.25) 拍',
            music_playNoteForBeats: '演奏音符 (60) (0.25) 拍',
            music_setInstrument: '将乐器设为 (1) 钢琴',
            music_setTempo: '将演奏速度设定为 (60)',
            music_changeTempo: '将演奏速度增加 (20)',
            music_getTempo: '演奏速度',
            looks_sayforsecs: '说 你好！ 2 秒',
            looks_say: '说 你好！',
            looks_thinkforsecs: '思考 嗯…… 2 秒',
            looks_think: '思考 嗯……',
            looks_switchcostumeto: '换成 {costume} 造型',
            looks_nextcostume: '下一个造型',
            looks_switchbackdropto: '换成 {backdrop} 背景',
            looks_nextbackdrop: '下一个背景',
            looks_changesizeby: '将大小增加 10',
            looks_setsizeto: '将大小设为 100',
            looks_changeeffectby: '将 颜色 特效增加 25',
            looks_seteffectto: '将 颜色 特效设定为 0',
            looks_cleargraphiceffects: '清除图形特效',
            looks_show: '显示',
            looks_hide: '隐藏',
            looks_gotofrontback: '移到最 前面',
            looks_goforwardbackward: '前移 1 层',
            looks_costumenumbername: '造型 编号',
            looks_backdropnumbername: '背景 编号',
            looks_size: '大小',
            sound_playuntildone: '播放声音 {name} 等待播完',
            sound_play: '播放声音 {name}',
            sound_stopallsounds: '停止所有声音',
            sound_changeeffectby: '将 音调 音效增加 10',
            sound_seteffectto: '将 音调 音效设为 100',
            sound_cleareffects: '清除音效',
            sound_changevolumeby: '将音量增加 -10',
            sound_setvolumeto: '将音量设为 100%',
            sound_volume: '音量',
            data_setvariableto: '将 {name} 设为 0',
            data_changevariableby: '将 {name} 增加 1',
            data_showvariable: '显示变量 {name}',
            data_hidevariable: '隐藏变量 {name}',
            data_addtolist: '将 东西 加入 {name}',
            data_deleteoflist: '删除 {name} 的第 1 项',
            data_deletealloflist: '删除 {name} 的全部项目',
            data_insertatlist: '在 {name} 的第 1 项前插入 东西',
            data_replaceitemoflist: '将 {name} 的第 1 项替换为 东西',
            data_itemoflist: '{name} 的第 1 项',
            data_itemnumoflist: '{name} 中第一个 东西 的编号',
            data_lengthoflist: '{name} 的项目数',
            data_listcontainsitem: '{name} 包含 东西 ?',
            procedures_definition: '定义 {name}',
            procedures_argument: '参数 {index}'
        },
        samples: {
            hello: '你好！',
            hmm: '嗯……',
            nameQuestion: '你叫什么名字？',
            apple: '苹果',
            banana: '香蕉',
            containsLetter: '果'
        },
        stageControls: {
            greenFlag: '绿旗',
            stop: '停止',
            turbo: '加速',
            smallStage: '切换到小舞台',
            largeStage: '切换到大舞台',
            fullscreen: '全屏舞台',
            exitFullscreen: '退出全屏'
        },
        piano: {
            octaveDown: '低一个八度',
            octaveUp: '高一个八度',
            key: '音 {name}'
        },
        monitorMenu: {
            normal: '正常显示',
            large: '大字显示',
            slider: '滑杆',
            changeRange: '改变滑块范围',
            hide: '隐藏'
        },
        listMonitor: {
            expand: '展开列表',
            collapse: '折叠列表',
            empty: '（空）',
            deleteItem: '删除该条目',
            truncated: '内容过多，仅显示前 {count} 项',
            addItem: '添加条目',
            length: '长度 {count}',
            resize: '调整大小'
        },
        contextMenu: {
            duplicate: '复制',
            export: '导出',
            delete: '删除',
            undo: '撤销',
            redo: '重做',
            cleanup: '整理积木',
            deleteBlocks: '删除 {count} 积木',
            addComment: '添加注释',
            deleteComment: '删除注释'
        },
        deletePrompt: {
            spriteTitle: '确认删除',
            costumeTitle: '确认删除',
            backdropTitle: '确认删除',
            sprite: '确定要删除这个角色吗？',
            costume: '确定要删除这个造型吗？',
            backdrop: '确定要删除这个背景吗？',
            sound: '确定要删除这个声音吗？',
            confirm: '确认删除',
            cancel: '取消删除'
        },
        dataMenu: {
            variable: '变量',
            list: '列表',
            currentOnly: '（仅当前角色）',
            renameVariable: '修改变量名…',
            renameList: '修改列表名…',
            deleteVariable: '删除变量…',
            deleteList: '删除列表…'
        },
        dialogs: {
            deleteDataTitle: '删除数据',
            deleteProcedureTitle: '删除自制积木',
            deleteBlocksTitle: '删除积木',
            deleteBlocksMessage: '要删除这 {count} 个积木吗？',
            deleteDataMessage: '删除 {usages} 处「{name}」{noun}吗？',
            deleteProcedureMessage: '删除「{name}」及其全部调用吗？'
        },
        variablePrompt: {
            variable: '变量',
            list: '列表',
            renameVariableTitle: '修改变量名',
            renameListTitle: '修改列表名',
            createVariableTitle: '新建变量',
            createListTitle: '新建列表',
            renameAllVariable: '将所有的「{name}」变量名改为：',
            renameAllList: '将所有的「{name}」列表改名为：',
            newVariableName: '新变量名：',
            newListName: '新的列表名：',
            duplicateVariable: '已经存在名为「{name}」的变量。',
            duplicateList: '名为 「{name}」 的列表已存在。',
            emptyVariable: '请输入变量名。',
            emptyList: '请输入列表名。',
            allSprites: '适用于所有角色',
            thisSpriteOnly: '仅适用于当前角色',
            stageOnlyGlobal: '舞台只能创建全局{kind}。',
            cancel: '取消',
            confirm: '确定'
        },
        procedureDialog: {
            createTitle: '制作新的积木',
            editTitle: '编辑积木',
            labelText: '标签文字',
            emptyName: '请输入积木名称。',
            duplicateName: '已经存在名为「{name}」的程序。',
            close: '关闭',
            clear: '清空输入项与标签',
            blockName: '积木名称',
            argumentName: '参数 {index} 名称',
            labelTextAria: '标签 {index} 文字',
            removeItem: '删除第 {index} 项',
            addTextInput: '添加输入项',
            addNumberOrText: '数字或文本',
            addBooleanInput: '添加输入项',
            addBoolean: '布尔值',
            addLabel: '添加文本标签',
            addLabelHint: '显示固定文字',
            warp: '运行时不刷新屏幕',
            deleteBlock: '删除此积木',
            cancel: '取消',
            done: '完成'
        },
        sliderRange: {
            title: '改变滑块范围',
            close: '关闭',
            min: '最小值',
            max: '最大值',
            cancel: '取消',
            confirm: '确定'
        },
        question: {
            answer: '回答',
            submit: '提交回答'
        },
        direction: {
            label: '方向',
            allAround: '任意旋转',
            leftRight: '左右翻转',
            dontRotate: '不旋转'
        },
        field: {
            dragToAdjust: '上下拖动调整数值',
            increment: '加 1',
            decrement: '减 1',
            pickColour: '屏幕取色',
            hue: '颜色',
            saturation: '饱和度',
            brightness: '亮度'
        },
        comment: {
            expand: '展开注释',
            collapse: '折叠注释',
            delete: '删除注释',
            placeholder: '说点什么……',
            zoomIn: '放大',
            zoomOut: '缩小',
            resetZoom: '重置缩放'
        },
        library: {
            back: '返回',
            search: '搜索',
            clear: '清除',
            loading: '正在加载素材库…',
            titleSprite: '选择一个角色',
            titleCostume: '选择一个造型',
            titleBackdrop: '选择一个背景',
            titleSound: '选择一个声音',
            chooseExtension: '选择一个扩展',
            tag: {
                all: '所有',
                animals: '动物',
                people: '人物',
                fantasy: '奇幻',
                dance: '舞蹈',
                music: '音乐',
                sports: '运动',
                food: '食物',
                fashion: '时尚',
                letters: '字母',
                outdoors: '户外',
                indoors: '室内',
                space: '太空',
                underwater: '水下',
                patterns: '图案',
                effects: '效果',
                loops: '可循环',
                notes: '音符',
                percussion: '打击乐器',
                voice: '人声',
                wacky: '古怪'
            }
        },
        tutorials: {
            title: '教程',
            close: '关闭',
            expand: '展开',
            shrink: '收起',
            moreThingsToTry: '再试试这些！',
            seeMore: '更多技巧'
        },
        tutorialDeck: {
            addSprite: {name: '添加一个角色', step: '添加一个角色'},
            addBackdrop: {name: '添加一个背景', step: '添加一个背景'},
            arrowKeys: {
                name: '使用方向键',
                leftRight: '左右移动',
                upDown: '上下移动'
            },
            changeSize: {name: '变大变小', step: '变大变小'},
            glideAround: {
                name: '滑来滑去',
                backAndForth: '滑来滑去',
                toPoint: '滑动到某处'
            },
            spin: {name: '让字母旋转', turn: '转动', direction: '设置方向'},
            hideShow: {name: '隐藏和出现', step: '隐藏和出现'},
            switchCostume: {name: '角色动画', step: '角色动画'}
        },
        saveGate: {
            loadingTitle: '作品还没加载好',
            loadingMessage: '作品还在加载，请稍后再试。',
            loadFailedTitle: '这次没有保存',
            loadFailedMessage: '这个作品没有成功加载，为避免把原作品覆盖成空的，这次没有保存。',
            notReadyTitle: '保存失败',
            notReadyMessage: '编辑器还没准备好，请稍后再试。'
        },
        errors: {
            hostNoAssetWrite: '当前宿主不支持写入素材',
            projectLoadFailed: '作品工程读取失败',
            canvasNotReady: '舞台画布未就绪',
            imageReadFailed: '图片读取失败'
        },
        defaults: {
            target: '目标 {index}',
            sprite: '角色',
            costume: '造型 {index}',
            backdrop: '背景 {index}',
            sound: '声音 {index}',
            message: '消息1',
            costume1: '造型1',
            backdrop1: '背景1',
            item: '东西',
            variableFallback: '变量'
        },
        extension: {
            music: '音乐',
            musicDescription: '演奏乐器，敲锣打鼓。',
            pen: '画笔',
            penDescription: '绘制角色。'
        },
        music: {
            tempo: '演奏速度'
        }
    },
    loader: {
        // 加载画面（components/LoadingScreen.vue；master zh-cn gui.loader.*）
        headline: '载入作品',
        message1: '正在创建积木……',
        message2: '载入角色……',
        message3: '载入声音……',
        message4: '加载扩展……',
        message5: '呼唤小猫……',
        message6: '传送Nano……',
        message7: '给Gobo充气 …',
        message8: '准备表情……'
    },
    assetPanel: {
        // 素材卡列（asset-panel/AssetSelector.vue）
        kind: {
            costume: '造型',
            backdrop: '背景',
            sound: '声音'
        },
        ariaList: '{kind}列表',
        deleteAria: '删除{kind}',
        empty: {
            costume: '还没有造型',
            backdrop: '还没有背景',
            sound: '还没有声音'
        },
        add: {
            costume: '添加造型',
            backdrop: '添加背景',
            sound: '添加声音'
        }
    },
    paint: {
        // 造型编辑器（editor/paint/**）；master 英文源见 scratch-l10n editor/paint-editor/en.json
        asset: {
            costume: '造型',
            backdrop: '背景'
        },
        nameAria: '{label}名称',
        textInputAria: '文本内容',
        tools: {
            select: '选择',
            reshape: '变形',
            brush: '画笔',
            eraser: '橡皮擦',
            fill: '填充',
            text: '文本',
            line: '线段',
            oval: '圆',
            rect: '矩形'
        },
        actions: {
            undo: '撤销',
            redo: '重做',
            group: '组合',
            ungroup: '拆散',
            forward: '往前放',
            backward: '往后放',
            front: '放最前面',
            back: '放最后面',
            copy: '复制',
            paste: '粘贴',
            delete: '删除',
            flipHorizontal: '水平翻转',
            flipVertical: '垂直翻转',
            more: '更多'
        },
        aria: {
            undoRedo: '撤销重做',
            zoom: '画布缩放'
        },
        header: {
            fill: '填充',
            outline: '轮廓',
            fillColor: '填充颜色',
            outlineColor: '轮廓颜色',
            size: '粗细',
            thickness: '粗细',
            strokeWidth: '描边宽度',
            eraserSize: '橡皮擦大小'
        },
        color: {
            hue: '颜色',
            saturation: '饱和度',
            brightness: '亮度',
            hueValue: '颜色数值',
            saturationValue: '饱和度数值',
            brightnessValue: '亮度数值',
            transparent: '透明',
            eyedropper: '吸管',
            eyedropperPick: '吸管取色'
        },
        colorPicker: {
            gradientSolid: '纯色',
            gradientHorizontal: '水平渐变',
            gradientVertical: '垂直渐变',
            gradientRadial: '径向渐变',
            swap: '交换两色',
            mixed: '多色',
            primary: '主色',
            secondary: '次色'
        },
        center: {
            title: '造型中心（拖动设定旋转中心）',
            aria: '造型中心'
        },
        convert: {
            toBitmap: '转换为位图',
            toVector: '转换为矢量图',
            bitmapMessage:
                '转换为位图后，矢量图元将被栅格化为 PNG，无法再按矢量编辑。确定要转换吗？',
            vectorMessage:
                '转换为矢量图后，位图将被整体嵌入为一张图片，无法按位图编辑。确定要转换吗？',
            confirm: '转换'
        },
        zoom: {
            out: '缩小',
            reset: '重置',
            resetAria: '重置缩放',
            in: '放大'
        },
        shapes: {
            filled: '实心',
            outlined: '轮廓'
        },
        reshape: {
            point: '点',
            handle: '柄',
            box: '框选'
        },
        addMenu: {
            uploadCostume: '上传造型',
            uploadBackdrop: '上传背景',
            random: '随机',
            paint: '绘制',
            chooseCostume: '选择一个造型',
            chooseBackdrop: '选择一个背景'
        },
        status: {
            exportPngFailed: '导出 PNG 失败',
            convertFailed: '转换失败：{message}',
            rasterizeFailed: '矢量栅格化失败',
            runtimeNotReady: '运行时未就绪',
            restoreCostumeFailed: '回填造型失败：{message}',
            loadVectorFailed: '矢量造型加载失败：{message}',
            costumeImageLoadFailed: '造型图片加载失败',
            exportFailed: '导出失败：{message}',
            unsupportedFile: '仅支持 PNG / SVG 造型文件',
            uploadFailed: '上传失败：{message}',
            libraryEmpty: '素材库为空',
            randomRasterizeFailed: '随机造型栅格化失败',
            randomLoadFailed: '随机造型加载失败：{message}',
            createBlankFailed: '创建空白造型失败',
            imageParseFailed: '图片解析失败',
            snapshotCorrupt: '内容快照损坏，无法恢复',
            svgSanitizeFailed: 'SVG 清洗失败：文本无法按 XML 解析',
            svgImportFailed: 'SVG 导入失败：清洗后的文本无法解析',
            svgRootFailed: 'SVG 导入失败：根元素不是 <svg>',
            svgDecodeFailed: 'SVG 栅格化解码失败'
        }
    },
    sound: {
        // 声音编辑器（editor/sound/**）；master 英文源见 scratch-l10n editor/interface/en.json
        name: {
            label: '声音',
            placeholder: '声音名'
        },
        waveform: '声音波形',
        deleteTitle: '确认删除',
        actions: {
            play: '播放',
            stop: '停止',
            copy: '复制',
            paste: '粘贴',
            copyToNew: '新拷贝',
            delete: '删除',
            undo: '撤销',
            redo: '重做'
        },
        effects: {
            faster: '快一点',
            slower: '慢一点',
            louder: '响一点',
            softer: '轻一点',
            mute: '静音',
            fadeIn: '渐强',
            fadeOut: '渐弱',
            reverse: '反转',
            robot: '机械化'
        },
        addMenu: {
            upload: '上传声音',
            random: '随机',
            record: '录制',
            library: '选择一个声音'
        },
        record: {
            title: '录制声音',
            begin: '点击下方的按钮开始录制',
            permission: '{arrow}我们需要你的许可才能使用麦克风。',
            permissionDenied: '未获得麦克风权限。请在系统设置里开启麦克风权限，再点「重试」。',
            unsupported: '当前环境不支持麦克风录音。',
            noDevice: '没有检测到可用的麦克风。请插入麦克风后点「重试」。',
            occupied: '麦克风被其它应用占用或暂时不可用。请关闭占用后点「重试」。',
            insecure: '当前页面不是安全上下文，无法使用麦克风。',
            hostError: '与系统权限服务通信失败。请稍后点「重试」。',
            audioSuspended:
                '音频上下文未运行，电平读数可能不准（波形不动）。请点「重试音频」恢复。',
            audioClosed: '音频上下文已关闭，电平读数无法恢复。请点「重试音频」重建。',
            retryAudio: '重试音频',
            retry: '重试',
            record: '录制',
            stop: '停止录制',
            reRecord: '重新录制',
            save: '保存',
            unavailable: '无法启动录音',
            namePrefix: '录制'
        },
        trim: {
            startHandle: '选区起点',
            endHandle: '选区终点',
            time: '{value}s',
            playSelection: '播放选段'
        },
        status: {
            audioUnavailable: '音频组件不可用',
            encodeFailed: '编码 WAV 失败',
            addSoundFirst: '请先从声音库添加一个声音',
            decodeFailed: '声音解码失败',
            libraryEmpty: '素材库还没有声音',
            readLibraryFailed: '读取素材库失败',
            exportFailed: '导出声音失败',
            uploadBusy: '上一个声音还在加入中，已停止处理剩余文件',
            recordUnavailable: '当前环境无法录音（需要麦克风权限）',
            recordPermissionDenied: '上次麦克风权限被拒绝：请先在系统设置里开启麦克风权限。',
            loadFailed: '声音加载失败'
        }
    },
    touch: {
        // 触屏交互（N2-A）：悬浮按钮与删除区
        undo: '撤销',
        redo: '重做',
        deleteZone: '拖到这里删除积木',
        // 触屏参数软键盘（N2-B）：数字 / 角度 / 颜色
        keypad: {
            title: '参数键盘',
            display: '正在输入',
            close: '关闭键盘',
            backspace: '退格',
            clear: '清空',
            confirm: '确认',
            minus: '负号',
            decimal: '小数点',
            angleKeyboard: '改用数字键盘'
        },
        colour: {
            swatches: '常用颜色'
        }
    },
    codeView: {
        // 只读代码侧栏（N3-C2）
        button: '代码',
        panelAria: '代码视图',
        stageName: '舞台',
        toggleHints: '行内提示',
        toggleBlockIds: '块 ID',
        copy: '复制全部',
        copied: '已复制',
        collapse: '收起',
        empty: '这个角色还没有积木脚本'
    },
    workspaceLayout: {
        // 工作区布局（列宽拖拽 + 列折叠）
        menu: '布局',
        palette: '调色板',
        code: '代码面板',
        stage: '舞台',
        paletteSeparator: '调整调色板宽度',
        codeSeparator: '调整代码面板宽度'
    }
} as const;
