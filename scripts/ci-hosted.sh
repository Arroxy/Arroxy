#!/usr/bin/env bash
# A GitHub-hosted runner made to run the tests as the project's own runners
# do.  Used by .github/workflows/check.yml, after ci-node.sh and from the
# repository's root:
#
#   bash scripts/ci-hosted.sh setup            once, before ci-prepare.sh: what
#                                              the image lacks
#   bash scripts/ci-hosted.sh run <command>…   runs the command with no network
#                                              but the machine's own, on
#                                              Windows as a standard user;
#                                              after `--administrator`, with
#                                              the runner's rights
#   bash scripts/ci-hosted.sh open             gives the network back after a
#                                              `run` that was killed
#
# `run` is the backstop behind the fixture site's deny proxy: a test that goes
# round the proxy fails here, as it does on the project's runners, whose
# gateway lets nothing else out.  Before the command it tries to get out
# itself, and fails if it can, so a block that stopped working is never taken
# for one.  On Linux the command gets a network namespace of its own, with
# loopback and a card that leads nowhere, which nothing it starts leaves
# without root.  Windows has none, so there the
# firewall refuses every program that no rule lets out, and the runner's own
# are let out, since a job whose runner goes quiet is lost.  Windows still
# answers names, through its own DNS service; no connection follows.
#
# On Windows `run` also takes an administrator's rights from the command
# (ci-standard-user.ps1), and proves that as it does the block: GitHub's runner
# has them, while most people and the project's own runners don't.  And it puts
# the console at code page 437, a user's, which the tests need
# (ci-windows-paths.ts): GitHub's runner sets UTF-8 in every step.
set -euo pipefail

NS=offline

# Exits 0 when Node, which runs the tests, gets out and 3 when it doesn't: by
# address, so an answer to a name never decides, then by name.
probe='
  const net = require("node:net");
  const out = (host) => new Promise((done) => {
    const s = net.connect({ host, port: 443, timeout: 5000 });
    const end = (r) => () => (s.destroy(), done(r));
    s.on("connect", end(true)).on("error", end(false)).on("timeout", end(false));
  });
  (async () => process.exit((await out("1.1.1.1")) || (await out("github.com")) ? 0 : 3))();
'

inside() {
  # sudo keeps none of this environment, so it crosses as arguments; the
  # command stays this user's.
  local -a vars
  mapfile -d '' vars < <(env -0)
  sudo nsenter --net="/run/netns/$NS" \
    setpriv --reuid="$(id -u)" --regid="$(id -g)" --init-groups \
    env -i "${vars[@]}" "$@"
}

# Exits 0 when this user may make a file link and 3 when not: it takes an
# administrator or Windows' developer mode.
linking='
  const { mkdtempSync, rmSync, symlinkSync } = require("node:fs");
  const dir = mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "link-"));
  try { symlinkSync("nowhere", `${dir}/link`, "file"); } catch (e) {
    if (e.code !== "EPERM") throw e;
    process.exitCode = 3;
  } finally { rmSync(dir, { recursive: true }); }
'

# Its command goes through a file, so no quoting of Windows' stands between.
# By the image's own PowerShell 7, which compiles C# itself: for Windows'
# PowerShell a compiler is started, which fails there.
standard() {
  local script="$RUNNER_TEMP/standard-user.sh"
  # PowerShell 7 puts its own modules on this path, and the Windows
  # PowerShell some tests start would take them for its own.  Its policy for
  # scripts would hold in theirs too.
  {
    printf 'export PSModulePath=%q\nunset PSExecutionPolicyPreference\nexec ' "${PSModulePath:-}"
    printf '%q ' "$@"
  } >"$script" || return
  pwsh.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass \
    -File "$(cygpath -w "$(dirname "$0")/ci-standard-user.ps1")" "$(cygpath -w "$BASH")" "$(cygpath -w "$script")"
}

# Runs a PowerShell script, encoded, so its quotes survive the command line.
# An error stops it; without the `exit`, a silenced one would still fail it.
powershell_run() {
  local script="\$ErrorActionPreference = 'Stop'; \$ProgressPreference = 'SilentlyContinue'; $1
    exit 0"
  powershell.exe -NoProfile -NonInteractive -OutputFormat Text -EncodedCommand \
    "$(printf '%s' "$script" | iconv -t UTF-16LE | base64 -w 0)"
}

