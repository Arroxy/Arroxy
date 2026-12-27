import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { fetched } from "./fetch.ts";

// Bug: one source file whose server didn't answer once failed the whole build.
it("asks again for a file its server broke off or was too busy to send, and not for one it doesn't have", async () => {
  const asked: Array<string> = [];
  const server = http.createServer((q, r) => {
    const nth = asked.push(q.url!);
    if (q.url === "/none") return void r.writeHead(404).end();
    if (nth === 1) return void r.destroy();
    if (nth === 2) return void r.writeHead(503).end();
    if (nth === 3) {
      r.writeHead(200, { "content-length": 9 });
      return void r.write("half", () => r.destroy());
    }
    r.end("the whole");
  });
  await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
  try {
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const text = (a: Response) => a.text();
    const o = { pinned: true, rounds: 4, pause: 0 };
    expect(await fetched(`${at}/file`, text, o)).toBe("the whole");
    expect(asked).toHaveLength(4);
    await expect(fetched(`${at}/none`, text, o)).rejects.toThrow("HTTP 404");
    expect(asked).toHaveLength(5);
  } finally {
    server.close();
  }
});
