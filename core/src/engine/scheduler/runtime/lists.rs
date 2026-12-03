//! 列表运行期读写：监视器行内热改与脚本 opcode 共用同一份列表存储。
//!
//! 这里不做任何存储拷贝：每次读写都落到 `Target.lists` / `Globals.lists`，
//! 与 `data_itemoflist` 等原语走同一条 `with_list_mut` 入口，改完即置脏，
//! 帧协议下一拍就会把新内容带给宿主；正在运行的线程下一次求值也能读到。

use std::rc::Rc;

use super::Runtime;
use crate::engine::primitives::data::{list_values, with_list_mut};
use crate::engine::value::{ListIndex, Value, to_list_index};

/// 列表热改失败原因。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ListEditError {
    /// 没有该 ID 的列表（本地与全局都没有）。
    Missing,
    /// 下标越界、为 0/负数或不可解析。
    InvalidIndex,
}

impl Runtime {
    /// 读列表长度。
    ///
    /// @param id - 列表 ID。
    /// @returns 长度；列表不存在为 `Missing`。
    pub fn list_length(&self, id: &str) -> Result<usize, ListEditError> {
        self.list_snapshot(id)
            .map(|values| values.len())
            .ok_or(ListEditError::Missing)
    }

    /// 读列表全部条目（快照；停止/保存时整表回写工程用）。
    ///
    /// @param id - 列表 ID。
    /// @returns 元素副本；列表不存在为 `Missing`。
    pub fn list_items(&self, id: &str) -> Result<Vec<Value>, ListEditError> {
        self.list_snapshot(id).ok_or(ListEditError::Missing)
    }

    /// 读第 N 项（1 基，与 `data_itemoflist` 的索引语义一致）。
    ///
    /// @param id - 列表 ID。
    /// @param index - 1 基下标；小数按官方 `Cast.toListIndex` 向下取整。
    /// @returns 元素值；列表不存在或下标非法时给出对应错误。
    pub fn list_item(&self, id: &str, index: f64) -> Result<Value, ListEditError> {
        let values = self.list_snapshot(id).ok_or(ListEditError::Missing)?;
        match to_list_index(&Value::Num(index), values.len(), false) {
            ListIndex::Valid(position) => Ok(values[position - 1].clone()),
            _ => Err(ListEditError::InvalidIndex),
        }
    }

    /// 写第 N 项（1 基）。
    ///
    /// 值按文本原样存为字符串：与 sb3 列表监视器一致（`setVariableValue`
    /// 直接把输入字符串写进列表），数值语义由 `Value::to_number` 在取用侧
    /// 处理。
    ///
    /// @param id - 列表 ID。
    /// @param index - 1 基下标。
    /// @param value - 新文本。
    pub fn set_list_item(
        &mut self,
        id: &str,
        index: f64,
        value: &str,
    ) -> Result<(), ListEditError> {
        self.edit_list(id, |values| {
            match to_list_index(&Value::Num(index), values.len(), false) {
                ListIndex::Valid(position) => {
                    values[position - 1] = Value::str(value);
                    Ok(())
                }
                _ => Err(ListEditError::InvalidIndex),
            }
        })
        .unwrap_or(Err(ListEditError::Missing))
    }

    /// 删除第 N 项（1 基）。数字索引不支持 `all`，与监视器删除按钮一致。
    ///
    /// @param id - 列表 ID。
    /// @param index - 1 基下标。
    pub fn delete_list_item(&mut self, id: &str, index: f64) -> Result<(), ListEditError> {
        self.edit_list(id, |values| {
            match to_list_index(&Value::Num(index), values.len(), false) {
                ListIndex::Valid(position) => {
                    values.remove(position - 1);
                    Ok(())
                }
                _ => Err(ListEditError::InvalidIndex),
            }
        })
        .unwrap_or(Err(ListEditError::Missing))
    }

    /// 插入到第 N 位（1 基）；`N = 长度 + 1` 表示追加，与 `data_insertatlist` 一致。
    ///
    /// @param id - 列表 ID。
    /// @param index - 1 基插入位置。
    /// @param value - 新文本。
    pub fn insert_list_item(
        &mut self,
        id: &str,
        index: f64,
        value: &str,
    ) -> Result<(), ListEditError> {
        self.edit_list(id, |values| {
            // 官方按"现有长度 + 1"校验，因此允许插到末尾之后。
            match to_list_index(&Value::Num(index), values.len() + 1, false) {
                ListIndex::Valid(position) => {
                    values.insert(position - 1, Value::str(value));
                    Ok(())
                }
                _ => Err(ListEditError::InvalidIndex),
            }
        })
        .unwrap_or(Err(ListEditError::Missing))
    }