open() {
  case "$(uname -s)" in
    MINGW* | MSYS*)
      powershell_run '
        Set-NetFirewallProfile -All -DefaultOutboundAction Allow
        Remove-NetFirewallRule -Group ci-hosted -ErrorAction SilentlyContinue'
      ;;
  esac
}

close() {
  case "$(uname -s)" in
    Linux)
      if [ ! -e "/run/netns/$NS" ]; then
        sudo ip netns add "$NS"
        sudo ip -n "$NS" link set lo up
        # With no card but loopback, Chromium never finishes trying a WebRTC
        # call.  No route leads out by this one, so a program that tries to
        # get out still fails at once.
        sudo ip -n "$NS" link add nowhere type dummy
        sudo ip -n "$NS" addr add 192.0.2.1/24 dev nowhere
        sudo ip -n "$NS" link set nowhere up
      fi
      ;;
    MINGW* | MSYS*)
      # GitHub's own programs, by name, since one with no connection at this
      # moment opens one later; what else holds a connection now, but never a
      # program the tests run; and Azure's own address, which the machine
      # answers to.  Each by its long path: one runs from the image's short
      # TEMP (RUNNER~1), and there the firewall refused a rule for it.  A rule
      # still refused stops the job for the runner and its agent; another
      # program is only named, as whether the job needs it isn't known.
      powershell_run '
        Remove-NetFirewallRule -Group ci-hosted -ErrorAction SilentlyContinue
        $talking = Get-NetTCPConnection -State Established |
          Where-Object { $_.RemoteAddress -notlike "127.*" -and $_.RemoteAddress -ne "::1" } |
          ForEach-Object { Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue }
        $theirs = Get-Process -Name "Runner.*", "hosted-compute-agent*", "provjobd*", "WaAppAgent*", "WindowsAzureGuestAgent*"
        $programs = @($talking) + @($theirs) |
          Where-Object { $_.Path -and $_.Name -notin "node", "electron", "git", "curl", "bash", "cmd", "pwsh", "powershell", "msedge" } |
          ForEach-Object {
            $long = cygpath -w -l $_.Path
            if (-not $long) { throw "no long path for $($_.Path)" }
            $long
          } | Sort-Object -Unique
        foreach ($p in $programs) {
          try {
            New-NetFirewallRule -Group ci-hosted -DisplayName "ci-hosted $p" -Direction Outbound -Action Allow -Program $p | Out-Null
            "let out: $p"
          } catch {
            if ($p -match "Runner\.|hosted-compute-agent") { throw }
            "not let out: ${p}: $_"
          }
        }
        New-NetFirewallRule -Group ci-hosted -DisplayName "ci-hosted Azure" -Direction Outbound -Action Allow -RemoteAddress 168.63.129.16 | Out-Null
        Set-NetFirewallProfile -All -Enabled True -DefaultOutboundAction Block'
      ;;
    *)
      echo "ci-hosted: no way to cut off $(uname -s)" >&2
      exit 1
      ;;
  esac
}

# An `apt-get` command that only downloads, so it can be stopped at any point:
# three tries of a minute each.
fetched() {
  local try
  for try in 1 2 3; do
    sudo timeout --kill-after=5 60 apt-get -qq "$@" >/dev/null && return
    echo "ci-hosted: apt-get $1 failed or took over a minute (try $try of 3)" >&2
  done
  return 1
}

