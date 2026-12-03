#!/bin/sh
# Run from the Compose project directory with the backup directory as argument.
set -eu
umask 077
destination=${1:?Supply a private backup directory}
mkdir -p "$destination"
archive=$(mktemp "$destination/hand-to-hand-XXXXXXXXXX")
was_running=$(docker compose ps --status running -q app)
cleanup() {
  rm -f "$archive"
  if [ -n "$was_running" ]; then docker compose start app >/dev/null; fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
docker compose stop app >/dev/null
docker compose run --rm --no-deps -T --entrypoint tar app -C /var/lib/hand-to-hand -czf - . >"$archive"
tar -tzf "$archive" >/dev/null
mv "$archive" "$archive.tar.gz"
echo "$archive.tar.gz"
