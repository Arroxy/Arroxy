#!/bin/sh
# Runs tests in the Linux dev sandbox, where the real tools may run: they
# never run on a Mac.  The worktree's files go to a
# folder of its own in the sandbox, so worktrees never share one; only
# changed files are copied, `pnpm install` runs only when the lockfile
# changed, and the tools cache is built once per pins.json, shared by every
# worktree.  CI stays the gate; this is the quick loop.
#
# Each run first deletes the copies no run used for two hours whose worktree is
# gone; the two hours keep the one `pnpm red` comes back to, and any still in
# use.  To delete one by hand, delete its `~/work/.<name>.lock` too: a lock
# without its copy makes the next run skip `pnpm install` and fail.
#
# A run ends with this script, however that ends, as when `pnpm red` stops it:
# the command, and every process it started, goes within five seconds.  What a
# finished command left running goes too.
#
# A run refuses to start, with exit code 75, while the sandbox has under 2 GB
# free: a full disk fails every worktree's tests there, in ways that don't
# name it.  It reserves nothing, so runs that start together can still fill it.
#
#   scripts/sbx-test.sh [vitest args]       e.g.
#   scripts/sbx-test.sh packages/blackbox/test/media.tools.test.ts -t 'pauses a DASH'
#   scripts/sbx-test.sh -- pnpm check       any command, after --
#
# On a Mac a run waits for a slot of the heavy-work limit (heavy.ts), as tests
# do there: the sandbox shares its CPUs and memory, and can't see who waits.
# A run of one test file, which has one worker, takes half a slot, unless it
# opens the window or tests a package.
#
# Run it from the worktree; paths are from its root.  ARROXY_SBX names the sandbox (default
# `arroxy`); it needs ~/dev-tools/dev.pem, a key that signs only this cache.
set -eu
sbx=${ARROXY_SBX:-arroxy}
here=$(cd "$(dirname "$0")" && pwd)
wt=$(git rev-parse --show-toplevel)
name=$(basename "$wt")-$(printf %s "$wt" | shasum | cut -c1-8)
cd "$wt"

# Held by this shell, which becomes `sbx` at the end, so the slot is free once
# `sbx` ends, and so is the sandbox (`ends_with_client`, below).  Taken before
# the copy, so the run tests the files as they are when it starts.
files=0 last= name_next=
for a in "$@"; do
  if [ -n "$name_next" ]; then name_next=; continue; fi
  case "$a" in
    -t) name_next=1 ;;
    -*) ;;
    *) files=$((files + 1)) last=$a ;;
  esac
done
small=
if [ "$files" = 1 ] && [ -f "$last" ]; then
  case "$last" in
    */test/screens/* | *.journey.test.ts | *.package.test.ts) ;;
    *.test.ts) small=--small ;;
  esac
fi
what=$(printf %s "$*" | head -1 | cut -c1-80)
node "$here/heavy.ts" take --pid $$ --label "sandbox: $what" $small </dev/null >/dev/null

# Prints a line for each copy no run used for `idle` minutes: its name, which
# has no slash, then its worktree's path.  What an interrupted delete left
# goes here, since its note is gone.
idle=120
copies=$(sbx exec "$sbx" bash -lc '
  mkdir -p ~/work
  cd ~/work
  find . -maxdepth 1 -name ".gone-*" -cmin +"$1" \
    -exec chmod -R u+w {} \; -exec rm -rf {} \; >&2 || true
  find . -maxdepth 1 -name ".*.from" -mmin +"$1" | while IFS= read -r f; do
    n=${f#./.}
    printf "arroxy-copy=%s%s\n" "${n%.from}" "$(cat "$f")"
  done
' _ "$idle" </dev/null)

# sbx may print lines of its own, so a copy's line is known by its marker; one
# without a path, from a note a full disk left empty, is no copy to delete.
printf '%s\n' "$copies" | sed -n 's/^arroxy-copy=\(.*\/\)/\1/p' | while IFS= read -r copy; do
  if [ -d "/${copy#*/}" ]; then continue; fi
  # A run may come back to this copy at any moment, as `pnpm red` does: the
  # copy is moved aside first, so that run starts on an empty folder without a
  # lock; a move also works on a full disk.  A test can leave folders nobody may
  # write to, which `rm` can't empty.
  sbx exec "$sbx" sh -c '
    set -e
    cd ~/work
    [ -n "$(find ".$1.from" -mmin +"$2")" ] || exit 0
    rm -f ".$1.lock"
    [ ! -d "$1" ] || mv "$1" ".gone-$1"
    rm -f ".$1.from"
    [ ! -d ".gone-$1" ] || chmod -R u+w ".gone-$1"
    rm -rf ".gone-$1"
  ' _ "${copy%%/*}" "$idle" </dev/null >&2 ||
    echo "sbx-test: couldn't delete ~/work/${copy%%/*}, whose worktree is gone" >&2
