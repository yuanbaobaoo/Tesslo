//! 值语义：`Cast`、数值格式化与比较。

pub mod cast;

pub use cast::{ListIndex, Value, compare, number_to_string, parse_js_number, to_list_index};
