#!/usr/bin/env bash
set -euo pipefail

# Post-deploy smoke test for proton-mail-mcp on the VPS.
# Usage:
#   ./smoke-test.sh https://mail-mcp.example.com <MCP_AUTH_TOKEN>
# Or locally on the VPS:
#   ./smoke-test.sh http://127.0.0.1:3000 <MCP_AUTH_TOKEN>

BASE_URL="${1:?Usage: $0 <BASE_URL> <MCP_AUTH_TOKEN>}"
TOKEN="${2:?Usage: $0 <BASE_URL> <MCP_AUTH_TOKEN>}"
BASE_URL="${BASE_URL%/}"

echo "==> [1/4] Liveness (/health)"
curl -fsS "${BASE_URL}/health" | jq .

echo "==> [2/4] Auth rejection (expect 401)"
STATUS=$(curl -s -o /dev/null -w "%{http_code}" "${BASE_URL}/ready")
if [ "${STATUS}" != "401" ]; then
  echo "FAIL: expected 401 without token, got ${STATUS}"
  exit 1
fi
echo "OK: unauthenticated request rejected with 401"

echo "==> [3/4] Authenticated Bridge IMAP readiness (/ready)"
curl -fsS -H "Authorization: Bearer ${TOKEN}" "${BASE_URL}/ready" | jq .

echo "==> [4/4] MCP tools/list handshake (/mcp)"
curl -fsS -X POST "${BASE_URL}/mcp" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
echo ""
echo "PASS: v1.0 smoke test completed."
