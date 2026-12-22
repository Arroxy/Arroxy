// The action's inputs, as its environment gives them, passed to the client.
import * as fs from "node:fs";
import * as path from "node:path";
import { download, unzip, upload, zip } from "../../../scripts/ci-artifact.ts";

const input = (name) => process.env[`INPUT_${name.toUpperCase()}`] ?? "";
const names = input("name")
  .split("\n")
  .map((n) => n.trim())
  .filter((n) => n !== "");
try {
  if (input("upload") !== "") {
    const folder = input("upload");
    const files = fs
      .readdirSync(folder, { withFileTypes: true })
      .filter((f) => f.isFile())
      .map(({ name }) => ({ name, data: fs.readFileSync(path.join(folder, name)) }));
    if (files.length === 0 || names.length !== 1) throw new Error(`nothing to upload in ${folder}`);
    await upload(names[0], zip(files), Number(input("days")));
    console.log(`${names[0]}: ${files.map((f) => f.name).join(", ")}`);
  } else {
    const folder = input("download");
    fs.mkdirSync(folder, { recursive: true });
    for (const name of names) {
      const bytes = await download(name).catch((e) => {
        if (!e.message.includes("has no artifact")) throw e;
        console.log(`${name}: ${e.message}`);
      });
      if (bytes === undefined) continue;
      for (const f of unzip(bytes)) {
        // A name is a file of the folder, never a way out of it.
        if (path.basename(f.name) !== f.name) throw new Error(`${name} holds ${f.name}`);
        fs.writeFileSync(path.join(folder, f.name), f.data);
      }
      console.log(`${name}: written`);
    }
  }
} catch (e) {
  console.error(`run-files: ${e.message}`);
  process.exitCode = 1;
}
