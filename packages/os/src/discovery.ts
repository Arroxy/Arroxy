// The discovery file: how a client finds the daemon of a data folder
// (ARCHITECTURE.md, Daemon, "The discovery file").  Its location and fields
// are frozen from release 1 (ARCHITECTURE.md, Contract and handshake,
// "Every connection opens with a frozen handshake").  The daemon writes it;
// clients only read it.

import * as fs from "node:fs";
import * as path from "node:path";

export interface Discovery {
  readonly format: 1;
  readonly endpoint: string; // the socket or named pipe
  readonly pid: number;
  // The daemon's runtime start by its own clock, after the OS made its
  // process, in whole epoch milliseconds, asking the OS nothing.
  readonly pidStartedAt: string;
  readonly startId: string; // rotated at each start
  readonly token: string; // rotated at each start
}

export const discoveryPath = (dataFolder: string) => path.join(dataFolder, "discovery.json");

// The file's fields; `none` when there is no file, which only the daemon
// that wrote it removes; `unreadable` when the file is there but can't be
// read, as while another program holds it open on Windows, or lacks a field.
export const discoveryFile = (dataFolder: string): Discovery | "none" | "unreadable" => {
  let text: string;
  try {
    text = fs.readFileSync(discoveryPath(dataFolder), "utf8");
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? "none" : "unreadable";
  }
  try {
    const d = JSON.parse(text) as Discovery;
    const strings = [d.endpoint, d.pidStartedAt, d.startId, d.token];
    return strings.every((s) => typeof s === "string") && Number.isSafeInteger(d.pid)
      ? d
      : "unreadable";
  } catch {
    return "unreadable";
  }
};

// The file's fields, or undefined when there is none or it can't be read.
export const readDiscovery = (dataFolder: string): Discovery | undefined => {
  const d = discoveryFile(dataFolder);
  return typeof d === "string" ? undefined : d;
};
