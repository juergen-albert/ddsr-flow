// Engine bundle Node-RED (docs/engine-spi.md): the handler of red:RedTask. It needs the service
// flow.red.adapter (RED_ADAPTER), which the server gives with its embedded Node-RED.
export {
  RedRuntime, redTasksOf, deliveryOfTask, isRedPrimitive, redTaskHandler, redBundle, RED_ADAPTER, RED_NS, RED_PRIMITIVES, RED_UNTYPED,
  RED_UNSUPPORTED, RED_OWN, type RedAdapter, type RedSession, type RedMessage,
} from './red.js';
export { contribution } from './contribution.js';