done

git ls-files -co --exclude-standard -z |
  COPYFILE_DISABLE=1 /usr/bin/tar --no-xattrs --no-mac-metadata --null -T - -czf - |
  sbx exec -i "$sbx" bash -lc '
    set -eu
    free=$(df -Pm ~/work | awk "NR == 2 { print \$4 }")
    if [ "$free" -lt 2048 ]; then
      cat >/dev/null
      echo "sbx-test: not started: the sandbox \"$3\" has $free MB free, and a run needs 2048."
      echo "Delete only what is yours, as the top of scripts/sbx-test.sh says. The largest:"
      echo "  sbx exec $3 sh -c \"du -sm ~/work/* ~/work/.gone-* ~/dev-tools/* /tmp/* 2>/dev/null | sort -n | tail -20\""
      exit 75
    fi
    d=~/work/$1; s=$(mktemp -d)
    trap "rm -rf \"\$s\"" EXIT
    mkdir -p "$d"
    printf "%s\n" "$2" >~/work/."$1".from
    tar -xzf - -C "$s"
    # Unchanged files keep their times, so caches keyed on them stay warm.
    rsync -a --delete --exclude node_modules "$s"/ "$d"/
  ' _ "$name" "$wt" "$sbx" >&2

if [ "${1:-}" = "--" ]; then shift; else set -- npx vitest run "$@"; fi

# A pipe only this shell holds, which passes it to `sbx`, so nothing ever
# comes from it, and it ends when `sbx` does.
pipe=$(mktemp -d)
mkfifo "$pipe/held"
exec 3<>"$pipe/held"
rm "$pipe/held"
rmdir "$pipe"

# Runs in the sandbox as the first process of a process namespace of its own, so
# the kernel ends every process in it when this one ends.  Its input is the pipe:
# once that ends, `sbx` has, and everything but this one is asked to end, then
# made to.
ends_with_client='
  exec 3<&0
  { cat <&3; kill -TERM -1; sleep 5; kill -KILL -1; } >/dev/null &
  "$@" </dev/null 3<&-
  exit "$?"
'
# The namespace takes root to make; the command runs as the user it would without.
as_before='
  exec sudo -n -E unshare --pid --fork --kill-child --mount-proc \
    setpriv --reuid "$(id -u)" --regid "$(id -g)" --init-groups \
    env HOME="$HOME" PATH="$PATH" USER="$(id -un)" LOGNAME="$(id -un)" "$@"
'
exec sbx exec -i "$sbx" bash -c "$as_before" _ bash -c "$ends_with_client" _ bash -lc '
  set -eu
  name=$1; shift
  cd ~/work/"$name"
  stamp=~/work/."$name".lock
  lock=$(sha256sum pnpm-lock.yaml | cut -c1-64)
  if [ "$(cat "$stamp" 2>/dev/null)" != "$lock" ]; then
    pnpm install --frozen-lockfile >/dev/null
    echo "$lock" >"$stamp"
  fi
  case $(uname -m) in aarch64 | arm64) platform=linux-arm64 ;; *) platform=linux-x64 ;; esac
  # Everything the cache is built from: the pins, the build, the lockfile
  # and the folders of this repository the pins put in tools (each pin
  # `workspace` and `add`, such as the bgutils minter and the yt-dlp plugin).
  own=$(node -e "
    const folders = new Set();
    const walk = (o) => {
      for (const [k, v] of Object.entries(o ?? {}))
        if (k === \"workspace\") folders.add(v);
        else if (k === \"add\") Object.values(v).forEach((f) => folders.add(f));
        else if (typeof v === \"object\") walk(v);
    };
    walk(require(\"./scripts/tools/pins.json\"));
    console.log([...folders].join(\" \"));
  ")
  pins=$({
    cat scripts/tools/pins.json scripts/tools/build.ts packages/manifest/src/*.ts pnpm-lock.yaml
    if [ -n "$own" ]; then
      find $own -type f -not -path "*/node_modules/*" | LC_ALL=C sort | xargs -r cat
    fi
  } | sha256sum | cut -c1-16)
  cache=~/dev-tools/cache-$pins-$platform
  if [ ! -f "$cache/manifest.json" ]; then
    tmp=$(mktemp -d ~/dev-tools/.build-XXXXXX)
    trap "rm -rf \"\$tmp\"" EXIT
    node scripts/tools/build.ts --key ~/dev-tools/dev.pem --out "$tmp" \
      --platforms "$platform" --base-url http://fixture.test/tools --quick >&2
    openssl pkey -in ~/dev-tools/dev.pem -pubout -out "$tmp/manifest.pub"
    mv -T "$tmp" "$cache" 2>/dev/null || rm -rf "$tmp"
  fi
  export ARROXY_DEV_TOOLS="$cache"
  exec "$@"
' _ "$name" "$@" <&3
