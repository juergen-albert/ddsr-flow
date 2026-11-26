;; Element handler "threshold": a value comes in, the token goes out on port "above" or "below".
;; Reads payload.value from the token and the attribute "threshold" of the element through the
;; host (ctx.number, ctx.config: always granted, they read only the bundle's own input).
;; Uses ctx.log and ctx.emit, both declared in bundle.json and granted by the admin.
(module
  (import "ctx" "number" (func $number (param i32 i32) (result f64)))
  (import "ctx" "config" (func $config (param i32 i32) (result f64)))
  (import "ctx" "emit" (func $emit (param i32 i32 i32 i32)))
  (import "ctx" "log" (func $log (param i32 i32 i32)))
  (memory (export "memory") 1 2)
  (data (i32.const 16) "threshold")
  (data (i32.const 32) "value")
  (data (i32.const 48) "above")
  (data (i32.const 64) "below")
  (data (i32.const 80) "value is above the threshold")
  (global $heap (mut i32) (i32.const 1024))

  ;; The host copies element and token (EMF-JSON) here before execute.
  (func (export "alloc") (param $n i32) (result i32) (local $p i32)
    global.get $heap
    local.set $p
    global.get $heap
    local.get $n
    i32.add
    global.set $heap
    local.get $p)

  (func (export "reset")
    i32.const 1024
    global.set $heap)

  ;; execute(element, token) of flow.bundles.ElementHandler; 0 = done.
  (func (export "execute") (param $ep i32) (param $el i32) (param $tp i32) (param $tl i32) (result i32)
    i32.const 32
    i32.const 5
    call $number
    i32.const 16
    i32.const 9
    call $config
    f64.gt
    if
      i32.const 1
      i32.const 80
      i32.const 28
      call $log
      i32.const 48
      i32.const 5
      i32.const 0
      i32.const 0
      call $emit
    else
      i32.const 64
      i32.const 5
      i32.const 0
      i32.const 0
      call $emit
    end
    i32.const 0)
)
