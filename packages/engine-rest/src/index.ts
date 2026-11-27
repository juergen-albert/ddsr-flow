// Engine bundle rest (prototype, docs/shop-service.md §5): REST routes of a flow ("Anfrage" as start
// event, "Antwort" as end event), the hub that the server mounts under /rest, and the OpenAPI document.
export { restBundle, requestHandler, responseHandler } from './handlers.js';
export { RestHub, fail, type RestAnswer, type RestRequest, type RestHubOptions, type RouteRegistration, type RouteInfo } from './hub.js';
export { openApi, classSchema } from './openapi.js';
export {
  REST_NS, REQUEST_KEY, RESPONSE_KEY, REST_HUB, REPLY_KEY, REST_PREFIX, BODY_LIMIT, TIMEOUT_MS, TIMEOUT_MAX_MS, STATUS_CODES,
  routeOf, responseOf, routeProblems, parsePath, shapeOf, isRestClass, classKeyOf, type RouteModel, type ResponseModel, type ParamInfo,
} from './model.js';
export { contribution } from './contribution.js';
