import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { devSignIn, storeMisplaced } from "../src/cookies.ts";

const temp = (prefix: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// A store's rules are the same on a Mac, where the maintainer keeps one; the
// gate has no Mac, so the case runs as one on every runner.
const onMac = () => {
  const was = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "darwin" });
  onTestFinished(() => {
    if (was !== undefined) Object.defineProperty(process, "platform", was);
  });
};

describe("storeMisplaced", () => {
  it("takes a folder outside every git worktree, on a Mac too, and refuses a relative path and a folder inside a worktree, even through a symlink", () => {
    onMac();
    const outside = temp("store-");
    const worktree = temp("repo-");
    fs.writeFileSync(path.join(worktree, ".git"), "gitdir: elsewhere\n");
    const inside = path.join(worktree, "cookies");
    fs.mkdirSync(inside);
    const link = path.join(temp("link-"), "cookies");
    fs.symlinkSync(inside, link, "junction");
    const at = (store: string | undefined) =>
      storeMisplaced(store === undefined ? {} : { ARROXY_DEV_COOKIES: store }) !== undefined;
    expect(at(outside)).toBe(false);
    expect(at(undefined)).toBe(false);
    expect(at(inside)).toBe(true);
    expect(at(link)).toBe(true);
    expect(at("cookies")).toBe(true);
    expect(at("keychain:arroxy-dev-cookies")).toBe(true);
  });
});

describe("devSignIn", () => {
  it("finds a site's cookies.txt in a folder store, nothing for a site it holds no file for, and nothing in a store inside a git worktree", () => {
    const store = temp("store-");
    const file = path.join(store, "youtube.txt");
    fs.writeFileSync(file, "# Netscape HTTP Cookie File\n");
    expect(devSignIn("youtube", { ARROXY_DEV_COOKIES: store })).toEqual({
      _tag: "file",
      path: file,
    });
    expect(devSignIn("bandcamp", { ARROXY_DEV_COOKIES: store })._tag).toBe("none");

    const worktree = temp("repo-");
    fs.mkdirSync(path.join(worktree, ".git"));
    fs.writeFileSync(path.join(worktree, "youtube.txt"), "# Netscape HTTP Cookie File\n");
    expect(devSignIn("youtube", { ARROXY_DEV_COOKIES: worktree })._tag).toBe("none");
  });
});
