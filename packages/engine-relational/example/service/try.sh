#!/usr/bin/env bash
# The example service shop.Bestellservice@1.0 (docs/shop-service.md) with curl. The server must run
# with the models of the example and a REST token, for example (from the root of the repo):
#
#   DDSR_FLOW_DATA=/tmp/shop-data \
#   FLOW_RELATIONAL_DIR=$PWD/packages/engine-relational/example \
#   DDSR_FLOW_REST_TOKEN=geheim \
#   node packages/server/dist/main.js
#
# The script stores and deploys the three flows (unless NO_DEPLOY=1), then calls the routes.
# BASE (default http://127.0.0.1:1890), TOKEN (default: DDSR_FLOW_REST_TOKEN).
set -u
BASE=${BASE:-http://127.0.0.1:1890}
TOKEN=${TOKEN:-${DDSR_FLOW_REST_TOKEN:-geheim}}
DIR=$(cd "$(dirname "$0")" && pwd)

if [ "${NO_DEPLOY:-0}" != 1 ]; then
  for f in shop-bestellung-anlegen shop-bestellung-lesen shop-lieferant-bestellungen; do
    curl -s -o /dev/null -X PUT -H 'content-type: application/xml' --data-binary "@$DIR/$f.xmi" "$BASE/api/flows/$f"
    curl -s -o /dev/null -X PUT -H 'content-type: application/xml' --data-binary "@$DIR/$f.flowdi" "$BASE/api/flows/$f/diagram"
    printf 'deploy %-28s %s\n' "$f" "$(curl -s -X POST "$BASE/api/flows/$f/deploy" | head -c 120)"
  done
fi

# call METHOD PATH [BODY] [extra curl arguments]: prints the request, the status and the body
call() {
  local method=$1 path=$2 body=${3:-}
  shift 3 2>/dev/null || shift $#
  echo
  echo "### $method $path"
  if [ -n "$body" ]; then
    curl -s -w '\n-> %{http_code}\n' -X "$method" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' --data-binary "$body" "$@" "$BASE/rest$path"
  else
    curl -s -w '\n-> %{http_code}\n' -X "$method" -H "authorization: Bearer $TOKEN" "$@" "$BASE/rest$path"
  fi
}

ANFRAGE='{"kundennummer":"K-3","lieferantId":7,"personalnummer":42,
  "lieferadresse":{"strasse":"Am Markt 3","plz":"01067","ort":"Dresden","land":"DE"},
  "positionen":[{"artikel":"Schraube M8","menge":200,"einzelpreis":0.15},{"artikel":"Mutter M8","menge":200,"einzelpreis":0.05}]}'

# bestellungAnlegen: 201, the database gives the number
call POST /shop/bestellungen "$ANFRAGE"
# bestellungLesen: 200 (a seeded order and the new one), 404
call GET /shop/bestellungen/1000
call GET /shop/bestellungen/1002
call GET /shop/bestellungen/4711
# offeneBestellungen: no customer, no orderer, no prices; not the delivered order 1001
call GET /shop/lieferanten/7/bestellungen
call GET '/shop/lieferanten/7/bestellungen?seit=2026-11-21'
call GET /shop/lieferanten/99/bestellungen
# errors: 400 (unknown field, no lines), 404 (customer), 422 (supplier), 401 (no token)
call POST /shop/bestellungen '{"kundennummer":"K-1","lieferantId":7,"personalnummer":42,"rabatt":5,"lieferadresse":{"strasse":"S","plz":"1","ort":"O"},"positionen":[]}'
call POST /shop/bestellungen '{"kundennummer":"K-1","lieferantId":7,"personalnummer":42,"lieferadresse":{"strasse":"S","plz":"1","ort":"O"},"positionen":[]}'
call POST /shop/bestellungen "${ANFRAGE/K-3/K-99}"
call POST /shop/bestellungen "${ANFRAGE/\"lieferantId\":7/\"lieferantId\":99}"
echo
echo "### GET /shop/bestellungen/1000 (no token)"
curl -s -w '\n-> %{http_code}\n' "$BASE/rest/shop/bestellungen/1000"
# the OpenAPI document: the paths
echo
echo "### GET /openapi.json (paths)"
curl -s -H "authorization: Bearer $TOKEN" "$BASE/rest/openapi.json" | node -e 'let t="";process.stdin.on("data",(d)=>t+=d).on("end",()=>{const a=JSON.parse(t);for(const[p,o]of Object.entries(a.paths))for(const[m,x]of Object.entries(o))console.log(m.toUpperCase(),p,x.operationId,Object.keys(x.responses).join(","))})'
