#![cfg(target_family = "wasm")]

use std::cell::RefCell;

use crate::DemoError;

#[derive(Default)]
struct Desk {
    input: Vec<u8>,
    walls: Vec<u8>,
    text: Vec<u8>,
    replay: Vec<u8>,
}

thread_local! {
    static DESK: RefCell<Desk> = RefCell::default();
}

fn fail(desk: &mut Desk, error: DemoError) -> i32 {
    let answer = serde_json::json!({ "code": error.code(), "message": error.to_string() });
    desk.text = answer.to_string().into_bytes();
    0
}

#[unsafe(no_mangle)]
pub extern "C" fn demo_input(length: usize) -> *mut u8 {
    DESK.with_borrow_mut(|desk| {
        desk.input = vec![0; length];
        desk.input.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn demo_walls(length: usize) -> *mut u8 {
    DESK.with_borrow_mut(|desk| {
        desk.walls = vec![0; length];
        desk.walls.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn demo_open() -> i32 {
    DESK.with_borrow_mut(
        |desk| match crate::unpack(std::mem::take(&mut desk.input)) {
            Ok(demo) => {
                desk.text = crate::map_of(&demo).unwrap_or_default().into_bytes();
                desk.input = demo;
                1
            }
            Err(error) => fail(desk, error),
        },
    )
}

#[unsafe(no_mangle)]
pub extern "C" fn demo_read() -> i32 {
    DESK.with_borrow_mut(|desk| {
        let walls = (!desk.walls.is_empty()).then_some(&desk.walls[..]);
        match crate::read(&desk.input, walls) {
            Ok(demo) => {
                desk.text = serde_json::to_vec(&demo.report).unwrap_or_default();
                desk.replay = demo.replay;
                1
            }
            Err(error) => fail(desk, error),
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn demo_text() -> *const u8 {
    DESK.with_borrow(|desk| desk.text.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn demo_text_length() -> usize {
    DESK.with_borrow(|desk| desk.text.len())
}

#[unsafe(no_mangle)]
pub extern "C" fn demo_replay() -> *const u8 {
    DESK.with_borrow(|desk| desk.replay.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn demo_replay_length() -> usize {
    DESK.with_borrow(|desk| desk.replay.len())
}
