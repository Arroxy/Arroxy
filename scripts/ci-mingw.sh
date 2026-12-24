#!/usr/bin/env bash
# Installs MinGW for x64 Windows, which links the shell's native module
# (packages/shell/native/build.ts), on an x64 Ubuntu 24.04 runner.
#
# The packages are the ones `apt-get install gcc-mingw-w64-x86-64` brings
# there, less the compiler's POSIX-threads half, which the module's build
# never runs: Ubuntu's own default is this half.  Each is pinned by its
# SHA-256, so one commit always gets one compiler, wherever its bytes come
# from, and nothing else on the runner can put another in its place.
#
# Ubuntu never changes a released version's packages, so every mirror keeps
# these.  apt waits on a mirror that crawls (145 kB/s once, 13 minutes); this
# leaves one that gives under 500 kB/s for 15 seconds and goes to the next.
set -euo pipefail

mirrors=(
  http://azure.archive.ubuntu.com/ubuntu
  https://mirrors.edge.kernel.org/ubuntu
  http://archive.ubuntu.com/ubuntu
)
packages='
80e1430303e1a619fc9cfc66225893d81486e52801e1916b712d8111d100ae38 g/gcc-mingw-w64/gcc-mingw-w64-x86-64-win32_13.2.0-6ubuntu1+26.1_amd64.deb
7ac09bc7f283f1148c8e1697373db069c1d4364a9f5fa58bb66c8a93760b8b65 g/gcc-mingw-w64/gcc-mingw-w64-x86-64-win32-runtime_13.2.0-6ubuntu1+26.1_amd64.deb
a30c07e807e9874ea93909448c5d6d37f9569ebe60ad32de8e490aad198538a3 g/gcc-mingw-w64/gcc-mingw-w64-base_13.2.0-6ubuntu1+26.1_amd64.deb
28bfabbf64a68813a56360bca056072af9ff71ef4090a4b8a8a085afcda3e4dd b/binutils-mingw-w64/binutils-mingw-w64-x86-64_2.41.90.20240122-1ubuntu1+11.4_amd64.deb
018480a62907fcca19c6bf2975ae01f5c92c23dee8c3cf7a8355c10bf7d42c6f m/mingw-w64/mingw-w64-x86-64-dev_11.0.1-3build1_all.deb
4a42fd30fbc3838c58c929d8a4882682fc12408bb7a0e6cafa913c0f0a57c187 m/mingw-w64/mingw-w64-common_11.0.1-3build1_all.deb
'

folder=$(mktemp -d)
trap 'rm -rf "$folder"' EXIT

fetch() { # <sha256> <path>
  local file=$folder/${2##*/} mirror
  for mirror in "${mirrors[@]}"; do
    if curl -fsSL --connect-timeout 10 --speed-limit 500000 --speed-time 15 \
      -o "$file" "$mirror/pool/universe/$2" &&
      echo "$1  $file" | sha256sum --check --quiet; then
      return 0
    fi
    echo "ci-mingw: $mirror gave no good ${2##*/}; trying the next" >&2
  done
  echo "ci-mingw: no mirror gave ${2##*/}" >&2
  return 1
}

jobs=()
while read -r sum path; do
  [ -n "$sum" ] || continue
  fetch "$sum" "$path" &
  jobs+=($!)
done <<<"$packages"
for job in "${jobs[@]}"; do wait "$job"; done

# dpkg, not apt: it reaches no mirror, and refuses if the runner lacks a
# library these need.
sudo dpkg --install "$folder"/*.deb >/dev/null
x86_64-w64-mingw32-gcc --version | head -1
