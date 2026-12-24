// A size or a speed as a person types it, wherever a client sends one.
import { expect, it } from "vitest";
import { contractJsonSchema } from "@arroxy/contract/served";
import { bytesOf } from "../src/bytes.ts";
import { typedBytes } from "../src/typedBytes.ts";

it("reads a typed size in the units file managers show, in binary ones with an i, and takes neither bits nor other text", () => {
  for (const [text, bytes] of [
    ["5000", 5000],
    ["5M", 5_000_000],
    ["1,5 GB", 1_500_000_000],
    ["2.5 MB/s", 2_500_000],
    ["5MiB", 5 * 1024 * 1024],
    ["700 bytes", 700],
    // A line's speed is in bits: eight times less than it reads as.
    ["50Mb/s", undefined],
    ["1,500", undefined],
    ["1,500K", undefined],
    ["5X", undefined],
    ["", undefined],
  ] as const)
    expect(bytesOf(text), text).toBe(bytes);
});

it("sends a typed size as bytes where the contract takes one, a plan's draft included, and leaves a link or a name that reads like one", () => {
  const read = typedBytes(contractJsonSchema);
  const add = (min: unknown) => ({
    key: "k",
    inputs: [{ _tag: "link", url: "5M" }],
    choices: { "filter.size": { min } },
  });
  expect(read("add", add("10M"))).toEqual(add(10_000_000));
  expect(read("plan", { of: { _tag: "add", ...add("10M") } })).toEqual({
    of: { _tag: "add", ...add(10_000_000) },
  });
  const edit = (speed: unknown) => ({
    batch: [
      { ref: { _tag: "setting", key: "speed_limit" }, patch: { value: speed } },
      { ref: { _tag: "profile", key: "p" }, patch: { name: "5M" } },
    ],
  });
  expect(read("edit", edit("1.5M"))).toEqual(edit(1_500_000));
});
