// 差分用例：只含数据与项目打补丁，不含引擎驱动（金标准生成也用它）。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import {sb3ToTess} from '../../packages/formats/src/index.ts';
import {CORPUS_DIR} from './paths.ts';

interface DiffCase {
    readonly name: string;
    readonly blocks: Record<string, unknown>;
    // 变量值可以是数字或字符串（官方 sb3 两种都允许）。
    readonly variables?: Record<string, [string, number | string]>;
    readonly lists?: Record<string, [string, Array<number | string>]>;
    // 舞台的广播注册表：官方按它把广播名解析成 BroadcastVar，缺了就什么都不发生。
    readonly broadcasts?: Record<string, string>;
    // 舞台变量（全局）：克隆体读写会落到这里。
    readonly stageVariables?: Record<string, [string, number | string]>;
    // 作品启用的扩展（如 pen）。
    readonly extensions?: string[];
}

// R0 的三个代表用例：直线链、循环让出、变量与条件。
const CASES: readonly DiffCase[] = [
    {
        name: '绿旗 + 移动 10 步 + 等待 1 秒',
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'move',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            move: {
                opcode: 'motion_movesteps',
                next: 'wait',
                parent: 'hat',
                inputs: {STEPS: [1, [4, '10']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            wait: {
                opcode: 'control_wait',
                next: null,
                parent: 'move',
                inputs: {DURATION: [1, [4, '1']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '重复执行 3 次：X 增加 1（循环每轮让出）',
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'repeat',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            repeat: {
                opcode: 'control_repeat',
                next: null,
                parent: 'hat',
                inputs: {TIMES: [1, [4, '3']], SUBSTACK: [2, 'change']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            change: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'repeat',
                inputs: {DX: [1, [4, '1']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '变量 + 条件：重复 3 次加 2，大于 5 就说',
        variables: {v1: ['计数', 0]},
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'set',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            set: {
                opcode: 'data_setvariableto',
                next: 'repeat',
                parent: 'hat',
                inputs: {VALUE: [1, [10, '0']]},
                fields: {VARIABLE: ['计数', 'v1']},
                shadow: false,
                topLevel: false
            },
            repeat: {
                opcode: 'control_repeat',
                next: 'check',
                parent: 'set',
                inputs: {TIMES: [1, [4, '3']], SUBSTACK: [2, 'change']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            change: {
                opcode: 'data_changevariableby',
                next: null,
                parent: 'repeat',
                inputs: {VALUE: [1, [4, '2']]},
                fields: {VARIABLE: ['计数', 'v1']},
                shadow: false,
                topLevel: false
            },
            check: {
                opcode: 'control_if',
                next: null,
                parent: 'repeat',
                inputs: {CONDITION: [2, 'greater'], SUBSTACK: [2, 'say']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            greater: {
                opcode: 'operator_gt',
                next: null,
                parent: 'check',
                inputs: {
                    OPERAND1: [3, [12, '计数', 'v1'], [4, '']],
                    OPERAND2: [1, [4, '5']]
                },
                fields: {},
                shadow: false,
                topLevel: false
            },
            say: {
                opcode: 'looks_say',
                next: null,
                parent: 'check',
                inputs: {MESSAGE: [1, [10, 'big']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '无限循环：每拍 X 增加 1',
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'forever',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            forever: {
                opcode: 'control_forever',
                next: null,
                parent: 'hat',
                inputs: {SUBSTACK: [2, 'change']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            change: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'forever',
                inputs: {DX: [1, [4, '1']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '如果否则：变量为 0 时走分支一',
        variables: {v1: ['计数', 0]},
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'set',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            set: {
                opcode: 'data_setvariableto',
                next: 'branch',
                parent: 'hat',
                inputs: {VALUE: [1, [10, '0']]},
                fields: {VARIABLE: ['计数', 'v1']},
                shadow: false,
                topLevel: false
            },
            branch: {
                opcode: 'control_if_else',
                next: null,
                parent: 'set',
                inputs: {CONDITION: [2, 'equals'], SUBSTACK: [2, 'then'], SUBSTACK2: [2, 'else']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            equals: {
                opcode: 'operator_equals',
                next: null,
                parent: 'branch',
                inputs: {
                    OPERAND1: [3, [12, '计数', 'v1'], [4, '']],
                    OPERAND2: [1, [4, '0']]
                },
                fields: {},
                shadow: false,
                topLevel: false
            },
            then: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'branch',
                inputs: {DX: [1, [4, '5']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            else: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'branch',
                inputs: {DX: [1, [4, '7']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '重复执行直到：变量到 3 才退出',
        variables: {v1: ['计数', 0]},
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'set',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            set: {
                opcode: 'data_setvariableto',
                next: 'loop',
                parent: 'hat',
                inputs: {VALUE: [1, [10, '0']]},
                fields: {VARIABLE: ['计数', 'v1']},
                shadow: false,
                topLevel: false
            },
            loop: {
                opcode: 'control_repeat_until',
                next: 'after',
                parent: 'set',
                inputs: {CONDITION: [2, 'greater'], SUBSTACK: [2, 'body']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            greater: {
                opcode: 'operator_gt',
                next: null,
                parent: 'loop',
                inputs: {
                    OPERAND1: [3, [12, '计数', 'v1'], [4, '']],
                    OPERAND2: [1, [4, '2']]
                },
                fields: {},
                shadow: false,
                topLevel: false
            },
            body: {
                opcode: 'data_changevariableby',
                next: 'step',
                parent: 'loop',
                inputs: {VALUE: [1, [4, '1']]},
                fields: {VARIABLE: ['计数', 'v1']},
                shadow: false,
                topLevel: false
            },
            step: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'body',
                inputs: {DX: [1, [4, '10']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            after: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'loop',
                inputs: {DX: [1, [4, '100']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '列表：增删插改后内容一致',
        lists: {l1: ['列表', []]},
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'clear',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            clear: {
                opcode: 'data_deletealloflist',
                next: 'add1',
                parent: 'hat',
                inputs: {},
                fields: {LIST: ['列表', 'l1']},
                shadow: false,
                topLevel: false
            },
            add1: {
                opcode: 'data_addtolist',
                next: 'add2',
                parent: 'clear',
                inputs: {ITEM: [1, [10, 'a']]},
                fields: {LIST: ['列表', 'l1']},
                shadow: false,
                topLevel: false
            },
            add2: {
                opcode: 'data_addtolist',
                next: 'insert',
                parent: 'add1',
                inputs: {ITEM: [1, [10, 'b']]},
                fields: {LIST: ['列表', 'l1']},
                shadow: false,
                topLevel: false
            },
            insert: {
                opcode: 'data_insertatlist',
                next: 'replace',
                parent: 'add2',
                inputs: {INDEX: [1, [4, '1']], ITEM: [1, [10, 'x']]},
                fields: {LIST: ['列表', 'l1']},
                shadow: false,
                topLevel: false
            },
            replace: {
                opcode: 'data_replaceitemoflist',
                next: 'remove',
                parent: 'insert',
                inputs: {INDEX: [1, [4, '2']], ITEM: [1, [10, 'y']]},
                fields: {LIST: ['列表', 'l1']},
                shadow: false,
                topLevel: false
            },
            remove: {
                opcode: 'data_deleteoflist',
                next: null,
                parent: 'replace',
                inputs: {INDEX: [1, [4, '3']]},
                fields: {LIST: ['列表', 'l1']},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '运算：四舍五入、取余、取字符、开方、包含',
        variables: {v1: ['结果', 0]},
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'set1',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            set1: {
                opcode: 'data_setvariableto',
                next: 'wait1',
                parent: 'hat',
                inputs: {VALUE: [3, 'round1', [10, '']]},
                fields: {VARIABLE: ['结果', 'v1']},
                shadow: false,
                topLevel: false
            },
            round1: {
                opcode: 'operator_round',
                next: null,
                parent: 'set1',
                inputs: {NUM: [1, [4, '2.5']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            wait1: {
                opcode: 'control_wait',
                next: 'set2',
                parent: 'set1',
                inputs: {DURATION: [1, [4, '0.1']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            set2: {
                opcode: 'data_setvariableto',
                next: 'wait2',
                parent: 'wait1',
                inputs: {VALUE: [3, 'mod1', [10, '']]},
                fields: {VARIABLE: ['结果', 'v1']},
                shadow: false,
                topLevel: false
            },
            mod1: {
                opcode: 'operator_mod',
                next: null,
                parent: 'set2',
                inputs: {NUM1: [1, [4, '-7']], NUM2: [1, [4, '3']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            wait2: {
                opcode: 'control_wait',
                next: 'set3',
                parent: 'set2',
                inputs: {DURATION: [1, [4, '0.1']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            set3: {
                opcode: 'data_setvariableto',
                next: 'wait3',
                parent: 'wait2',
                inputs: {VALUE: [3, 'letter1', [10, '']]},
                fields: {VARIABLE: ['结果', 'v1']},
                shadow: false,
                topLevel: false
            },
            letter1: {
                opcode: 'operator_letter_of',
                next: null,
                parent: 'set3',
                inputs: {LETTER: [1, [4, '2']], STRING: [1, [10, 'abc']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            wait3: {
                opcode: 'control_wait',
                next: 'set4',
                parent: 'set3',
                inputs: {DURATION: [1, [4, '0.1']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            set4: {
                opcode: 'data_setvariableto',
                next: 'wait4',
                parent: 'wait3',
                inputs: {VALUE: [3, 'sqrt1', [10, '']]},
                fields: {VARIABLE: ['结果', 'v1']},
                shadow: false,
                topLevel: false
            },
            sqrt1: {
                opcode: 'operator_mathop',
                next: null,
                parent: 'set4',
                inputs: {OPERATOR: [1, [10, 'sqrt']], NUM: [1, [4, '9']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            wait4: {
                opcode: 'control_wait',
                next: 'set5',
                parent: 'set4',
                inputs: {DURATION: [1, [4, '0.1']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            set5: {
                opcode: 'data_setvariableto',
                next: null,
                parent: 'wait4',
                inputs: {VALUE: [3, 'contains1', [10, '']]},
                fields: {VARIABLE: ['结果', 'v1']},
                shadow: false,
                topLevel: false
            },
            contains1: {
                opcode: 'operator_contains',
                next: null,
                parent: 'set5',
                inputs: {STRING1: [1, [10, 'Hello']], STRING2: [1, [10, 'ell']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '等待直到：另一线程把变量加到 3 才继续',
        variables: {v1: ['计数', 0]},
        blocks: {
            hatA: {
                opcode: 'event_whenflagclicked',
                next: 'forever',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            forever: {
                opcode: 'control_forever',
                next: null,
                parent: 'hatA',
                inputs: {SUBSTACK: [2, 'inc']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            inc: {
                opcode: 'data_changevariableby',
                next: null,
                parent: 'forever',
                inputs: {VALUE: [1, [4, '1']]},
                fields: {VARIABLE: ['计数', 'v1']},
                shadow: false,
                topLevel: false
            },
            hatB: {
                opcode: 'event_whenflagclicked',
                next: 'until',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            until: {
                opcode: 'control_wait_until',
                next: 'after',
                parent: 'hatB',
                inputs: {CONDITION: [2, 'greater']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            greater: {
                opcode: 'operator_gt',
                next: null,
                parent: 'until',
                inputs: {
                    OPERAND1: [3, [12, '计数', 'v1'], [4, '']],
                    OPERAND2: [1, [4, '2']]
                },
                fields: {},
                shadow: false,
                topLevel: false
            },
            after: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'until',
                inputs: {DX: [1, [4, '10']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '广播：另一脚本收到后执行',
        broadcasts: {b1: 'go'},
        blocks: {
            hatA: {
                opcode: 'event_whenflagclicked',
                next: 'send',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            send: {
                opcode: 'event_broadcast',
                next: 'moveA',
                parent: 'hatA',
                inputs: {BROADCAST_INPUT: [1, [11, 'go', 'b1']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            moveA: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'send',
                inputs: {DX: [1, [4, '1']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            hatB: {
                opcode: 'event_whenbroadcastreceived',
                next: 'moveB',
                parent: null,
                inputs: {},
                fields: {BROADCAST_OPTION: ['go', 'b1']},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 200
            },
            moveB: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'hatB',
                inputs: {DX: [1, [4, '10']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '广播并等待：接收脚本跑完才继续',
        broadcasts: {b1: 'go'},
        blocks: {
            hatA: {
                opcode: 'event_whenflagclicked',
                next: 'send',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            send: {
                opcode: 'event_broadcastandwait',
                next: 'after',
                parent: 'hatA',
                inputs: {BROADCAST_INPUT: [1, [11, 'go', 'b1']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            after: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'send',
                inputs: {DX: [1, [4, '100']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            hatB: {
                opcode: 'event_whenbroadcastreceived',
                next: 'loop',
                parent: null,
                inputs: {},
                fields: {BROADCAST_OPTION: ['go', 'b1']},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 200
            },
            loop: {
                opcode: 'control_repeat',
                next: null,
                parent: 'hatB',
                inputs: {TIMES: [1, [4, '2']], SUBSTACK: [2, 'step']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            step: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'loop',
                inputs: {DX: [1, [4, '1']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '计时器：等待 0.2 秒后读秒数',
        variables: {v1: ['秒', 0]},
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'wait',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            wait: {
                opcode: 'control_wait',
                next: 'set',
                parent: 'hat',
                inputs: {DURATION: [1, [4, '0.2']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            set: {
                opcode: 'data_setvariableto',
                next: null,
                parent: 'wait',
                inputs: {VALUE: [3, 'timer', [10, '']]},
                fields: {VARIABLE: ['秒', 'v1']},
                shadow: false,
                topLevel: false
            },
            timer: {
                opcode: 'sensing_timer',
                next: null,
                parent: 'set',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '克隆：克隆体执行「作为克隆体启动时」脚本',
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'clone',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            clone: {
                opcode: 'control_create_clone_of',
                next: null,
                parent: 'hat',
                inputs: {CLONE_OPTION: [1, 'cloneMenu']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            cloneMenu: {
                opcode: 'control_create_clone_of_menu',
                next: null,
                parent: 'clone',
                inputs: {},
                fields: {CLONE_OPTION: ['_myself_', null]},
                shadow: true,
                topLevel: false
            },
            hatClone: {
                opcode: 'control_start_as_clone',
                next: 'moveClone',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 400
            },
            moveClone: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'hatClone',
                inputs: {DX: [1, [4, '10']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '克隆体删除：克隆体删掉自己后目标数回落',
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'clone',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            clone: {
                opcode: 'control_create_clone_of',
                next: null,
                parent: 'hat',
                inputs: {CLONE_OPTION: [1, 'cloneMenu']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            cloneMenu: {
                opcode: 'control_create_clone_of_menu',
                next: null,
                parent: 'clone',
                inputs: {},
                fields: {CLONE_OPTION: ['_myself_', null]},
                shadow: true,
                topLevel: false
            },
            hatClone: {
                opcode: 'control_start_as_clone',
                next: 'moveClone',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 400
            },
            moveClone: {
                opcode: 'motion_changexby',
                next: 'removeClone',
                parent: 'hatClone',
                inputs: {DX: [1, [4, '5']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            removeClone: {
                opcode: 'control_delete_this_clone',
                next: null,
                parent: 'moveClone',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '全局变量：克隆体改的是舞台变量',
        stageVariables: {g1: ['全局', 0]},
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'clone',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            clone: {
                opcode: 'control_create_clone_of',
                next: 'later',
                parent: 'hat',
                inputs: {CLONE_OPTION: [1, 'cloneMenu']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            cloneMenu: {
                opcode: 'control_create_clone_of_menu',
                next: null,
                parent: 'clone',
                inputs: {},
                fields: {CLONE_OPTION: ['_myself_', null]},
                shadow: true,
                topLevel: false
            },
            later: {
                opcode: 'control_wait',
                next: 'setGlobal',
                parent: 'clone',
                inputs: {DURATION: [1, [4, '0.1']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            setGlobal: {
                opcode: 'data_setvariableto',
                next: null,
                parent: 'later',
                inputs: {VALUE: [1, [4, '100']]},
                fields: {VARIABLE: ['全局', 'g1']},
                shadow: false,
                topLevel: false
            },
            hatClone: {
                opcode: 'control_start_as_clone',
                next: 'bump',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 400
            },
            bump: {
                opcode: 'data_changevariableby',
                next: null,
                parent: 'hatClone',
                inputs: {VALUE: [1, [4, '5']]},
                fields: {VARIABLE: ['全局', 'g1']},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '自定义积木：无参过程调用后继续',
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'call',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            call: {
                opcode: 'procedures_call',
                next: 'after',
                parent: 'hat',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false,
                mutation: {
                    tagName: 'mutation',
                    children: [],
                    proccode: 'move twice',
                    argumentids: '[]',
                    argumentnames: '[]',
                    argumentdefaults: '[]',
                    warp: 'false'
                }
            },
            after: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'call',
                inputs: {DX: [1, [4, '1']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            def: {
                opcode: 'procedures_definition',
                next: 'loop',
                parent: null,
                inputs: {custom_block: [1, 'proto']},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 300
            },
            proto: {
                opcode: 'procedures_prototype',
                next: null,
                parent: 'def',
                inputs: {},
                fields: {},
                shadow: true,
                topLevel: false,
                mutation: {
                    tagName: 'mutation',
                    children: [],
                    proccode: 'move twice',
                    argumentids: '[]',
                    argumentnames: '[]',
                    argumentdefaults: '[]',
                    warp: 'false'
                }
            },
            loop: {
                opcode: 'control_repeat',
                next: null,
                parent: 'def',
                inputs: {TIMES: [1, [4, '2']], SUBSTACK: [2, 'step']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            step: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'loop',
                inputs: {DX: [1, [4, '10']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '自定义积木：参数报告器把参数送进积木',
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'call',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            call: {
                opcode: 'procedures_call',
                next: null,
                parent: 'hat',
                inputs: {argA: [1, [4, '5']]},
                fields: {},
                shadow: false,
                topLevel: false,
                mutation: {
                    tagName: 'mutation',
                    children: [],
                    proccode: 'add %s',
                    argumentids: '["argA"]',
                    argumentnames: '["x"]',
                    argumentdefaults: '[""]',
                    warp: 'false'
                }
            },
            def: {
                opcode: 'procedures_definition',
                next: 'move',
                parent: null,
                inputs: {custom_block: [1, 'proto']},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 300
            },
            proto: {
                opcode: 'procedures_prototype',
                next: null,
                parent: 'def',
                inputs: {argA: [1, 'argShadow']},
                fields: {},
                shadow: true,
                topLevel: false,
                mutation: {
                    tagName: 'mutation',
                    children: [],
                    proccode: 'add %s',
                    argumentids: '["argA"]',
                    argumentnames: '["x"]',
                    argumentdefaults: '[""]',
                    warp: 'false'
                }
            },
            argShadow: {
                opcode: 'argument_reporter_string_number',
                next: null,
                parent: 'proto',
                inputs: {},
                fields: {VALUE: ['x', null]},
                shadow: true,
                topLevel: false
            },
            move: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'def',
                inputs: {DX: [3, 'argUse', [4, '0']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            argUse: {
                opcode: 'argument_reporter_string_number',
                next: null,
                parent: 'move',
                inputs: {},
                fields: {VALUE: ['x', null]},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: 'warp：不刷新屏幕的过程一拍跑完',
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'call',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            call: {
                opcode: 'procedures_call',
                next: 'after',
                parent: 'hat',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false,
                mutation: {
                    tagName: 'mutation',
                    children: [],
                    proccode: 'fast',
                    argumentids: '[]',
                    argumentnames: '[]',
                    argumentdefaults: '[]',
                    warp: 'true'
                }
            },
            after: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'call',
                inputs: {DX: [1, [4, '1']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            def: {
                opcode: 'procedures_definition',
                next: 'loop',
                parent: null,
                inputs: {custom_block: [1, 'proto']},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 300
            },
            proto: {
                opcode: 'procedures_prototype',
                next: null,
                parent: 'def',
                inputs: {},
                fields: {},
                shadow: true,
                topLevel: false,
                mutation: {
                    tagName: 'mutation',
                    children: [],
                    proccode: 'fast',
                    argumentids: '[]',
                    argumentnames: '[]',
                    argumentdefaults: '[]',
                    warp: 'true'
                }
            },
            loop: {
                opcode: 'control_repeat',
                next: null,
                parent: 'def',
                inputs: {TIMES: [1, [4, '3']], SUBSTACK: [2, 'step']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            step: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'loop',
                inputs: {DX: [1, [4, '10']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '边沿帽子：计时器超过 0.1 秒触发一次',
        blocks: {
            hat: {
                opcode: 'event_whengreaterthan',
                next: 'move',
                parent: null,
                inputs: {
                    WHENGREATERTHANMENU: [1, 'menu'],
                    VALUE: [1, [4, '0.1']]
                },
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            menu: {
                opcode: 'event_whengreaterthanmenu',
                next: null,
                parent: 'hat',
                inputs: {},
                fields: {WHENGREATERTHANMENU: ['TIMER', null]},
                shadow: true,
                topLevel: false
            },
            move: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'hat',
                inputs: {DX: [1, [4, '10']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '停止该角色的其他脚本：循环线程被终止',
        variables: {v1: ['计数', 0]},
        blocks: {
            hatA: {
                opcode: 'event_whenflagclicked',
                next: 'forever',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            forever: {
                opcode: 'control_forever',
                next: null,
                parent: 'hatA',
                inputs: {SUBSTACK: [2, 'inc']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            inc: {
                opcode: 'data_changevariableby',
                next: null,
                parent: 'forever',
                inputs: {VALUE: [1, [4, '1']]},
                fields: {VARIABLE: ['计数', 'v1']},
                shadow: false,
                topLevel: false
            },
            hatB: {
                opcode: 'event_whenflagclicked',
                next: 'wait',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 200
            },
            wait: {
                opcode: 'control_wait',
                next: 'stopOthers',
                parent: 'hatB',
                inputs: {DURATION: [1, [4, '0.1']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            stopOthers: {
                opcode: 'control_stop',
                next: 'after',
                parent: 'wait',
                inputs: {},
                fields: {STOP_OPTION: ['other scripts in sprite', null]},
                shadow: false,
                topLevel: false
            },
            after: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'stopOthers',
                inputs: {DX: [1, [4, '5']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '外观：隐藏/显示与造型切换',
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'hide',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            hide: {
                opcode: 'looks_hide',
                next: 'wait1',
                parent: 'hat',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false
            },
            wait1: {
                opcode: 'control_wait',
                next: 'show',
                parent: 'hide',
                inputs: {DURATION: [1, [4, '0.05']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            show: {
                opcode: 'looks_show',
                next: 'switch',
                parent: 'wait1',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false
            },
            switch: {
                opcode: 'looks_switchcostumeto',
                next: 'wait2',
                parent: 'show',
                inputs: {COSTUME: [1, 'costumeMenu']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            costumeMenu: {
                opcode: 'looks_costume',
                next: null,
                parent: 'switch',
                inputs: {},
                fields: {COSTUME: ['2', null]},
                shadow: true,
                topLevel: false
            },
            wait2: {
                opcode: 'control_wait',
                next: 'next',
                parent: 'switch',
                inputs: {DURATION: [1, [4, '0.05']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            next: {
                opcode: 'looks_nextcostume',
                next: null,
                parent: 'wait2',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '运动：滑行按时间插值',
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'glide',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            glide: {
                opcode: 'motion_glidesecstoxy',
                next: 'after',
                parent: 'hat',
                inputs: {
                    SECS: [1, [4, '0.1']],
                    X: [1, [4, '100']],
                    Y: [1, [4, '50']]
                },
                fields: {},
                shadow: false,
                topLevel: false
            },
            after: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'glide',
                inputs: {DX: [1, [4, '1']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '侦测：鼠标 / 按键 / 到目标的距离（无头）',
        variables: {a: ['a', 0], b: ['b', 0], c: ['c', ''], d: ['d', ''], e: ['e', 0]},
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'setX',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            setX: {
                opcode: 'data_setvariableto',
                next: 'setY',
                parent: 'hat',
                inputs: {VALUE: [3, 'mouseX']},
                fields: {VARIABLE: ['a', 'a']},
                shadow: false,
                topLevel: false
            },
            mouseX: {
                opcode: 'sensing_mousex',
                next: null,
                parent: 'setX',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false
            },
            setY: {
                opcode: 'data_setvariableto',
                next: 'setDown',
                parent: 'setX',
                inputs: {VALUE: [3, 'mouseY']},
                fields: {VARIABLE: ['b', 'b']},
                shadow: false,
                topLevel: false
            },
            mouseY: {
                opcode: 'sensing_mousey',
                next: null,
                parent: 'setY',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false
            },
            setDown: {
                opcode: 'data_setvariableto',
                next: 'setKey',
                parent: 'setY',
                inputs: {VALUE: [3, 'down']},
                fields: {VARIABLE: ['c', 'c']},
                shadow: false,
                topLevel: false
            },
            down: {
                opcode: 'sensing_mousedown',
                next: null,
                parent: 'setDown',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false
            },
            setKey: {
                opcode: 'data_setvariableto',
                next: 'setDist',
                parent: 'setDown',
                inputs: {VALUE: [3, 'key']},
                fields: {VARIABLE: ['d', 'd']},
                shadow: false,
                topLevel: false
            },
            key: {
                opcode: 'sensing_keypressed',
                next: null,
                parent: 'setKey',
                inputs: {KEY_OPTION: [1, 'keyMenu']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            keyMenu: {
                opcode: 'sensing_keyoptions',
                next: null,
                parent: 'key',
                inputs: {},
                fields: {KEY_OPTION: ['space', null]},
                shadow: true,
                topLevel: false
            },
            setDist: {
                opcode: 'data_setvariableto',
                next: null,
                parent: 'setKey',
                inputs: {VALUE: [3, 'dist']},
                fields: {VARIABLE: ['e', 'e']},
                shadow: false,
                topLevel: false
            },
            dist: {
                opcode: 'sensing_distanceto',
                next: null,
                parent: 'setDist',
                inputs: {DISTANCETOMENU: [1, 'distMenu']},
                fields: {},
                shadow: false,
                topLevel: false
            },
            distMenu: {
                opcode: 'sensing_distancetomenu',
                next: null,
                parent: 'dist',
                inputs: {},
                fields: {DISTANCETOMENU: ['_mouse_', null]},
                shadow: true,
                topLevel: false
            }
        }
    },
    {
        name: '外观：图形效果与 clamp',
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'setGhost',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            setGhost: {
                opcode: 'looks_seteffectto',
                next: 'changeGhost',
                parent: 'hat',
                inputs: {EFFECT: [1, [10, 'ghost']], VALUE: [1, [4, '50']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            changeGhost: {
                opcode: 'looks_changeeffectby',
                next: 'setBright',
                parent: 'setGhost',
                inputs: {EFFECT: [1, [10, 'ghost']], CHANGE: [1, [4, '200']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            setBright: {
                opcode: 'looks_seteffectto',
                next: 'clear',
                parent: 'changeGhost',
                inputs: {EFFECT: [1, [10, 'brightness']], VALUE: [1, [4, '-500']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            clear: {
                opcode: 'looks_cleargraphiceffects',
                next: null,
                parent: 'setBright',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '运动：旋转风格只影响绘制',
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'style',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            style: {
                opcode: 'motion_setrotationstyle',
                next: 'turn',
                parent: 'hat',
                inputs: {},
                fields: {STYLE: ['left-right', null]},
                shadow: false,
                topLevel: false
            },
            turn: {
                opcode: 'motion_turnright',
                next: 'style2',
                parent: 'style',
                inputs: {DEGREES: [1, [4, '180']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            style2: {
                opcode: 'motion_setrotationstyle',
                next: 'style3',
                parent: 'turn',
                inputs: {},
                fields: {STYLE: ["don't rotate", null]},
                shadow: false,
                topLevel: false
            },
            style3: {
                opcode: 'motion_setrotationstyle',
                next: 'style4',
                parent: 'style2',
                inputs: {},
                fields: {STYLE: ['all around', null]},
                shadow: false,
                topLevel: false
            },
            style4: {
                opcode: 'motion_setrotationstyle',
                next: null,
                parent: 'style3',
                inputs: {},
                fields: {STYLE: ['bogus', null]},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '外观：造型编号与造型名',
        variables: {cn: ['cn', ''], num: ['num', 0]},
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'next',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            next: {
                opcode: 'looks_nextcostume',
                next: 'setName',
                parent: 'hat',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false
            },
            setName: {
                opcode: 'data_setvariableto',
                next: 'setNum',
                parent: 'next',
                inputs: {VALUE: [3, 'nameRep']},
                fields: {VARIABLE: ['cn', 'cn']},
                shadow: false,
                topLevel: false
            },
            nameRep: {
                opcode: 'looks_costumenumbername',
                next: null,
                parent: 'setName',
                inputs: {},
                fields: {NUMBER_NAME: ['name', null]},
                shadow: false,
                topLevel: false
            },
            setNum: {
                opcode: 'data_setvariableto',
                next: null,
                parent: 'setName',
                inputs: {VALUE: [3, 'numRep']},
                fields: {VARIABLE: ['num', 'num']},
                shadow: false,
                topLevel: false
            },
            numRep: {
                opcode: 'looks_costumenumbername',
                next: null,
                parent: 'setNum',
                inputs: {},
                fields: {NUMBER_NAME: ['number', null]},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '画笔：落笔/粗细/颜色参数（含 clamp 与环绕）',
        extensions: ['pen'],
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'down',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            down: {
                opcode: 'pen_penDown',
                next: 'size',
                parent: 'hat',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false
            },
            size: {
                opcode: 'pen_setPenSizeTo',
                next: 'grow',
                parent: 'down',
                inputs: {SIZE: [1, [4, '5']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            grow: {
                opcode: 'pen_changePenSizeBy',
                next: 'hue',
                parent: 'size',
                inputs: {SIZE: [1, [4, '2000']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            hue: {
                opcode: 'pen_setPenColorParamTo',
                next: 'sat',
                parent: 'grow',
                inputs: {VALUE: [1, [4, '150']]},
                fields: {COLOR_PARAM: ['color', null]},
                shadow: false,
                topLevel: false
            },
            sat: {
                opcode: 'pen_changePenColorParamBy',
                next: 'alpha',
                parent: 'hue',
                inputs: {VALUE: [1, [4, '-200']]},
                fields: {COLOR_PARAM: ['saturation', null]},
                shadow: false,
                topLevel: false
            },
            alpha: {
                opcode: 'pen_setPenColorParamTo',
                next: 'up',
                parent: 'sat',
                inputs: {VALUE: [1, [4, '30']]},
                fields: {COLOR_PARAM: ['transparency', null]},
                shadow: false,
                topLevel: false
            },
            up: {
                opcode: 'pen_penUp',
                next: null,
                parent: 'alpha',
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '侦测：询问并等待（无头一直等）',
        variables: {q: ['q', ''], after: ['after', '']},
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'setQ',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            setQ: {
                opcode: 'data_setvariableto',
                next: 'ask',
                parent: 'hat',
                inputs: {VALUE: [1, [10, 'asked']]},
                fields: {VARIABLE: ['q', 'q']},
                shadow: false,
                topLevel: false
            },
            ask: {
                opcode: 'sensing_askandwait',
                next: 'setAfter',
                parent: 'setQ',
                inputs: {QUESTION: [1, [10, '名字？']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            setAfter: {
                opcode: 'data_setvariableto',
                next: null,
                parent: 'ask',
                inputs: {VALUE: [1, [10, 'done']]},
                fields: {VARIABLE: ['after', 'after']},
                shadow: false,
                topLevel: false
            }
        }
    },
    {
        name: '停止全部：后面的积木不执行',
        blocks: {
            hat: {
                opcode: 'event_whenflagclicked',
                next: 'first',
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            },
            first: {
                opcode: 'motion_changexby',
                next: 'stop',
                parent: 'hat',
                inputs: {DX: [1, [4, '1']]},
                fields: {},
                shadow: false,
                topLevel: false
            },
            stop: {
                opcode: 'control_stop',
                next: 'after',
                parent: 'first',
                inputs: {},
                fields: {STOP_OPTION: ['all', null]},
                shadow: false,
                topLevel: false
            },
            after: {
                opcode: 'motion_changexby',
                next: null,
                parent: 'stop',
                inputs: {DX: [1, [4, '999']]},
                fields: {},
                shadow: false,
                topLevel: false
            }
        }
    }
];

// 在 default.sb3 的角色上注入用例脚本。
const patchedProject = async (testCase: DiffCase): Promise<Record<string, unknown>> => {
    const raw: Buffer = readFileSync(join(CORPUS_DIR, 'default.sb3'));
    const bytes: ArrayBuffer = raw.buffer.slice(
        raw.byteOffset,
        raw.byteOffset + raw.byteLength
    ) as ArrayBuffer;
    const staged = await sb3ToTess(bytes, 'default.sb3', 'diff');
    const project = JSON.parse(JSON.stringify(staged.project)) as {
        targets: Array<Record<string, unknown>>;
    };
    const stage = project.targets.find(target => target['isStage'] === true);
    const sprite = project.targets.find(target => target['isStage'] !== true);
    assert.ok(stage, 'default.sb3 应当有舞台');
    assert.ok(sprite, 'default.sb3 应当有角色');
    sprite['x'] = 0;
    sprite['y'] = 0;
    sprite['direction'] = 90;
    sprite['size'] = 100;
    sprite['visible'] = true;
    sprite['blocks'] = testCase.blocks;
    if (testCase.variables !== undefined) {
        sprite['variables'] = testCase.variables;
    }
    if (testCase.lists !== undefined) {
        sprite['lists'] = testCase.lists;
    }
    if (testCase.broadcasts !== undefined) {
        stage['broadcasts'] = testCase.broadcasts;
    }
    if (testCase.stageVariables !== undefined) {
        stage['variables'] = testCase.stageVariables;
    }
    if (testCase.extensions !== undefined) {
        (project as {extensions?: string[]}).extensions = testCase.extensions;
    }
    return project;
};

export {CASES, patchedProject};
export type {DiffCase};
