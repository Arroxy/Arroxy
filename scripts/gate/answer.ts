// What step 3 judges of an update, with no IO: the answer a parent's package
// gives and how the candidate follows it.  A parent's own `packages.json`
// says what its package's update is (`update`): taken from the app, by the
// download link, or by a package manager's command.

/** A package's update as its table says: from the app, a link, or a manager's command. */
export type Expected = "from_app" | "link" | { readonly command: string };

/** The answer a core gives for the release its feed offers, as a journey reports it. */
export interface How {
  readonly code: string;
  readonly params?: { readonly [k: string]: unknown };
}

const words = (e: Expected) => (typeof e === "string" ? e : `the command ${e.command}`);

/** What a journey's report of how this install takes the update says, in the words of a note. */
export const said = (how: How | undefined): string => {
  if (how === undefined) return "no update";
  if (how.code === "from_app") return "from_app";
  const link = how.params?.["link"];
  if (typeof link === "string") return "a link";
  const command = how.params?.["command"];
  return typeof command === "string" ? `the command ${command}` : how.code;
};

/** Why `how` isn't the answer `expected` says this package gives, or `undefined` when it is. */
export const answerProblem = (expected: Expected, how: How | undefined): string | undefined => {
  const given = said(how);
  const matches =
    typeof expected === "string"
      ? expected === "from_app"
        ? how?.code === "from_app"
        : typeof how?.params?.["link"] === "string"
      : how?.params?.["command"] === expected.command;
  return matches
    ? undefined
    : `the update answer is ${given}, where the package says ${words(expected)}`;
};

/** How `flatpakUpdateScript` says that it named the candidate's commit, on a line of its own. */
export const PARENT_LATER = "the parent was built after the candidate";

/**
 * The script that runs a Flatpak's update command, `flatpak update <id>`, as
 * its user would, with its questions answered, after checking the app has a
 * repository to update from: a keyless dry run's bundle is unsigned and names
 * none, so `flatpak update` there says "Nothing to do" whatever the feed
 * holds.
 *
 * Flatpak refuses a commit older than the installed one.  A parent whose
 * build ran again can be newer than the candidate, which no user's release
 * is.  Only then, by the times in the two commits, does the command name the
 * candidate's commit, which skips that one check, and the script says so with
 * `PARENT_LATER` and both times.
 */
export const flatpakUpdateScript = (command: string): string => {
  const id = command.split(" ").at(-1)!;
  // Flatpak prints a commit's time in UTC, as `2026-12-23 07:17:36 +0000`, so text order is time order.
  const built = (of: string) => `$(LC_ALL=C flatpak ${of} | sed -n 's/^ *Date: *//p')`;
  return [
    "#!/bin/bash",
    "set -eu",
    // The origin's address is the second column of its row.
    `url=$(flatpak remotes --user --columns=name,url | awk '$1 == "arroxy-origin" { print $2 }')`,
    `[ -n "$url" ] || { echo "the Flatpak names no origin repository to update from: its bundle is unsigned, as a dry run's is" >&2; exit 3; }`,
    `parent=${built(`info --user ${id}`)}`,
    `candidate=${built(`remote-info --user arroxy-origin ${id}`)}`,
    "commit=()",
    `if [ -n "$parent" ] && [ -n "$candidate" ] && [[ "$parent" > "$candidate" ]]; then`,
    `  commit=("--commit=$(flatpak remote-info --user --show-commit arroxy-origin ${id})")`,
    `  echo "${PARENT_LATER} ($parent, $candidate)"`,
    "fi",
    // An empty array is unset to the bash of a Mac, which the tests run this on.
    `${command} \${commit[@]+"\${commit[@]}"} --user --noninteractive -y 2>&1`,
    "",
  ].join("\n");
};

/**
 * The script that updates 0.7.4's installed Flatpak with `flatpak update` of
 * the app, after pointing its origin at the repository the feed at `feed` serves
 * in place of 0.7.4's own, with its signature check off: old Arroxy's repository
 * answers with a redirect signed by the release key, which a keyless dry run
 * can't make.
 */
