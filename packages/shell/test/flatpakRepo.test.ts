// The descriptors a release's feed serves beside the Flatpak's repo
// (flatpak.ts `repoDescriptors`): what `flatpak install --user <url>`
// reads to add the repo and trust its key.

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { repoDescriptors } from "../package/flatpak.ts";

// Captured 2026-11-20 from old Arroxy's repo, the one its installs trust:
// `curl -s https://antonio-orionus.github.io/Arroxy/flatpak/arroxy.flatpakrepo`.
const old = fs.readFileSync(
  path.join(import.meta.dirname, "fixtures/old-arroxy.flatpakrepo"),
  "utf8",
);

const field = (text: string | undefined, name: string) =>
  new RegExp(`^${name}=(.*)$`, "m").exec(text ?? "")?.[1];

it("a release's Flatpak descriptors install from the repo at its feed's flatpak/ address, on old Arroxy's branch, trusting old Arroxy's repo key and no other", () => {
  const d = repoDescriptors("https://updates.example/");
  const ref = d.get("io.github.antonio_orionus.Arroxy.flatpakref");
  const repo = d.get("arroxy.flatpakrepo");
  expect({
    repo: field(repo, "Url"),
    ref: field(ref, "Url"),
    name: field(ref, "Name"),
    branch: field(ref, "Branch"),
    // flatpak keeps a key file's last value, so each holds one.
    keys: [repo, ref].map((text) => [...(text ?? "").matchAll(/^GPGKey=(.*)$/gm)].map((m) => m[1])),
  }).toEqual({
    repo: "https://updates.example/flatpak/repo/",
    ref: "https://updates.example/flatpak/repo/",
    name: "io.github.antonio_orionus.Arroxy",
    branch: "master",
    keys: [[field(old, "GPGKey")], [field(old, "GPGKey")]],
  });
});
