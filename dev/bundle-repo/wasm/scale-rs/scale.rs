// Element handler "scale" in Rust (no_std, wasm32-unknown-unknown): reads payload.value from the
// token and the attribute "factor" of the element (default 2), emits {"value": value * factor} on
// port "out" and writes a log line. Not a number → log (warn) and port "error".
// The host functions come from packages/engine-wasm/contract/contract.rs (the Context contract of
// packages/flow-model/model/bundles.ecore). Copied from the prototype ~/dev2/ddsr-bundles.
// Built by packages/bundle-tools/lib/publish-wasm.mjs with `rustc +stable --target wasm32-unknown-unknown`.
#![no_std]

#[path = "../../../../packages/engine-wasm/contract/contract.rs"]
mod contract;

use core::fmt::Write;
use core::ptr::addr_of_mut;

const HEAP_SIZE: usize = 16 * 1024;
static mut HEAP: [u8; HEAP_SIZE] = [0; HEAP_SIZE];
static mut TOP: usize = 0;

/// The host copies element and token (EMF-JSON) here before execute. Too large → an address
/// outside the memory, the host refuses the input.
#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    unsafe {
        let top = TOP;
        if n > HEAP_SIZE - top {
            return usize::MAX as *mut u8;
        }
        TOP = top + n;
        (addr_of_mut!(HEAP) as *mut u8).add(top)
    }
}

#[no_mangle]
pub extern "C" fn reset() {
    unsafe { TOP = 0 }
}

/// Small text buffer for core::fmt (no allocator in no_std).
struct Text {
    buf: [u8; 256],
    len: usize,
}

impl Text {
    fn new() -> Self { Text { buf: [0; 256], len: 0 } }
    fn as_str(&self) -> &str { core::str::from_utf8(&self.buf[..self.len]).unwrap_or("") }
}

impl Write for Text {
    fn write_str(&mut self, s: &str) -> core::fmt::Result {
        let b = s.as_bytes();
        if self.len + b.len() > self.buf.len() { return Err(core::fmt::Error); }
        self.buf[self.len..self.len + b.len()].copy_from_slice(b);
        self.len += b.len();
        Ok(())
    }
}

/// execute(element, token) of flow.bundles.ElementHandler; 0 = done.
#[no_mangle]
pub extern "C" fn execute(_ep: *const u8, _el: usize, _tp: *const u8, _tl: usize) -> i32 {
    let value = contract::number("value");
    if value.is_nan() {
        contract::log(2, "scale: payload.value is not a number");
        contract::emit("error", "");
        return 0;
    }
    let mut factor = contract::config("factor");
    if factor.is_nan() { factor = 2.0; }
    let result = value * factor;
    let mut msg = Text::new();
    let _ = write!(msg, "scale (Rust): {} x {} = {}", value, factor, result);
    contract::log(1, msg.as_str());
    let mut payload = Text::new();
    let _ = write!(payload, "{{\"value\":{}}}", result);
    contract::emit("out", payload.as_str());
    0
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}
