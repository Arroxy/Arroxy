import { spawn } from "node:child_process";

const RUN = `
const [module, name, args] = process.argv.slice(1);
const answer = await (await import(module))[name](...JSON.parse(args));
process.send({ answer }, () => process.disconnect());
`;

/**
 * Calls the function `name` that the module at the URL `module` exports, in a
 * Node process of its own, and answers what it answers; both ways only what
 * JSON holds.  Rejects when it throws, its error printed.
 *
 * For a build in tests: Vite's bundler takes about 2 GB beside Node's own heap
 * for a few seconds, and a process that ran one keeps them until it ends.
 * Vitest's own lasts as long as the run, so a build in it took a quarter of a
 * CI runner's memory from every test.
 */
export const apart = <T = void>(
  module: string,
  name: string,
  ...args: ReadonlyArray<unknown>
): Promise<T> =>
  new Promise((done, failed) => {
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", RUN, module, name, JSON.stringify(args)],
      { stdio: ["ignore", "inherit", "inherit", "ipc"], windowsHide: true },
    );
    let said: { readonly answer?: T } | undefined;
    child.on("message", (m) => (said = m as { readonly answer?: T }));
    child.on("error", failed);
    child.on("close", (code, signal) => {
      if (code === 0 && said !== undefined) done(said.answer as T);
      else failed(new Error(`${name} of ${module} ended with ${signal ?? code}`));
    });
  });