export const flatpakFromOldScript = (feed: string, id: string): string =>
  [
    "#!/bin/bash",
    "set -eu",
    `flatpak remote-modify --user --no-gpg-verify --url=${feed}flatpak/repo/ arroxy-origin`,
    `flatpak update --user --noninteractive -y ${id} 2>&1`,
    "",
  ].join("\n");

/**
 * The script that checks, for a real candidate, what 0.7.4's Flatpak users
 * meet on the release's day, by the key 0.7.4's own install imported for its
 * origin and not by any key of ours, so a rotated or wrong one fails: the
 * summary that sends old Arroxy's installs onward (the redirect tar,
 * unpacked in `redirect`) names `to` and is signed by that key, and `flatpak
 * update`, the origin pointed at the candidate's repository served at `feed`
 * with its signature checks on, takes the candidate, whose repository is at
 * `repo`.  It exits 4 with no key, 5 for a redirect to another place, 6 for
 * a redirect not signed by the key, 7 when `flatpak update` doesn't take the
 * candidate.
 */
export const flatpakRealCheckScript = (
  feed: string,
  id: string,
  to: string,
  redirect: string,
  repo: string,
): string =>
  [
    "#!/bin/bash",
    "set -eu",
    'keys="$HOME/.local/share/flatpak/repo/arroxy-origin.trustedkeys.gpg"',
    `[ -s "$keys" ] || { echo "0.7.4's Flatpak holds no key for its origin" >&2; exit 4; }`,
    // The summary is a GVariant, which stores the redirect's key and then its value, a string
    // followed by its own end and the variant's type, so the address must be the whole value.
    `python3 -c 'import re, sys; b = open(sys.argv[1], "rb").read(); sys.exit(0 if re.search(rb"xa\\.redirect-url\\x00\\x00{0,8}" + re.escape(sys.argv[2].encode()) + rb"\\x00\\x00s", b) else 1)' ${redirect}/summary '${to}' || { echo "the redirect doesn't send old Arroxy's installs to ${to}" >&2; exit 5; }`,
    // A summary's signatures are kept in its `.sig`, a GVariant, as detached OpenPGP signatures.
    `python3 - ${redirect} "$keys" <<'PY' || { echo "the redirect's summary or its index isn't signed by the key 0.7.4 imported, or gpg or python's gi is missing" >&2; exit 6; }`,
    "import os, subprocess, sys, tempfile",
    "import gi",
    'gi.require_version("GLib", "2.0")',
    "from gi.repository import GLib",
    "red, keys = sys.argv[1], sys.argv[2]",
    "def signed(name):",
    '    raw = GLib.Bytes.new(open(red + "/" + name + ".sig", "rb").read())',
    '    sigs = GLib.Variant.new_from_bytes(GLib.VariantType("a{sv}"), raw, False).unpack().get("ostree.gpgsigs", [])',
    "    ok = False",
    "    for sig in sigs:",
    "        f = tempfile.NamedTemporaryFile(delete=False)",
    "        f.write(bytes(sig))",
    "        f.close()",
    '        run = subprocess.run(["gpg", "--no-default-keyring", "--keyring", keys, "--status-fd", "1", "--verify", f.name, red + "/" + name], capture_output=True)',
    // A good signature of an expired key is VALIDSIG too, which ostree refuses; the update below, which ostree checks, covers the candidate's repository.
    '        ok = ok or (run.returncode == 0 and b"VALIDSIG" in run.stdout)',
    "        os.unlink(f.name)",
    "    return ok",
    // Flatpak reads the index first, then the summary: both must be signed.
    'names = [n for n in ("summary", "summary.idx") if os.path.exists(red + "/" + n)]',
    'sys.exit(0 if "summary" in names and all(signed(n) for n in names) else 1)',
    "PY",
    `flatpak remote-modify --user --url=${feed}flatpak/repo/ arroxy-origin`,
    // `flatpak update` may leave what is installed and still succeed when it can't use the
    // repository, so the installed commit must be the one the candidate's repository names.
    `flatpak update --user --noninteractive -y ${id} 2>&1 || true`,
    `[ "$(flatpak info --user --show-commit ${id})" = "$(cat ${repo}/refs/heads/app/${id}/x86_64/master)" ] || { echo "flatpak update didn't install the candidate's commit: see what flatpak said above" >&2; exit 7; }`,
    "",
  ].join("\n");
