#!/usr/bin/env bash
# Sends data.json to Watchfire's listing as an edit (https://beacons.gg/docs/directory-api), with the
# edit token from answer.json (saved by submit.sh, never committed). An edit changes only the fields
# it sends; on a listed game it waits for a moderator. Images and slugs (fixed once submitted)
# aren't sent.
set -euo pipefail
cd "$(dirname "$0")"
token=$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["token"])' answer.json)
python3 -I -c 'import json,sys; d=json.load(open(sys.argv[1])); [d.pop(k,None) for k in ("agree","slugs")]; print(json.dumps(d))' data.json |
  curl -sS -X POST https://beacons.gg/api/v1/games/watchfire-door/edit \
    -H "Authorization: Bearer $token" -H "content-type: application/json" --data-binary @-
echo