case "${1:-}" in
  setup)
    case "$(uname -s)" in
      Linux)
        # ci-prepare.sh installs what is missing as root, which this user
        # isn't, so nothing may be.
        packages=(zsh xvfb xauth subversion gpgv)
        # The image's first mirror at times sends next to nothing for ten
        # minutes (actions/runner-images#14823).  Left out for the later
        # steps' packages too.
        mirrors=/etc/apt/apt-mirrors.txt
        [ ! -f "$mirrors" ] || sudo sed -i '/azure\.archive\.ubuntu\.com/d' "$mirrors"
        fetched update
        fetched install -y --no-install-recommends --download-only "${packages[@]}"
        sudo apt-get install -y -qq --no-install-recommends --no-download "${packages[@]}" >/dev/null
        # Ubuntu keeps user namespaces from programs with no profile of its
        # own, and Chromium's, Electron's and Flatpak's sandboxes need them.
        sudo sysctl -q -w kernel.apparmor_restrict_unprivileged_userns=0
        # The image's Chromium is built without H.264 and AAC, which the
        # window's player tests play: the screen tests get its Chrome instead.
        /opt/google/chrome/chrome --version
        sudo ln -sfn /opt/google/chrome/chrome /usr/bin/chromium
        ;;
      MINGW* | MSYS*)
        # The image's TEMP is a short name (RUNNER~1), which Windows gives
        # back long, so a path never equals the one a test made.  The runner's
        # own folder isn't, and is as the project's machines' is: on the
        # checkout's drive, as a path relative to the checkout needs, and
        # short, as Windows' limit on a whole path leaves names less room in a
        # longer one.
        temp=$(cygpath -w -l "$RUNNER_TEMP")\\t
        mkdir -p "$temp"
        printf 'TEMP=%s\nTMP=%s\n' "$temp" "$temp" >>"$GITHUB_ENV"
        echo "temp folder: $temp"
        # `run` takes the administrators' group away, which all the job makes
        # would belong to: what the runner works in is this user's too.
        icacls "$(cygpath -w "$RUNNER_WORKSPACE/..")" //grant "$USERNAME:(OI)(CI)F" //q >/dev/null
        # As is the key of its policies, one of which a test sets: Windows lets
        # only an administrator write there.
        powershell_run '
          $key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Policies"
          if (-not (Test-Path $key)) { New-Item $key -Force | Out-Null }
          $me = [Security.Principal.WindowsIdentity]::GetCurrent().User
          $acl = Get-Acl $key
          $acl.AddAccessRule((New-Object Security.AccessControl.RegistryAccessRule($me, "FullControl", "ContainerInherit", "None", "Allow")))
          Set-Acl $key $acl'
        # The tools' build unpacks zips with `bsdtar`, which is Windows' own
        # tar under its other name; Git's, first on PATH, reads no zip.
        mkdir -p "$RUNNER_TEMP/bin"
        cp "$(cygpath -S)/tar.exe" "$RUNNER_TEMP/bin/bsdtar.exe"
        # A test lists zips with `unzip`, which the image lacks: MSYS2's, from
        # its signed packages, taken with its libraries, as the rest of MSYS2
        # on PATH would stand before Git's own tools.
        /c/msys64/usr/bin/bash.exe -lc 'pacman -Sy --noconfirm --needed unzip' >/dev/null
        cp /c/msys64/usr/bin/{unzip.exe,msys-2.0.dll,msys-bz2-1.dll,msys-iconv-2.dll} "$RUNNER_TEMP/bin/"
        "$RUNNER_TEMP/bin/unzip.exe" -v >/dev/null
        cygpath -w "$RUNNER_TEMP/bin" >>"$GITHUB_PATH"
        ;;
    esac
    ;;
  run)
    shift
    cut=standard
    [ "$1" != --administrator ] || { shift && cut=env; }
    # A `run` that was killed may have left the network shut.
    open
    node -e "$probe" ||
      { echo "ci-hosted: no network even before the block, so nothing would show that it works" >&2; exit 1; }
    trap open EXIT
    close
    case "$(uname -s)" in
      Linux)
        cut=inside
        # The image sets it for the whole machine, over the home folder each
        # test makes its own, so tests would share one folder.
        unset XDG_CONFIG_HOME
        ;;
      *) chcp.com 437 >/dev/null ;;
    esac
    if [ "$cut" = standard ]; then
      # The image has developer mode on, which lets anyone make a link.
      reg.exe add 'HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock' \
        //v AllowDevelopmentWithoutDevLicense //t REG_DWORD //d 0 //f >/dev/null
      links=0
      "$cut" node -e "$linking" || links=$?
      # Any other code says nothing of the right.
      [ "$links" = 3 ] ||
        { echo "ci-hosted: the tests would have an administrator's rights, or that can't be told ($links)" >&2; exit 1; }
    fi
    reached=0
    "$cut" node -e "$probe" || reached=$?
    [ "$reached" = 3 ] ||
      { echo "ci-hosted: a program still gets out, or that can't be told ($reached)" >&2; exit 1; }
    echo "ci-hosted: the network is cut off"
    "$cut" "$@"
    ;;
  open) open ;;
  *)
    echo "usage: ci-hosted.sh setup | run [--administrator] <command>… | open" >&2
    exit 2
    ;;
esac
