#!/bin/sh
# One process tree for Render's free web service: the API on 4000, Next on $PORT.
set -eu

api_pid=""
web_pid=""

shutdown() {
  if [ -n "$api_pid" ]; then kill "$api_pid" 2>/dev/null || true; fi
  if [ -n "$web_pid" ]; then kill "$web_pid" 2>/dev/null || true; fi
  wait 2>/dev/null || true
}

trap shutdown TERM INT

cd /repo/apps/api
./node_modules/.bin/prisma migrate deploy

PORT=4000 node --import tsx src/server.ts &
api_pid=$!

cd /app
node apps/web/server.js &
web_pid=$!

while kill -0 "$api_pid" 2>/dev/null && kill -0 "$web_pid" 2>/dev/null; do
  sleep 2
done

shutdown
exit 1
