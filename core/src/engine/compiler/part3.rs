//! 由 `mod.rs` 拆分出来。

use super::*;

/// 取分支输入指向的积木 ID。
pub fn input_block_id(block: &Block, name: &str) -> Option<String> {
    match block.inputs.get(name) {
        Some(Input::Block(id)) => Some(id.clone()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::model::blocks::Mutation;
    use std::collections::HashMap;

    fn block(opcode: &str, next: Option<&str>, inputs: Vec<(&str, Input)>) -> Block {
        let mut map = HashMap::new();
        for (name, input) in inputs {
            map.insert(name.to_string(), input);
        }
        Block {
            opcode: opcode.to_string(),
            next: next.map(str::to_string),
            inputs: map,
            fields: HashMap::new(),
            top_level: false,
            shadow: false,
            mutation: None,
        }
    }

    fn target() -> Target {
        Target::new("s", "Sprite1", false)
    }

    #[test]
    fn compiles_move_then_end() {
        let mut target = target();
        target.blocks.insert(
            "hat".to_string(),
            Block {
                opcode: "event_whenflagclicked".to_string(),
                next: Some("move".to_string()),
                inputs: HashMap::new(),
                fields: HashMap::new(),
                top_level: true,
                shadow: false,
                mutation: None,
            },
        );
        target.blocks.insert(
            "move".to_string(),
            block(
                "motion_movesteps",
                None,
                vec![("STEPS", Input::Lit(Value::Num(10.0)))],
            ),
        );
        let program = compile(&target);
        assert_eq!(program.entries.len(), 1);
        assert_eq!(program.entries[0].hat_opcode, "event_whenflagclicked");
        assert!(matches!(program.code[0], Instr::Call { .. }));
        assert!(matches!(program.code[1], Instr::End));
    }

    #[test]
    fn repeat_emits_begin_check_yield_jump() {
        let mut target = target();
        target.blocks.insert(
            "hat".to_string(),
            Block {
                opcode: "event_whenflagclicked".to_string(),
                next: Some("repeat".to_string()),
                inputs: HashMap::new(),
                fields: HashMap::new(),
                top_level: true,
                shadow: false,
                mutation: None,
            },
        );
        target.blocks.insert(
            "repeat".to_string(),
            block(
                "control_repeat",
                None,
                vec![
                    ("TIMES", Input::Lit(Value::Num(3.0))),
                    ("SUBSTACK", Input::Block("move".to_string())),
                ],
            ),
        );
        target.blocks.insert(
            "move".to_string(),
            block(
                "motion_movesteps",
                None,
                vec![("STEPS", Input::Lit(Value::Num(1.0)))],
            ),
        );
        let program = compile(&target);
        let code = &program.code;
        assert!(matches!(code[0], Instr::RepeatBegin { .. }));
        assert!(matches!(code[1], Instr::RepeatCheck { .. }));
        assert!(matches!(code[2], Instr::Call { .. }));
        assert!(matches!(code[3], Instr::Yield));
        assert!(matches!(code[4], Instr::Jump(1)));
    }

    #[test]
    fn compiles_procedure_definition_and_call() {
        let mut target = target();
        target.blocks.insert(
            "hat".to_string(),
            Block {
                opcode: "event_whenflagclicked".to_string(),
                next: Some("call".to_string()),
                inputs: HashMap::new(),
                fields: HashMap::new(),
                top_level: true,
                shadow: false,
                mutation: None,
            },
        );
        let mut call = block(
            "procedures_call",
            None,
            vec![("arg1", Input::Lit(Value::Num(5.0)))],
        );
        call.mutation = Some(Mutation {
            proccode: "do %s".to_string(),
            argument_ids: vec!["arg1".to_string()],
            argument_names: vec!["x".to_string()],
            warp: true,
        });
        target.blocks.insert("call".to_string(), call);

        let mut definition = block(
            "procedures_definition",
            Some("move"),
            vec![("custom_block", Input::Block("proto".to_string()))],
        );
        definition.top_level = true;
        target.blocks.insert("definition".to_string(), definition);
        let mut prototype = block("procedures_prototype", None, vec![]);
        prototype.mutation = Some(Mutation {
            proccode: "do %s".to_string(),
            argument_ids: vec!["arg1".to_string()],
            argument_names: vec!["x".to_string()],
            warp: true,
        });
        target.blocks.insert("proto".to_string(), prototype);
        target.blocks.insert(
            "move".to_string(),
            block(
                "motion_movesteps",
                None,
                vec![("STEPS", Input::Lit(Value::Num(1.0)))],
            ),
        );

        let program = compile(&target);
        assert!(program.routines.contains_key("do %s"));
        let routine = program.routines.get("do %s").expect("过程");
        assert!(routine.warp);
        assert!(matches!(
            program.code[0],
            Instr::CallProcedure { ref proccode, .. } if proccode == "do %s"
        ));
        assert!(matches!(program.code[routine.start + 1], Instr::Return));
    }
}
