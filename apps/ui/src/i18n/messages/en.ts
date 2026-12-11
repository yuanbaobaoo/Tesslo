// English 消息表（壳层英文）。master 壳层无英文源（硬编码中文），本表为忠实自译：
// 风格对齐 Scratch 官方英文（句首大写、按钮用动词短语）；与 scratch-gui 同源的
// 文案（loader、crash、alert、reconnect 等）以 master en.json / EN_OVERRIDES 为准。
// satisfies 深度结构检查保证与 zh-cn 键位完全对齐（缺键/多键/错位均编译报错）。

import type {MessageTree} from '../tree.ts';

/**
 * 英文文案表（与 zh-cn 同构；占位符集合由单元测试守卫）。
 */
export const EN_MESSAGES = {
    common: {
        ok: 'Got it',
        cancel: 'Cancel',
        close: 'Close',
        create: 'Create',
        creating: 'Creating…',
        delete: 'Delete',
        deleting: 'Deleting…',
        rename: 'Rename',
        duplicate: 'Duplicate',
        working: 'Working…',
        projectName: 'Project name'
    },
    app: {
        loadOpen: 'Loading Project',
        loadCreate: 'Creating Project',
        saveFailed: 'Project could not save.',
        demoName: 'Sample Project',
        untitled: 'Untitled Project',
        noHost: 'No host environment is available',
        exportTemplateUnavailable:
            'Exporting HTML requires the built app: this page has no inline player template. ' +
            'Please use the packaged version to export.',
        readDemoFailed: 'Failed to load the sample project (status {status})',
        readDemoAssetFailed: 'Failed to load a sample asset (status {status})',
        missingAsset: 'The imported bundle is missing asset {name}',
        duplicateTitle: 'This project already exists',
        duplicateText: 'The project “{name}” is already in My Stuff and cannot be imported again.'
    },
    library: {
        title: 'My Stuff',
        ariaRefresh: 'Refresh My Stuff',
        import: 'Import',
        openFolder: 'Open folder',
        openFolderBusy: 'Opening…',
        openFolderUnsupportedTitle: 'Not supported yet',
        openFolderUnsupportedMessage:
            'Opening an existing folder is not supported in this version yet.',
        dirPickerPrompt: 'Choose a project folder',
        alreadyOpen: 'This project is already in My Stuff — it has been opened for you.',
        about: 'About',
        new: '+ New Project',
        loading: 'Loading projects…',
        emptyTitle: 'No projects yet',
        emptyHint: 'Click “+ New Project” in the top right corner to start creating!',
        copySuffix: '{name} copy',
        relinkUnsupportedTitle: 'Not supported yet',
        relinkUnsupportedMessage: 'Relinking a folder is not supported in this version yet.',
        card: {
            export: 'Export Project',
            exportTitle: 'Export as .tess / .sb3 / .html',
            more: 'More',
            favorite: 'Favorite',
            unfavorite: 'Unfavorite',
            favorited: 'Favorited',
            rename: 'Rename',
            duplicate: 'Duplicate',
            remove: 'Delete',
            openHint: 'Open project',
            relinkHint: 'Relink',
            missingMeta: 'Folder missing — click to relink',
            externalSuffix: ' · Custom folder',
            ariaOpen: 'Open project {name}',
            ariaRelink: 'Relink project {name}'
        }
    },
    dialog: {
        newProject: {
            title: 'New Project',
            defaultName: 'Untitled Project',
            namePlaceholder: 'Give your project a name',
            storageLabel: 'Storage location',
            defaultOption: 'Default location (Tesslo library)',
            customOption: 'Custom folder (must be empty)',
            pickBusy: 'Opening the folder picker…',
            pickPrompt: 'Choose an empty folder…',
            pickAgain: 'Choose a different folder…',
            noFolder: 'No folder selected',
            picked: 'Selected: {dir}',
            customDirHint:
                'Project files (.tess) will be saved in this folder; ' +
                'the folder must be empty.',
            pickerUnsupported:
                'Choosing a folder is not supported in this version; ' +
                'projects will be saved in the default location.',
            dirRequiredTitle: 'Choose a folder',
            dirRequiredMessage: 'A custom folder requires choosing an empty folder first.'
        },
        name: {
            renameTitle: 'Rename',
            duplicateTitle: 'Duplicate project'
        },
        delete: {
            title: 'Delete Project',
            confirm: 'Are you sure you want to delete “{name}”?',
            deleteFolder: 'Also delete the project folder',
            clearFolder: 'Also clear the project files (the folder is kept)'
        },
        about: {
            title: 'About Tesslo',
            lead: 'Tesslo is a block editor compatible with Scratch 3.',
            version: 'Version {version}',
            githubLabel: 'GitHub: ',
            licenseLabel: 'License: ',
            host: 'Host: {name} · shell protocol {protocol}',
            powered: 'Powered by Scratch. This app is not affiliated with the Scratch project.',
            openFailedTitle: 'Can’t open the link',
            openFailedText:
                'This device can’t open the system browser directly. ' +
                'Copy the link below and open it in a browser.',
            openFailedUrlLabel: 'Link address',
            copyLink: 'Copy link',
            copyLinkDone: 'Copied',
            copyLinkFailed: 'Copy failed — select the link text and copy it manually'
        },
        device: {
            // 设备面板（设置菜单「设备…」入口打开的蓝牙外设面板）
            title: 'Devices',
            connect: 'Connect',
            connecting: 'Connecting…',
            connected: 'Connected',
            rescan: 'Scan again',
            scanning: 'Scanning for Bluetooth devices…',
            found: 'Found {count} device(s)',
            empty: 'No devices found',
            emptyHint:
                'Turn the device on and keep it nearby. If Bluetooth permission is missing, ' +
                'allow it in system settings, then scan again.',
            denied: 'No Bluetooth permission',
            deniedHint: 'Allow Tesslo to use Bluetooth in system settings, then scan again.',
            unsupported: 'Bluetooth devices are not supported here',
            unsupportedHint: 'Use this feature on a device with Bluetooth support.',
            failed: 'Scan failed',
            failedHint: 'Please try again later.',
            connectFailed: 'Connection failed. Please try again.',
            connectedServices: 'Connected to {count} service(s)'
        },
        player: {
            greenFlag: 'Green Flag',
            stop: 'Stop'
        },
        crash: {
            title: 'Oops! Something went wrong.',
            message:
                'We are so sorry, but it looks like Tesslo has run into a problem. ' +
                'Please reload the page to try again.',
            reload: 'Reload'
        }
    },
    feedback: {
        retry: 'Try Again',
        reconnect: 'Reconnect'
    },
    export: {
        title: 'Export “{name}”',
        busyPrepare: 'Preparing export…',
        busyPickLocation: 'Choose a location in the save window that just opened…',
        saveDialogPrompt: 'Choose where to save the exported file',
        success: 'Exported “{name}.{extension}”',
        successPath: 'Exported “{name}” to {path}',
        unsupportedFallback:
            'This device can’t choose a save location; exported to the library export folder: {path}',
        format: {
            tess: {
                label: 'Project file (.tess)',
                description: 'Tesslo’s default format with complete data'
            },
            sb3: {
                label: 'Scratch file (.sb3)',
                description: 'Opens in the official Scratch editor'
            },
            html: {
                label: 'Runnable file (.html)',
                description: 'Double-click to play, no installation needed'
            }
        }
    },
    error: {
        noAuth: {
            title: 'No access permission',
            text: 'You don’t have permission to access this folder. Please grant access again.'
        },
        dirMissing: {
            title: 'Project folder not found',
            text: 'The project folder could not be found. It may have been moved or deleted.'
        },
        dirNotEmpty: {
            title: 'This folder can’t be used',
            text: 'The custom folder must be empty. Please choose an empty folder and try again.'
        },
        dirInUse: {
            title: 'This folder is already in use',
            text:
                'The folder “{name}” is already being used by a project in My Stuff. ' +
                'Open that project instead, or choose a different folder.'
        },
        projectMismatch: {
            title: 'The folder belongs to another project',
            text:
                'The project inside this folder does not match the record you are relinking. ' +
                'Use “Open folder” to add it to My Stuff instead.'
        },
        pickerFailed: {
            title: 'Could not open the dialog',
            text: 'The system picker window failed to open. Please try again.'
        },
        busy: {
            title: 'A picker window is already open',
            text: 'Another system window is waiting for you. Finish or cancel it first, then try again.'
        },
        legacyTess: {
            title: 'Legacy project',
            text:
                'This folder only contains a legacy single-file .tess project. ' +
                'Select the project in your library and use "Relink" to unpack it into this folder.'
        },
        io: {
            title: 'Operation failed',
            text: 'Something went wrong while reading or writing. Please try again.'
        },
        invalid: {
            title: 'Operation could not be completed',
            text:
                'The project information is incomplete or the name is invalid. ' +
                'Please check and try again.'
        },
        unsupported: {
            title: 'Not supported yet',
            text: 'This environment doesn’t support this operation.'
        },
        pickerUnsupported: {
            title: 'Folder picking isn’t supported',
            text:
                'This device doesn’t support choosing a folder yet. ' +
                'Use the default location, or update the host and try again.'
        },
        fallback: {
            title: 'Something went wrong',
            text: 'Please try again.'
        }
    },
    git: {
        badge: 'Git',
        branch: 'Branch {branch}',
        externalChanged: {
            title: 'The project changed on disk',
            text:
                'The project files changed outside Tesslo (for example from Git or another program). ' +
                'Reload discards unsaved edits; keeping your edits overwrites the disk copy on the next save.'
        },
        reload: 'Reload',
        keepMine: 'Keep my edits',
        conflict: {
            title: 'File contains Git conflict markers',
            text:
                'project.json contains unresolved Git conflict markers. ' +
                'Merge remote changes in the version panel and pick per sprite, or abort the merge.'
        },
        merge: {
            title: 'Merge versions',
            diverged: 'Both sides have new commits ({ahead} to push · {behind} to pull)',
            startMerge: 'Merge remote changes',
            pullFailedHint:
                'Pull cannot fast-forward: both sides have new commits. Use “Merge remote changes”.',
            mergingBanner: 'A merge is still in progress',
            notMerging: 'There is no merge in progress.',
            resolve: 'Review conflicts',
            abort: 'Abort merge',
            summaryTitle: 'Auto-merged:',
            summaryMerged: '{roles} sprites · {blocks} blocks',
            summaryConflicts: 'Needs your decision: {n} sprite(s)',
            cardMine: 'Mine',
            cardTheirs: 'Theirs',
            cardBase: 'Before',
            keepOurs: 'Keep mine',
            keepTheirs: 'Use theirs',
            keepBoth: 'Keep both',
            stageNoBoth: 'The stage cannot be duplicated',
            shapeRoles: 'Sprites',
            shapeBlocks: 'Blocks',
            shapeCostumes: 'Costumes',
            shapeSounds: 'Sounds',
            shapeUnchanged: 'no change',
            shapeDelta: '{sign}{n}',
            complete: 'Finish merge',
            messageLabel: 'Merge message',
            messagePlaceholder: 'Merge remote changes',
            decideAllFirst: 'Pick a choice for every conflicting sprite first',
            mergedDone: 'Merge complete',
            abortedDone: 'Merge aborted',
            manualTitle: 'Some files still need manual resolution',
            manualText:
                'These files still conflict; Tesslo left them untouched. ' +
                'Resolve them in a Git tool, then commit: {paths}',
            dirtyTitle: 'Handle uncommitted changes first',
            dirty: 'The workspace has uncommitted changes. Commit them before merging remote changes.',
            stateTitle: 'Unexpected merge state',
            state: '{reason}',
            invalidTitle: 'Merged project failed checks',
            invalid: 'The merged project did not pass validation: {errors}',
            noUpstreamTitle: 'Nothing to merge from',
            noUpstream: 'This branch has no upstream set. Push once first, or configure it in Git.',
            conflict: 'The merge left {n} conflicting sprite(s) for you to decide.',
            saveFirstFailed:
                'Save did not finish, so the operation was cancelled. Fix saving first.',
            noteBlocks: 'Blocks: {mine} added by me, {theirs} by them, {removed} removed by both',
            noteAssets: 'Assets: {n} added by them',
            noteData: 'Data: {n} added by them',
            noteProps: 'Changed on both sides, kept mine: {fields}'
        },
        panel: {
            button: 'Version',
            title: 'Version control',
            unavailableTitle: 'Git is not available',
            unavailable: 'Git was not found or the runtime cannot run it',
            timeoutTitle: 'Git operation timed out',
            timeout:
                'The Git command did not finish within 12 seconds and was stopped. ' +
                'Check the network or repository state and try again.',
            notRepoTitle: 'Not a Git repository',
            notRepo:
                'This project folder is not a Git repository, so version actions are unavailable.',
            badBranchTitle: 'Invalid branch name',
            badBranch:
                'Branch names cannot contain whitespace, control characters, or ~ ^ : ? * [ \\ characters.',
            loading: 'Reading Git status…',
            statusTitle: 'Branch and status',
            branch: 'Current branch',
            detached: 'Detached HEAD',
            ahead: '{n} commit(s) to push',
            behind: '{n} commit(s) to pull',
            clean: 'Working tree is clean',
            changes: 'Changed files ({n})',
            switchBranch: 'Switch branch',
            switch: 'Switch',
            historyTitle: 'History ({n} recent)',
            historyEmpty: 'No commits yet',
            commitTitle: 'Commit',
            commitPlaceholder: 'Commit message',
            commitAll: 'Commit all changes',
            commitEmpty: 'The commit message cannot be empty',
            remoteTitle: 'Remote',
            pull: 'Pull',
            push: 'Push',
            busy: 'Running a Git operation…',
            resultOk: 'Succeeded',
            resultFailed: 'Failed (exit code {code})',
            stdout: 'Standard output',
            stderr: 'Error output',
            raw: 'Raw output',
            summaryTitle: 'Friendly summary',
            summaryUnavailable: 'Could not parse project.json; showing file-level differences only',
            summaryNoVersion: 'No comparable versions yet',
            summaryNoChange: 'The project content did not change',
            summaryRoles: 'Sprites',
            summaryBlocks: 'Blocks',
            summaryCostumes: 'Costumes',
            summarySounds: 'Sounds',
            summaryMetric: '{label}: {value}',
            summaryDelta: ' ({sign}{n})',
            diffTitle: 'project.json diff',
            noHead: 'No commits yet; new commits will appear here',
            folderLabel: 'Project folder',
            copyPath: 'Copy path',
            copied: 'Copied',
            copyFailed: 'Copy failed; select the path manually',
            retry: 'Retry',
            technicalDetails: 'Technical details',
            commitDone: 'All changes committed',
            pullDone: 'Pull complete',
            pushDone: 'Push complete',
            switchDone: 'Branch switched'
        },
        folder: {
            menu: 'Project folder…',
            title: 'Project folder',
            pathLabel: 'Path',
            copy: 'Copy path',
            copied: 'Copied',
            copyFailed: 'Copy failed; select the path manually',
            hint:
                'Turn this folder into a Git repository on your computer (git init), ' +
                'and the Version button will appear in the editor.'
        },
        mark: {
            title: 'Version control',
            description:
                'If this folder is inside a Git repository (for example, a .git directory in a parent folder), ' +
                'mark it as Git-managed. The mark only changes the library record; the folder is not modified.',
            enable: 'Manage with Git',
            disable: 'Remove mark',
            enabled: 'Marked as Git-managed',
            repoRoot: 'Repository root',
            notFound:
                'No .git was found in a parent folder. Make sure the folder is inside a Git repository, ' +
                'or remove the mark.'
        }
    },
    projectName: {
        empty: 'The project name cannot be empty',
        specialOnly: 'Please enter a project name (it cannot contain only special characters).'
    },
    friendlyTime: {
        justNow: 'Just now',
        minuteAgo: '{n} minute ago',
        minutesAgo: '{n} minutes ago',
        hourAgo: '{n} hour ago',
        hoursAgo: '{n} hours ago',
        yesterday: 'Yesterday',
        dayAgo: '{n} day ago',
        daysAgo: '{n} days ago'
    },
    editor: {
        nav: {
            back: 'Save and return to My Stuff',
            settings: 'Settings',
            saveProject: 'Save Project',
            saving: 'Saving…',
            saved: 'Saved',
            saveFailed: 'Save failed',
            exportProject: 'Export Project',
            about: 'About'
        },
        settings: {
            colorMode: 'Color Mode',
            defaultMode: 'Default',
            highContrast: 'High Contrast',
            language: 'Language',
            touchMode: 'Touch mode',
            touchAuto: 'Auto (follow device)',
            touchOn: 'On',
            touchOff: 'Off',
            devices: 'Devices…',
            partialHint: 'Some panels are still in Chinese'
        },
        tabs: {
            code: 'Code',
            costumes: 'Costumes',
            backdrops: 'Backdrops',
            sounds: 'Sounds'
        },
        spriteInfo: {
            sprite: 'Sprite',
            stage: 'Stage',
            name: 'Name',
            namePlaceholder: 'Name',
            show: 'Show',
            hide: 'Hide',
            size: 'Size',
            sizePlaceholder: 'Size',
            direction: 'Direction'
        },
        spriteList: {
            deleteSprite: 'Delete Sprite',
            uploadSprite: 'Upload Sprite',
            surprise: 'Surprise',
            paint: 'Paint',
            chooseSprite: 'Choose a Sprite'
        },
        stageSelector: {
            stage: 'Stage',
            backdrops: 'Backdrops',
            uploadBackdrop: 'Upload Backdrop',
            chooseBackdrop: 'Choose a Backdrop'
        },
        category: {
            motion: 'Motion',
            looks: 'Looks',
            sound: 'Sound',
            events: 'Events',
            control: 'Control',
            sensing: 'Sensing',
            operators: 'Operators',
            variables: 'Variables',
            lists: 'Lists',
            'my-blocks': 'My Blocks',
            pen: 'Pen',
            music: 'Music'
        },
        palette: {
            categoriesAria: 'Block categories',
            addExtension: 'Add Extension',
            createVariable: 'Make a Variable',
            createList: 'Make a List',
            createBlock: 'Make a Block',
            noSounds: 'This sprite has no sounds',
            noData: 'No variables or lists yet',
            noBlocks: 'No custom blocks yet',
            showMonitor: 'Show {label} monitor',
            dataManagement: 'Data',
            item: 'thing',
            nextBackdrop: 'next backdrop',
            randomBackdrop: 'random backdrop'
        },
        block: {
            motion_movesteps: 'move 10 steps',
            motion_turnright: 'turn right 15 degrees',
            motion_turnleft: 'turn left 15 degrees',
            motion_goto: 'go to random position',
            motion_gotoxy: 'go to x: 0 y: 0',
            motion_glideto: 'glide 1 secs to random position',
            motion_glidesecstoxy: 'glide 1 secs to x: 0 y: 0',
            motion_pointindirection: 'point in direction 90',
            motion_pointtowards: 'point towards mouse-pointer',
            motion_changexby: 'change x by 10',
            motion_setx: 'set x to 0',
            motion_changeyby: 'change y by 10',
            motion_sety: 'set y to 0',
            motion_ifonedgebounce: 'if on edge, bounce',
            motion_setrotationstyle: 'set rotation style left-right',
            motion_xposition: 'x position',
            motion_yposition: 'y position',
            event_whenflagclicked: 'when green flag clicked',
            event_whenkeypressed: 'when space key pressed',
            event_whenthisspriteclicked: 'when this sprite clicked',
            event_whenbackdropswitchesto: 'when backdrop switches to {backdrop}',
            event_whengreaterthan: 'when loudness > 10',
            event_whenbroadcastreceived: 'when I receive {message}',
            control_wait: 'wait 1 seconds',
            control_repeat: 'repeat 10',
            control_forever: 'forever',
            control_if: 'if then',
            control_if_else: 'if then else',
            control_wait_until: 'wait until',
            control_repeat_until: 'repeat until',
            control_stop: 'stop all',
            control_start_as_clone: 'when I start as a clone',
            control_create_clone_of: 'create clone of myself',
            control_delete_this_clone: 'delete this clone',
            sensing_touchingobject: 'touching mouse-pointer?',
            sensing_touchingcolor: 'touching color?',
            sensing_coloristouchingcolor: 'color is touching color?',
            sensing_distanceto: 'distance to mouse-pointer',
            sensing_askandwait: "ask What's your name? and wait",
            sensing_answer: 'answer',
            sensing_keypressed: 'key space pressed?',
            sensing_mousedown: 'mouse down?',
            sensing_mousex: 'mouse x',
            sensing_mousey: 'mouse y',
            sensing_setdragmode: 'set drag mode draggable',
            sensing_loudness: 'loudness',
            sensing_timer: 'timer',
            sensing_resettimer: 'reset timer',
            sensing_of: 'backdrop # of Stage',
            sensing_current: 'year',
            sensing_dayssince2000: 'days since 2000',
            sensing_online: 'online?',
            sensing_username: 'username',
            operator_add: 'add',
            operator_subtract: 'subtract',
            operator_multiply: 'multiply',
            operator_divide: 'divide',
            operator_random: 'pick random 1 to 10',
            operator_gt: 'greater than',
            operator_lt: 'less than',
            operator_equals: 'equals',
            operator_and: 'and',
            operator_or: 'or',
            operator_not: 'not',
            operator_join: 'join apple and banana',
            operator_letter_of: 'letter 1 of apple',
            operator_length: 'length of apple',
            operator_contains: 'apple contains a?',
            operator_mod: 'mod',
            operator_round: 'round',
            operator_mathop: 'abs',
            pen_clear: 'erase all',
            pen_stamp: 'stamp',
            pen_penDown: 'pen down',
            pen_penUp: 'pen up',
            pen_setPenColorToColor: 'set pen color to red',
            pen_changePenColorParamBy: 'change pen color by 10',
            pen_setPenColorParamTo: 'set pen color to 50',
            pen_changePenSizeBy: 'change pen size by 1',
            pen_setPenSizeTo: 'set pen size to 4',
            pen_changePenShadeBy: 'change pen shade by 1',
            pen_setPenShadeToNumber: 'set pen shade to 1',
            pen_changePenHueBy: 'change pen hue by 1',
            pen_setPenHueToNumber: 'set pen hue to 1',
            music_playDrumForBeats: 'play drum (1) snare drum for (0.25) beats',
            music_restForBeats: 'rest for (0.25) beats',
            music_playNoteForBeats: 'play note (60) for (0.25) beats',
            music_setInstrument: 'set instrument to (1) piano',
            music_setTempo: 'set tempo to (60)',
            music_changeTempo: 'change tempo by (20)',
            music_getTempo: 'tempo',
            looks_sayforsecs: 'say Hello! for 2 seconds',
            looks_say: 'say Hello!',
            looks_thinkforsecs: 'think Hmm... for 2 seconds',
            looks_think: 'think Hmm...',
            looks_switchcostumeto: 'switch costume to {costume}',
            looks_nextcostume: 'next costume',
            looks_switchbackdropto: 'switch backdrop to {backdrop}',
            looks_nextbackdrop: 'next backdrop',
            looks_changesizeby: 'change size by 10',
            looks_setsizeto: 'set size to 100%',
            looks_changeeffectby: 'change color effect by 25',
            looks_seteffectto: 'set color effect to 0',
            looks_cleargraphiceffects: 'clear graphic effects',
            looks_show: 'show',
            looks_hide: 'hide',
            looks_gotofrontback: 'go to front',
            looks_goforwardbackward: 'go forward 1 layers',
            looks_costumenumbername: 'costume #',
            looks_backdropnumbername: 'backdrop #',
            looks_size: 'size',
            sound_playuntildone: 'play sound {name} until done',
            sound_play: 'play sound {name}',
            sound_stopallsounds: 'stop all sounds',
            sound_changeeffectby: 'change pitch effect by 10',
            sound_seteffectto: 'set pitch effect to 100',
            sound_cleareffects: 'clear sound effects',
            sound_changevolumeby: 'change volume by -10',
            sound_setvolumeto: 'set volume to 100%',
            sound_volume: 'volume',
            data_setvariableto: 'set {name} to 0',
            data_changevariableby: 'change {name} by 1',
            data_showvariable: 'show variable {name}',
            data_hidevariable: 'hide variable {name}',
            data_addtolist: 'add thing to {name}',
            data_deleteoflist: 'delete 1 of {name}',
            data_deletealloflist: 'delete all of {name}',
            data_insertatlist: 'insert thing at 1 of {name}',
            data_replaceitemoflist: 'replace item 1 of {name} with thing',
            data_itemoflist: 'item 1 of {name}',
            data_itemnumoflist: 'item # of thing in {name}',
            data_lengthoflist: 'length of {name}',
            data_listcontainsitem: '{name} contains thing?',
            procedures_definition: 'define {name}',
            procedures_argument: 'parameter {index}'
        },
        samples: {
            hello: 'Hello!',
            hmm: 'Hmm...',
            nameQuestion: "What's your name?",
            apple: 'apple',
            banana: 'banana',
            containsLetter: 'a'
        },
        stageControls: {
            greenFlag: 'Green Flag',
            stop: 'Stop',
            turbo: 'Turbo',
            smallStage: 'Switch to small stage',
            largeStage: 'Switch to large stage',
            fullscreen: 'Full screen stage',
            exitFullscreen: 'Exit full screen'
        },
        piano: {
            octaveDown: 'Octave down',
            octaveUp: 'Octave up',
            key: 'Note {name}'
        },
        monitorMenu: {
            normal: 'normal readout',
            large: 'large readout',
            slider: 'slider',
            changeRange: 'change slider range',
            hide: 'hide'
        },
        listMonitor: {
            expand: 'Expand list',
            collapse: 'Collapse list',
            empty: '(empty)',
            deleteItem: 'Delete this item',
            truncated: 'Too much content; showing the first {count} items',
            addItem: 'Add item',
            length: 'length {count}',
            resize: 'Resize'
        },
        contextMenu: {
            duplicate: 'Duplicate',
            export: 'Export',
            delete: 'Delete',
            undo: 'Undo',
            redo: 'Redo',
            cleanup: 'Clean up Blocks',
            deleteBlocks: 'Delete {count} Blocks',
            addComment: 'Add Comment',
            deleteComment: 'Delete Comment'
        },
        deletePrompt: {
            spriteTitle: 'Confirm deletion',
            costumeTitle: 'Confirm deletion',
            backdropTitle: 'Confirm deletion',
            sprite: 'Are you sure you want to delete this sprite?',
            costume: 'Are you sure you want to delete this costume?',
            backdrop: 'Are you sure you want to delete this backdrop?',
            sound: 'Are you sure you want to delete this sound?',
            confirm: 'Confirm Asset Deletion',
            cancel: 'Cancel Asset Deletion'
        },
        dataMenu: {
            variable: 'Variable',
            list: 'List',
            currentOnly: '(this sprite only)',
            renameVariable: 'Rename variable…',
            renameList: 'Rename list…',
            deleteVariable: 'Delete variable…',
            deleteList: 'Delete list…'
        },
        dialogs: {
            deleteDataTitle: 'Delete Data',
            deleteProcedureTitle: 'Delete Custom Block',
            deleteBlocksTitle: 'Delete Blocks',
            deleteBlocksMessage: 'Delete these {count} blocks?',
            deleteDataMessage: 'Delete {usages} uses of the “{name}” {noun}?',
            deleteProcedureMessage: 'Delete “{name}” and all of its calls?'
        },
        variablePrompt: {
            variable: 'variable',
            list: 'list',
            renameVariableTitle: 'Rename Variable',
            renameListTitle: 'Rename List',
            createVariableTitle: 'New Variable',
            createListTitle: 'New List',
            renameAllVariable: 'Rename all “{name}” variables to:',
            renameAllList: 'Rename all “{name}” lists to:',
            newVariableName: 'New variable name:',
            newListName: 'New list name:',
            duplicateVariable: 'A variable named “{name}” already exists.',
            duplicateList: 'A list named “{name}” already exists.',
            emptyVariable: 'Please enter a variable name.',
            emptyList: 'Please enter a list name.',
            allSprites: 'For all sprites',
            thisSpriteOnly: 'For this sprite only',
            stageOnlyGlobal: 'The stage can only create global {kind}.',
            cancel: 'Cancel',
            confirm: 'OK'
        },
        procedureDialog: {
            createTitle: 'Make a Block',
            editTitle: 'Edit Block',
            labelText: 'label',
            emptyName: 'Please enter a block name.',
            duplicateName: 'A block named “{name}” already exists.',
            close: 'Close',
            clear: 'Clear inputs and labels',
            blockName: 'Block name',
            argumentName: 'Parameter {index} name',
            labelTextAria: 'Label {index} text',
            removeItem: 'Remove item {index}',
            addTextInput: 'Add an input',
            addNumberOrText: 'number or text',
            addBooleanInput: 'Add an input',
            addBoolean: 'boolean',
            addLabel: 'Add a label',
            addLabelHint: 'fixed text',
            warp: 'Run without screen refresh',
            deleteBlock: 'Delete this block',
            cancel: 'Cancel',
            done: 'Done'
        },
        sliderRange: {
            title: 'Change slider range',
            close: 'Close',
            min: 'Minimum',
            max: 'Maximum',
            cancel: 'Cancel',
            confirm: 'OK'
        },
        question: {
            answer: 'Answer',
            submit: 'Submit answer'
        },
        direction: {
            label: 'Direction',
            allAround: 'All Around',
            leftRight: 'Left/Right',
            dontRotate: 'Do not rotate'
        },
        field: {
            dragToAdjust: 'Drag up or down to adjust',
            increment: 'Increase by 1',
            decrement: 'Decrease by 1',
            pickColour: 'Pick a colour on screen',
            hue: 'Colour',
            saturation: 'Saturation',
            brightness: 'Brightness'
        },
        comment: {
            expand: 'Expand comment',
            collapse: 'Collapse comment',
            delete: 'Delete comment',
            placeholder: 'Say something…',
            zoomIn: 'Zoom in',
            zoomOut: 'Zoom out',
            resetZoom: 'Reset zoom'
        },
        library: {
            back: 'Back',
            search: 'Search',
            clear: 'Clear',
            loading: 'Loading the library…',
            titleSprite: 'Choose a Sprite',
            titleCostume: 'Choose a Costume',
            titleBackdrop: 'Choose a Backdrop',
            titleSound: 'Choose a Sound',
            chooseExtension: 'Choose an Extension',
            tag: {
                all: 'All',
                animals: 'Animals',
                people: 'People',
                fantasy: 'Fantasy',
                dance: 'Dance',
                music: 'Music',
                sports: 'Sports',
                food: 'Food',
                fashion: 'Fashion',
                letters: 'Letters',
                outdoors: 'Outdoors',
                indoors: 'Indoors',
                space: 'Space',
                underwater: 'Underwater',
                patterns: 'Patterns',
                effects: 'Effects',
                loops: 'Loops',
                notes: 'Notes',
                percussion: 'Percussion',
                voice: 'Voice',
                wacky: 'Wacky'
            }
        },
        tutorials: {
            title: 'Tutorials',
            close: 'Close',
            expand: 'Expand',
            shrink: 'Shrink',
            moreThingsToTry: 'More things to try!',
            seeMore: 'See more'
        },
        tutorialDeck: {
            addSprite: {name: 'Add a Sprite', step: 'Add a Sprite'},
            addBackdrop: {name: 'Add a Backdrop', step: 'Add a Backdrop'},
            arrowKeys: {
                name: 'Move with Arrow Keys',
                leftRight: 'Move Left and Right',
                upDown: 'Move Up and Down'
            },
            changeSize: {name: 'Grow and Shrink', step: 'Grow and Shrink'},
            glideAround: {
                name: 'Glide Around',
                backAndForth: 'Glide Around',
                toPoint: 'Glide to a Point'
            },
            spin: {name: 'Make a Letter Spin', turn: 'Spin', direction: 'Set Direction'},
            hideShow: {name: 'Hide and Show', step: 'Hide and Show'},
            switchCostume: {name: 'Animate a Sprite', step: 'Animate a Sprite'}
        },
        saveGate: {
            loadingTitle: 'The project is still loading',
            loadingMessage: 'The project is still loading. Please try again in a moment.',
            loadFailedTitle: 'Not saved this time',
            loadFailedMessage:
                'The project did not load successfully. To avoid overwriting the original with an empty project, it was not saved this time.',
            notReadyTitle: 'Save failed',
            notReadyMessage: 'The editor is not ready yet. Please try again in a moment.'
        },
        errors: {
            hostNoAssetWrite: 'This host cannot write assets',
            projectLoadFailed: 'Failed to read the project file',
            canvasNotReady: 'The stage canvas is not ready',
            imageReadFailed: 'Failed to read the image'
        },
        defaults: {
            target: 'Target {index}',
            sprite: 'Sprite',
            costume: 'Costume {index}',
            backdrop: 'Backdrop {index}',
            sound: 'Sound {index}',
            message: 'message1',
            costume1: 'costume1',
            backdrop1: 'backdrop1',
            item: 'thing',
            variableFallback: 'variable'
        },
        extension: {
            music: 'Music',
            musicDescription: 'Play instruments and drums.',
            pen: 'Pen',
            penDescription: 'Draw with your sprites.'
        },
        music: {
            tempo: 'tempo'
        }
    },
    loader: {
        headline: 'Loading Project',
        message1: 'Creating blocks …',
        message2: 'Loading sprites …',
        message3: 'Loading sounds …',
        message4: 'Loading extensions …',
        message5: 'Herding cats …',
        message6: 'Transmitting nanos …',
        message7: 'Inflating gobos …',
        message8: 'Preparing emojis …'
    },
    assetPanel: {
        // 素材卡列（asset-panel/AssetSelector.vue）
        kind: {
            costume: 'Costume',
            backdrop: 'Backdrop',
            sound: 'Sound'
        },
        ariaList: '{kind} list',
        deleteAria: 'Delete {kind}',
        empty: {
            costume: 'No costumes yet',
            backdrop: 'No backdrops yet',
            sound: 'No sounds yet'
        },
        add: {
            costume: 'Add Costume',
            backdrop: 'Add Backdrop',
            sound: 'Add Sound'
        }
    },
    paint: {
        // 造型编辑器；master 英文源：scratch-l10n editor/paint-editor/en.json
        asset: {
            costume: 'Costume',
            backdrop: 'Backdrop'
        },
        nameAria: '{label} name',
        textInputAria: 'Text content',
        tools: {
            select: 'Select',
            reshape: 'Reshape',
            brush: 'Brush',
            eraser: 'Eraser',
            fill: 'Fill',
            text: 'Text',
            line: 'Line',
            oval: 'Circle',
            rect: 'Rectangle'
        },
        actions: {
            undo: 'Undo',
            redo: 'Redo',
            group: 'Group',
            ungroup: 'Ungroup',
            forward: 'Forward',
            backward: 'Backward',
            front: 'Front',
            back: 'Back',
            copy: 'Copy',
            paste: 'Paste',
            delete: 'Delete',
            flipHorizontal: 'Flip Horizontal',
            flipVertical: 'Flip Vertical',
            more: 'More'
        },
        aria: {
            undoRedo: 'Undo and redo',
            zoom: 'Canvas zoom'
        },
        header: {
            fill: 'Fill',
            outline: 'Outline',
            fillColor: 'Fill color',
            outlineColor: 'Outline color',
            size: 'Size',
            thickness: 'Thickness',
            strokeWidth: 'Stroke width',
            eraserSize: 'Eraser size'
        },
        color: {
            hue: 'Color',
            saturation: 'Saturation',
            brightness: 'Brightness',
            hueValue: 'Color value',
            saturationValue: 'Saturation value',
            brightnessValue: 'Brightness value',
            transparent: 'Transparent',
            eyedropper: 'Eyedropper',
            eyedropperPick: 'Pick color with the eyedropper'
        },
        colorPicker: {
            gradientSolid: 'Solid',
            gradientHorizontal: 'Horizontal gradient',
            gradientVertical: 'Vertical gradient',
            gradientRadial: 'Radial gradient',
            swap: 'Swap colors',
            mixed: 'Mixed colors',
            primary: 'Primary color',
            secondary: 'Secondary color'
        },
        center: {
            title: 'Rotation center (drag to set)',
            aria: 'Rotation center'
        },
        convert: {
            toBitmap: 'Convert to Bitmap',
            toVector: 'Convert to Vector',
            bitmapMessage:
                'Converting to bitmap will rasterize the vector shapes into a PNG, and they can no longer be edited as vectors. Convert anyway?',
            vectorMessage:
                'Converting to vector will embed the bitmap as a single image, and it can no longer be edited as a bitmap. Convert anyway?',
            confirm: 'Convert'
        },
        zoom: {
            out: 'Zoom out',
            reset: 'Reset',
            resetAria: 'Reset zoom',
            in: 'Zoom in'
        },
        shapes: {
            filled: 'Filled',
            outlined: 'Outlined'
        },
        reshape: {
            point: 'Point',
            handle: 'Handle',
            box: 'Selection box'
        },
        addMenu: {
            uploadCostume: 'Upload Costume',
            uploadBackdrop: 'Upload Backdrop',
            random: 'Surprise',
            paint: 'Paint',
            chooseCostume: 'Choose a Costume',
            chooseBackdrop: 'Choose a Backdrop'
        },
        status: {
            exportPngFailed: 'Failed to export the PNG',
            convertFailed: 'Conversion failed: {message}',
            rasterizeFailed: 'Failed to rasterize the vector image',
            runtimeNotReady: 'The runtime is not ready',
            restoreCostumeFailed: 'Failed to restore the costume: {message}',
            loadVectorFailed: 'Failed to load the vector costume: {message}',
            costumeImageLoadFailed: 'Failed to load the costume image',
            exportFailed: 'Export failed: {message}',
            unsupportedFile: 'Only PNG and SVG costume files are supported',
            uploadFailed: 'Upload failed: {message}',
            libraryEmpty: 'The asset library is empty',
            randomRasterizeFailed: 'Failed to rasterize the random costume',
            randomLoadFailed: 'Failed to load the random costume: {message}',
            createBlankFailed: 'Failed to create a blank costume',
            imageParseFailed: 'Failed to parse the image',
            snapshotCorrupt: 'The content snapshot is corrupt and cannot be restored',
            svgSanitizeFailed: 'Failed to sanitize the SVG: the text could not be parsed as XML',
            svgImportFailed: 'Failed to import the SVG: the sanitized text could not be parsed',
            svgRootFailed: 'Failed to import the SVG: the root element is not <svg>',
            svgDecodeFailed: 'Failed to decode the rasterized SVG'
        }
    },
    sound: {
        // 声音编辑器；master 英文源：scratch-l10n editor/interface/en.json
        name: {
            label: 'Sound',
            placeholder: 'Sound name'
        },
        waveform: 'Sound waveform',
        deleteTitle: 'Delete Sound',
        actions: {
            play: 'Play',
            stop: 'Stop',
            copy: 'Copy',
            paste: 'Paste',
            copyToNew: 'Copy to New',
            delete: 'Delete',
            undo: 'Undo',
            redo: 'Redo'
        },
        effects: {
            faster: 'Faster',
            slower: 'Slower',
            louder: 'Louder',
            softer: 'Softer',
            mute: 'Mute',
            fadeIn: 'Fade in',
            fadeOut: 'Fade out',
            reverse: 'Reverse',
            robot: 'Robot'
        },
        addMenu: {
            upload: 'Upload Sound',
            random: 'Surprise',
            record: 'Record',
            library: 'Choose a Sound'
        },
        record: {
            title: 'Record Sound',
            begin: 'Begin recording by clicking the button below',
            permission: '{arrow}We need your permission to use your microphone',
            permissionDenied:
                'Microphone permission was not granted. Enable it in the system settings, then press Retry.',
            unsupported: 'Microphone recording is not supported in this environment.',
            noDevice: 'No usable microphone was detected. Connect one, then press Retry.',
            occupied:
                'The microphone is busy or unavailable because another app is using it. Close that app, then press Retry.',
            insecure: 'This page is not a secure context, so the microphone cannot be used.',
            hostError:
                'Communication with the system permission service failed. Press Retry later.',
            audioSuspended:
                'The audio context is not running, so level readings may be wrong (the waveform stays flat). Press "Retry audio" to restore it.',
            audioClosed:
                'The audio context was closed and level readings cannot be restored. Press "Retry audio" to rebuild it.',
            retryAudio: 'Retry audio',
            retry: 'Retry',
            record: 'Record',
            stop: 'Stop recording',
            reRecord: 'Re-record',
            save: 'Save',
            unavailable: 'Could not start recording',
            namePrefix: 'recording'
        },
        trim: {
            startHandle: 'Selection start',
            endHandle: 'Selection end',
            time: '{value}s',
            playSelection: 'Play selection'
        },
        status: {
            audioUnavailable: 'Audio components are not available',
            encodeFailed: 'Failed to encode the WAV',
            addSoundFirst: 'Add a sound from the library first',
            decodeFailed: 'Failed to decode the sound',
            libraryEmpty: 'The library has no sounds yet',
            readLibraryFailed: 'Failed to read the sound library',
            exportFailed: 'Failed to export the sound',
            uploadBusy: 'The previous sound is still being added — remaining files were skipped',
            recordUnavailable:
                'Recording is not available in this environment (microphone permission required)',
            recordPermissionDenied:
                'The microphone permission was denied last time: enable it in the system settings first.',
            loadFailed: 'Failed to load the sound'
        }
    },
    touch: {
        // Touch interactions (N2-A): floating buttons and the delete zone
        undo: 'Undo',
        redo: 'Redo',
        deleteZone: 'Drag here to delete blocks',
        // Touch parameter keypad (N2-B): number / angle / colour
        keypad: {
            title: 'Value keypad',
            display: 'Typed value',
            close: 'Close keypad',
            backspace: 'Backspace',
            clear: 'Clear',
            confirm: 'Confirm',
            minus: 'Minus sign',
            decimal: 'Decimal point',
            angleKeyboard: 'Use number keypad'
        },
        colour: {
            swatches: 'Common colours'
        }
    },
    codeView: {
        // Read-only code sidebar (N3-C2)
        button: 'Code',
        panelAria: 'Code view',
        stageName: 'Stage',
        toggleHints: 'Inline hints',
        toggleBlockIds: 'Block IDs',
        copy: 'Copy all',
        copied: 'Copied',
        collapse: 'Collapse',
        empty: 'This sprite has no blocks yet'
    },
    workspaceLayout: {
        // Workspace layout (column resize + column collapse)
        menu: 'Layout',
        palette: 'Palette',
        code: 'Code panel',
        stage: 'Stage',
        paletteSeparator: 'Resize palette',
        codeSeparator: 'Resize code panel'
    }
} satisfies MessageTree;
