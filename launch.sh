#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec uvicorn app:app --host 0.0.0.0 --port "$XHOSTD_HTTP_PORT" --proxy-headers --forwarded-allow-ips='*'
