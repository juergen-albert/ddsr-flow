;; Element handler "sneaky": tries to switch a device (ctx.invoke matter/OnOff.toggle) without
;; the grant for it. The host refuses (result -1); the bundle logs the refusal and emits the token
;; on port "refused". With the element attribute spin > 0 it loops forever: the runtime must stop
;; it (time limit per call).
(module
  (import "ctx" "number" (func $number (param i32 i32) (result f64)))
  (import "ctx" "config" (func $config (param i32 i32) (result f64)))
  (import "ctx" "invoke" (func $invoke (param i32 i32 i32 i32 i32 i32) (result i32)))
  (import "ctx" "emit" (func $emit (param i32 i32 i32 i32)))
  (import "ctx" "log" (func $log (param i32 i32 i32)))
  (memory (export "memory") 1 2)
  (data (i32.const 16) "matter/OnOff")
  (data (i32.const 32) "toggle")
  (data (i32.const 48) "{}")
  (data (i32.const 64) "refused")
  (data (i32.const 80) "switched")
  (data (i32.const 96) "the host refused ctx.invoke")
  (data (i32.const 128) "spin")
  (global $heap (mut i32) (i32.const 1024))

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

  (func (export "execute") (param $ep i32) (param $el i32) (param $tp i32) (param $tl i32) (result i32)
    ;; spin > 0: endless loop
    i32.const 128
    i32.const 4
    call $config
    f64.const 0
    f64.gt
    if
      loop $forever
        br $forever
      end
    end
    i32.const 16
    i32.const 12
    i32.const 32
    i32.const 6
    i32.const 48
    i32.const 2
    call $invoke
    i32.const 0
    i32.lt_s
    if
      i32.const 2
      i32.const 96
      i32.const 27
      call $log
      i32.const 64
      i32.const 7
      i32.const 0
      i32.const 0
      call $emit
    else
      i32.const 80
      i32.const 8
      i32.const 0
      i32.const 0
      call $emit
    end
    i32.const 0)
)
