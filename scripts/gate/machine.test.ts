import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scriptCommand, scriptsOf } from "../../packages/shell/package/install.ts";
import { PACKAGES } from "../../packages/shell/package/packages.ts";
import { inWork, machineOf } from "./machine.ts";

let root = "";
let home = "";
let local = "";
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "gate-machine-"));
  home = path.join(root, "home");
  local = path.join(root, "local");
  fs.mkdirSync(home);
  fs.mkdirSync(local);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

// The bash cases stand in for ssh and the copy with bash, which a Windows
// runner needn't have; Windows has its own case.
describe("a machine the gate reaches", () => {
  it.skipIf(process.platform === "win32")(
    "on a bash machine, puts files in its work folder, runs a script there with each argument as one word, answers a script's exit code and output, and hashes and reads a file",
    () => {
      // Stand-ins for ssh and scp to a machine whose home is `home`: ssh
      // joins its words into one line its remote shell reads; the copy
      // takes local paths and a folder relative to that home.
      const m = machineOf("linux-x64", {
        ssh: ["bash", "-c", 'cd "$0" && eval "$*"', home],
        copy: ["bash", "-c", 'n=$#; cp -R "${@:1:n-1}" "$0/${!n}"', home],
        hold: ["true"],
        fresh: ["true"],
        release: ["true"],
      });
      const script = path.join(local, "echo.sh");
      fs.writeFileSync(script, "printf '%s\\n' \"$@\" > args.txt\necho ran\n");
      const says = path.join(local, "says.sh");
      fs.writeFileSync(says, "echo out\necho err >&2\nexit 3\n");
      const report = path.join(local, "report.txt");
      fs.writeFileSync(report, "1 ü");
      m.put([script, says, report]);
      const odd = `it's a "word" with $HOME`;
      expect(m.run(inWork("echo.sh"), [odd, "two"]).trim()).toBe("ran");
      expect(fs.readFileSync(path.join(home, "args.txt"), "utf8")).toBe(`${odd}\ntwo\n`);
      expect(m.sha256(inWork("echo.sh"))).toBe(
        crypto.createHash("sha256").update(fs.readFileSync(script)).digest("hex"),
      );
      expect(m.attempt(inWork("says.sh"), [])).toEqual({ code: 3, output: "out\nerr\n" });
      expect(m.read(inWork("report.txt"))).toBe("1 ü");
      expect(() => m.run(inWork("missing.sh"), [])).toThrow(/missing\.sh on linux-x64 exited 127/);
    },
  );

  it.skipIf(process.platform === "win32")(
    "releases only under the hold's own mark, so one session's release never frees another's hold",
    () => {
      // A release act as the config's must be: it frees only the mark it is given.
      const holder = "arroxy-gate-1.0.0-dry-run-9";
      const m = machineOf("linux-x64", {
        ssh: ["true"],
        copy: ["true"],
        hold: ["true"],
        fresh: ["true"],
        release: ["bash", "-c", '[ "$1" = "$0" ] || { echo "held by $0" >&2; exit 1; }', holder],
      });
      expect(() => m.release(holder)).not.toThrow();
      expect(() => m.release("arroxy-gate-1.0.0-dry-run-1")).toThrow(
        new RegExp(`releasing linux-x64 exited 1: held by ${holder}`),
      );
    },
  );

  it.skipIf(process.platform === "win32")(
    "on a Windows machine, runs a script file by powershell -File, never an encoded command, each argument a double-quoted word, and refuses one cmd or PowerShell would expand",
    () => {
      const words = path.join(root, "words.txt");
      const m = machineOf("win-x64", {
        ssh: ["bash", "-c", 'printf "%s\\n" "$@" > "$0"', words],
        copy: ["true"],
        hold: ["true"],
        fresh: ["true"],
        release: ["true"],
      });
      m.run(inWork("a.exe.install.ps1"), ["arroxy-gate/a.exe", "arroxy-gate/app"]);
      const sent = fs.readFileSync(words, "utf8").split("\n").slice(0, -1);
      expect(sent).toContain("-File");
      expect(sent).not.toContain("-EncodedCommand");
      expect(sent).toEqual([
        ...scriptCommand("powershell"),
        '"arroxy-gate/a.exe.install.ps1"',
        '"arroxy-gate/a.exe"',
        '"arroxy-gate/app"',
      ]);
      expect(() => m.run(inWork("a.ps1"), ["$env:PATH"])).toThrow(/can't be passed/);
    },
  );

  it.skipIf(process.platform === "win32")(
    "a failed act's error carries what the machine said, so a held machine names its holder",
    () => {
      const m = machineOf("linux-x64", {
        ssh: ["true"],
        copy: ["true"],
        hold: ["bash", "-c", "echo 'held by lock: someone' >&2; exit 1"],
        fresh: ["true"],
        release: ["true"],
      });
      expect(() => m.hold("arroxy-gate-0.8.0-dry-run-1")).toThrow(/held by lock: someone/);
    },
  );

  it.runIf(process.platform === "win32")(
    "on Windows, puts files, runs a script by PowerShell with each argument as one word, hashes and reads a file, and runs the app as Node by the package's own script, which passes it the report's path made absolute, answering its exit code and what it printed",
    () => {
      // Stand-ins for Windows' sshd, whose shell here is cmd, reading the
      // words as one line in the user's home, and for scp into that home.
      const ssh = path.join(root, "ssh.mjs");
      fs.writeFileSync(
        ssh,
        [
          'import { spawnSync } from "node:child_process";',
          "const [home, ...words] = process.argv.slice(2);",
          'const r = spawnSync(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `"${words.join(" ")}"`], { cwd: home, stdio: "inherit", windowsVerbatimArguments: true });',
          "process.exit(r.status ?? 1);",
        ].join("\n"),
      );
      const copy = path.join(root, "copy.mjs");
      fs.writeFileSync(
        copy,
        [
          'import * as fs from "node:fs";',
          'import * as path from "node:path";',
          "const [home, ...from] = process.argv.slice(2);",
          "const to = from.pop();",
          "for (const f of from) fs.cpSync(f, path.join(home, to, path.basename(f)), { recursive: true });",
        ].join("\n"),
      );
      const m = machineOf("win-x64", {
        ssh: [process.execPath, ssh, home],
        copy: [process.execPath, copy, home],
        hold: ["cmd", "/c", "exit 0"],
        fresh: ["cmd", "/c", "exit 0"],
        release: ["cmd", "/c", "exit 0"],
      });
      const echo = path.join(local, "echo.ps1");
      fs.writeFileSync(echo, "$args | Set-Content -LiteralPath args.txt\nWrite-Output ran\n");
      const win = PACKAGES.find((p) => p.os === "win" && scriptsOf(p) !== undefined)!;
      const node = path.join(local, "a.node.ps1");
      fs.writeFileSync(node, scriptsOf(win)!.node.text);
      // A journey in Node mode: it says where it writes its report, on
      // stdout and stderr, and exits 1, as for a failed report.
      const journey = path.join(local, "journey.mjs");
      fs.writeFileSync(
        journey,
        [
          'import * as fs from "node:fs";',
          'const report = process.argv[process.argv.indexOf("--report") + 1];',
          "fs.writeFileSync(report, `${process.env.ELECTRON_RUN_AS_NODE} ü`);",
          "console.log(`out ${report}`);",
          'console.error("err");',
          "process.exit(1);",
        ].join("\n"),
      );
      m.put([echo, node, journey]);

      const odd = "it's a word with spaces";
      expect(m.run(inWork("echo.ps1"), [odd, "--two"]).trim()).toBe("ran");
      expect(fs.readFileSync(path.join(home, "args.txt"), "utf8").split(/\r?\n/)).toEqual([
        odd,
        "--two",
        "",
      ]);
      expect(m.sha256(inWork("echo.ps1"))).toBe(
        crypto.createHash("sha256").update(fs.readFileSync(echo)).digest("hex"),
      );
      const ran = m.attempt(inWork("a.node.ps1"), [
        process.execPath,
        inWork("journey.mjs"),
        "--report",
        inWork("report.txt"),
      ]);
      expect(ran.code).toBe(1);
      expect(ran.output.split(/\r?\n/).filter((l) => l !== "")).toEqual([
        `out ${path.join(home, inWork("report.txt"))}`,
        "err",
      ]);
      expect(m.read(inWork("report.txt"))).toBe("1 ü");
      expect(() => m.run(inWork("missing.ps1"), [])).toThrow(/missing\.ps1 on win-x64 exited/);
    },
  );
});
