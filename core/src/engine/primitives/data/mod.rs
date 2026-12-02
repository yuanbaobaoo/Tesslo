//! 数据与运算原语：对应 `scratch3_data.js` 与 `scratch3_operators.js`。

pub(crate) use crate::engine::model::target::Target;
pub(crate) use crate::engine::primitives::{Args, Flags};
pub(crate) use crate::engine::value::cast::ListIndex;
pub(crate) use crate::engine::value::{Value, compare, to_list_index};

mod part1;
mod part2;
pub use part1::*;

pub use part2::*;
