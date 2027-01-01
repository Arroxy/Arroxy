#!/usr/bin/env bash
# GitHub's runners, after checkout, from the repository's root: puts the
# Node below on PATH for the job's later steps.  Their images carry an
# older Node than the packages run on, and the workflows use no actions,
# so no setup-node: the archive is checked against the hash pinned here,
# taken from nodejs.org's SHASUMS256.txt for this version.
#
#   bash scripts/ci-node.sh
set -euo pipefail
version=24.22.3
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64)
    name=node-v$version-linux-x64.tar.xz
    sum=4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb
    ;;
  Linux-aarch64)
    name=node-v$version-linux-arm64.tar.xz
    sum=6e51a2ada00f0011cc266f65d98922b403d7ad88f809ca2aa615a5fe1ce6e86c
    ;;
  Darwin-arm64)
    name=node-v$version-darwin-arm64.tar.gz
    sum=ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd
    ;;
  Darwin-x86_64)
    name=node-v$version-darwin-x64.tar.gz
    sum=977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7
    ;;
  MINGW64*-x86_64 | MSYS*-x86_64)
    name=node-v$version-win-x64.zip
    sum=e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f
    ;;
  *)
    echo "ci-node: no Node pinned for $(uname -s)-$(uname -m)" >&2
    exit 1
    ;;
esac
dir=${RUNNER_TEMP:?ci-node runs in a GitHub job}/node
mkdir -p "$dir"
curl -fsSL --retry 3 -o "$dir/$name" "https://nodejs.org/dist/v$version/$name"
echo "$sum  $dir/$name" | sha256sum -c - >/dev/null 2>&1 ||
  echo "$sum  $dir/$name" | shasum -a 256 -c - >/dev/null ||
  { echo "ci-node: $name doesn't match its pinned hash" >&2; exit 1; }
case "$name" in
  *.zip)
    # GitHub's Windows image carries 7-Zip, and its Git Bash no unzip.
    sevenzip=$(command -v 7z || echo "/c/Program Files/7-Zip/7z.exe")
    "$sevenzip" x -y -bd -o"$dir" "$dir/$name" >/dev/null
    bin=$dir/${name%.zip}
    ;;
  *)
    tar -xf "$dir/$name" -C "$dir"
    bin=$dir/${name%.tar.*}/bin
    ;;
esac
echo "$bin" >>"$GITHUB_PATH"
"$bin/node" --version