    /// 读列表快照（本地优先，再全局）。
    ///
    /// @param id - 列表 ID。
    /// @returns 元素副本；不存在为 `None`。
    fn list_snapshot(&self, id: &str) -> Option<Vec<Value>> {
        self.targets
            .iter()
            .find_map(|target| list_values(target, id))
    }

    /// 对本地或全局列表执行一次改动；取到即置脏（帧协议据此发增量）。
    ///
    /// @param id - 列表 ID。
    /// @param action - 拿到元素数组后的操作。
    /// @returns 找到列表时为操作结果；找不到为 `None`。
    fn edit_list<R>(&mut self, id: &str, action: impl FnOnce(&mut Vec<Value>) -> R) -> Option<R> {
        let mut result: Option<R> = None;
        let found = self.with_list(id, |values| {
            result = Some(action(values));
        });
        if found { result } else { None }
    }

    /// 在本地或全局列表上执行一次原地改动。
    ///
    /// @param id - 列表 ID。
    /// @param action - 拿到元素数组后的操作。
    /// @returns 找到列表时为 true。
    fn with_list(&mut self, id: &str, action: impl FnOnce(&mut Vec<Value>)) -> bool {
        if let Some(index) = self
            .targets
            .iter()
            .position(|target| target.get_list(id).is_some())
        {
            with_list_mut(&mut self.targets[index], id, action);
            return true;
        }
        // 全局列表挂在舞台（`globals` 是各目标共享的同一张表）。
        let globals = self
            .targets
            .first()
            .map(|target| Rc::clone(&target.globals));
        let Some(globals) = globals else {
            return false;
        };
        let Ok(mut guard) = globals.try_borrow_mut() else {
            return false;
        };
        match guard.get_list_mut(id) {
            Some(list) => {
                action(&mut list.value);
                true
            }
            None => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::model::project::Project;
    use crate::engine::scheduler::OnePassClock;
    use crate::engine::value::compare;

    /// 全局列表 `g1` + 角色本地列表 `l1`，舞台上放一个读列表的变量 `out`。
    const PROJECT: &str = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage",
             "variables": {"out": ["输出", ""]},
             "lists": {"g1": ["清单", ["甲", "乙"]]},
             "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "variables": {}, "lists": {"l1": ["本地", ["x"]]},
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "wait",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "wait": {"opcode": "control_wait", "next": "set", "parent": "hat",
                         "inputs": {"DURATION": [1, [4, "1"]]}, "fields": {}},
               "set": {"opcode": "data_setvariableto", "next": null, "parent": "wait",
                        "inputs": {"VALUE": [3, "item", [10, ""]]},
                        "fields": {"VARIABLE": ["输出", "out"]}},
               "item": {"opcode": "data_itemoflist", "next": null, "parent": "set",
                         "inputs": {"INDEX": [1, [4, "1"]]},
                         "fields": {"LIST": ["清单", "g1"]}}
             }}
          ]
        }"#;

    /// 构造夹具运行时。
    ///
    /// @returns 运行时。
    fn runtime() -> Runtime {
        let project = Project::from_json_str(PROJECT).expect("项目应当可解析");
        Runtime::new(project, false, Box::new(OnePassClock::default()))
    }

    /// 读舞台全局变量。
    ///
    /// @param runtime - 运行时。
    /// @param id - 变量 ID。
    /// @returns 变量值。
    fn variable(runtime: &Runtime, id: &str) -> Value {
        runtime
            .target("stage")
            .and_then(|target| target.lookup_variable(id))
            .expect("变量存在")
    }

    #[test]
    fn hot_edit_is_visible_to_a_waiting_thread() {
        let mut runtime = runtime();
        runtime.green_flag();
        let step = runtime.step_time_ms;
        // 线程进入等待：此刻还没读到列表。
        runtime.set_now(0.0);
        runtime.tick();
        runtime
            .set_list_item("g1", 1.0, "新值")
            .expect("运行中热改应当成功");
        // 等过 1 秒，脚本醒来读第 1 项。
        for tick in 1..=70 {
            runtime.set_now(tick as f64 * step);
            runtime.tick();
        }
        assert_eq!(
            variable(&runtime, "out"),
            Value::str("新值"),
            "运行中的线程应读到热改后的值"
        );
    }

    #[test]
    fn set_item_is_one_based_and_floors_fractional_index() {
        let mut runtime = runtime();
        runtime
            .set_list_item("g1", 2.0, "乙改")
            .expect("写入第 2 项");
        assert_eq!(
            runtime.list_item("g1", 1.0).expect("第 1 项"),
            Value::str("甲")
        );
        assert_eq!(
            runtime.list_item("g1", 2.9).expect("2.9 向下取整为 2"),
            Value::str("乙改")
        );
    }

    #[test]
    fn out_of_range_and_negative_index_report_error_without_panic() {
        let mut runtime = runtime();
        assert_eq!(
            runtime.set_list_item("g1", 0.0, "零"),
            Err(ListEditError::InvalidIndex)
        );
        assert_eq!(
            runtime.set_list_item("g1", -1.0, "负"),
            Err(ListEditError::InvalidIndex)
        );
        assert_eq!(
            runtime.set_list_item("g1", 3.0, "越界"),
            Err(ListEditError::InvalidIndex)
        );
        assert_eq!(
            runtime.list_item("g1", 3.0),
            Err(ListEditError::InvalidIndex)
        );
        assert_eq!(
            runtime.set_list_item("不存在", 1.0, "x"),
            Err(ListEditError::Missing)
        );
        // 越界写入不得改动列表。
        assert_eq!(runtime.list_length("g1"), Ok(2));
        assert_eq!(
            runtime.list_item("g1", 1.0).expect("第 1 项"),
            Value::str("甲")
        );
    }

    #[test]
    fn delete_and_insert_keep_length_and_order() {
        let mut runtime = runtime();
        runtime.delete_list_item("g1", 1.0).expect("删第 1 项");
        assert_eq!(runtime.list_length("g1"), Ok(1));
        assert_eq!(
            runtime.list_item("g1", 1.0).expect("剩下的第 1 项"),
            Value::str("乙")
        );

        // 插到末尾之后 = 追加（官方按长度 + 1 校验）。
        runtime
            .insert_list_item("g1", 2.0, "丙")
            .expect("追加到末尾");
        assert_eq!(runtime.list_length("g1"), Ok(2));
        assert_eq!(
            runtime.list_item("g1", 2.0).expect("第 2 项"),
            Value::str("丙")
        );

        // 超出 长度 + 1 的插入位置应报错。
        assert_eq!(
            runtime.insert_list_item("g1", 4.0, "远"),
            Err(ListEditError::InvalidIndex)
        );
        assert_eq!(runtime.list_length("g1"), Ok(2));
    }

    #[test]
    fn local_and_global_lists_are_both_editable() {
        let mut runtime = runtime();
        runtime
            .set_list_item("l1", 1.0, "改本地")
            .expect("本地列表");
        assert_eq!(
            runtime.list_item("l1", 1.0).expect("本地第 1 项"),
            Value::str("改本地")
        );
        runtime
            .set_list_item("g1", 1.0, "改全局")
            .expect("全局列表");
        assert_eq!(
            runtime.list_item("g1", 1.0).expect("全局第 1 项"),
            Value::str("改全局")
        );
    }

    #[test]
    fn list_items_snapshot_copies_current_values() {
        let mut runtime = runtime();
        assert_eq!(
            runtime.list_items("g1").expect("快照"),
            vec![Value::str("甲"), Value::str("乙")]
        );
        runtime.set_list_item("g1", 2.0, "乙改").expect("写入");
        assert_eq!(
            runtime.list_items("g1").expect("快照"),
            vec![Value::str("甲"), Value::str("乙改")]
        );
        assert_eq!(runtime.list_items("不存在"), Err(ListEditError::Missing));
    }

    #[test]
    fn string_values_keep_text_and_cast_like_scratch() {
        let mut runtime = runtime();
        runtime.set_list_item("g1", 1.0, "42").expect("数字文本");
        runtime.set_list_item("g1", 2.0, "abc").expect("非数字文本");
        let first = runtime.list_item("g1", 1.0).expect("第 1 项");
        let second = runtime.list_item("g1", 2.0).expect("第 2 项");
        // 监视器提交的是文本，原样保存（sb3 语义）；数值取用时按 Scratch 转换。
        assert_eq!(first, Value::str("42"));
        assert_eq!(second, Value::str("abc"));
        assert_eq!(first.to_number(), 42.0);
        // 非数字文本转数字得到 NaN，比较时退回大小写不敏感字符串比较。
        assert!(second.to_number().is_nan());
        assert_ne!(compare(&second, &Value::Num(0.0)), 0.0);
    }

    #[test]
    fn edit_marks_list_dirty_for_incremental_frames() {
        let mut runtime = runtime();
        // 先清掉加载时的脏标记，模拟"上一帧已发出"。
        if let Some(target) = runtime.target_mut("stage")
            && let Some(list) = target.get_list_mut("g1")
        {
            list.dirty = false;
        }
        runtime.set_list_item("g1", 1.0, "脏").expect("写入");
        let globals = Rc::clone(&runtime.target("stage").expect("舞台").globals);
        assert!(globals.borrow().get_list("g1").expect("列表").dirty);
    }
}
