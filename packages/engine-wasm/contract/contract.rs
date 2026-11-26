// Generated from model/bundles.ecore by tools/gen-contract.ts (prototype ~/dev2/ddsr-bundles), copied
// into ddsr-flow; the source of truth is packages/flow-model/model/bundles.ecore (test
// packages/engine-wasm/test/contract.test.ts compares the functions). Do not edit.
// Context contract for bundles in Rust (wasm32-unknown-unknown, no_std). Include it with
// `#[path = "<path to>/packages/engine-wasm/contract/contract.rs"] mod contract;`. A string is (pointer, length), UTF-8.
#![allow(dead_code)]

pub const CONTEXT_SERVICE: &str = "flow.bundles.Context";

pub mod raw {
    #[link(wasm_import_module = "ctx")]
    unsafe extern "C" {
        /// Sends the current token on a port of the element; payload empty = unchanged.
        /// permission: engine:emit
        pub fn emit(port_ptr: *const u8, port_len: usize, payload_ptr: *const u8, payload_len: usize);
        /// Starts a new token from outside (no origin).
        /// permission: engine:outside
        pub fn outside(payload_ptr: *const u8, payload_len: usize);
        /// A log line (level 0 debug, 1 info, 2 warn, 3 error).
        /// permission: log
        pub fn log(level: i32, message_ptr: *const u8, message_len: usize);
        /// Calls an operation of a DDSR service (target = provider/contract). Result 0 = done, -1 = refused (no grant), -2 = failed.
        /// permission: ddsr:invoke:{target}
        pub fn invoke(target_ptr: *const u8, target_len: usize, operation_ptr: *const u8, operation_len: usize, args_ptr: *const u8, args_len: usize) -> i32;
        /// A number from the payload of the current token (dotted path); NaN if missing.
        /// permission: (none)
        pub fn number(path_ptr: *const u8, path_len: usize) -> f64;
        /// A number from the attributes of the element (dotted path); NaN if missing.
        /// permission: (none)
        pub fn config(path_ptr: *const u8, path_len: usize) -> f64;
    }
}

/// Sends the current token on a port of the element; payload empty = unchanged.
pub fn emit(port: &str, payload: &str) {
    unsafe { raw::emit(port.as_ptr(), port.len(), payload.as_ptr(), payload.len()) }
}

/// Starts a new token from outside (no origin).
pub fn outside(payload: &str) {
    unsafe { raw::outside(payload.as_ptr(), payload.len()) }
}

/// A log line (level 0 debug, 1 info, 2 warn, 3 error).
pub fn log(level: i32, message: &str) {
    unsafe { raw::log(level, message.as_ptr(), message.len()) }
}

/// Calls an operation of a DDSR service (target = provider/contract). Result 0 = done, -1 = refused (no grant), -2 = failed.
pub fn invoke(target: &str, operation: &str, args: &str) -> i32 {
    unsafe { raw::invoke(target.as_ptr(), target.len(), operation.as_ptr(), operation.len(), args.as_ptr(), args.len()) }
}

/// A number from the payload of the current token (dotted path); NaN if missing.
pub fn number(path: &str) -> f64 {
    unsafe { raw::number(path.as_ptr(), path.len()) }
}

/// A number from the attributes of the element (dotted path); NaN if missing.
pub fn config(path: &str) -> f64 {
    unsafe { raw::config(path.as_ptr(), path.len()) }
}
