// The dev renderer's state gallery (`#gallery`): every state the startup
// screen shows, and the tray menu on this checkout's dev core and while it
// starts, so a design change is checked against all of them at once. The
// frames show the startup screen as a browser window does, without the
// app's own ways out such as Force stop.
import type { ReactNode } from "react";
import { type Connection, StoreProvider } from "@/store";
import { StartupScreen } from "./StartupScreen";
import { TrayMenu } from "./TrayMenu";

type NotReady = Exclude<Connection, { _tag: "ready" }>;
const startups: ReadonlyArray<[string, NotReady]> = [
  ["starting", { _tag: "starting" }],
  ["migrating", { _tag: "migrating", from: 3, to: 5 }],
  [
    "failed: database in use",
    {
      _tag: "failed",
      reason: {
        code: "database_in_use",
        message: "Another program is using the database",
        params: { path: "~/Library/Application Support/Arroxy/arroxy.db" },
      },
    },
  ],
  [
    "failed: newer database",
    {
      _tag: "failed",
      reason: {
        code: "database_newer",
        message: "The database is from a newer Arroxy (database version 7)",
        params: { schema: 7 },
      },
    },
  ],
  [
    "failed: a code this window lacks",
    { _tag: "failed", reason: { code: "disk_on_fire", message: "The disk is on fire" } },
  ],
  ["hung", { _tag: "hung" }],
  ["lost", { _tag: "lost" }],
  ["unreadable", { _tag: "unreadable" }],
  ["stopping", { _tag: "stopping" }],
  ["stopped", { _tag: "stopped" }],
  ["absent", { _tag: "absent" }],
];

export function Gallery() {
  return (
    <div className="flex h-svh flex-col gap-8 overflow-y-auto bg-muted/30 p-6">
      <h1 className="text-lg font-semibold">State gallery</h1>
      <section className="grid grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] gap-4">
        {startups.map(([name, c]) => (
          <Frame key={name} name={name}>
            <StoreProvider>
              <StartupScreen c={c} />
            </StoreProvider>
          </Frame>
        ))}
      </section>
      <section className="flex flex-wrap items-start gap-6">
        <Tray name="this checkout's dev core">
          <StoreProvider>
            <TrayMenu />
          </StoreProvider>
        </Tray>
        <Tray name="starting">
          <StoreProvider>
            <TrayMenu c={{ _tag: "starting" }} />
          </StoreProvider>
        </Tray>
      </section>
    </div>
  );
}

const Frame = ({ name, children }: { name: string; children: ReactNode }) => (
  <figure className="flex flex-col gap-1">
    <figcaption className="font-mono text-xs text-muted-foreground">{name}</figcaption>
    <div className="h-80 overflow-hidden rounded-lg border bg-background">{children}</div>
  </figure>
);

const Tray = ({ name, children }: { name: string; children: ReactNode }) => (
  <figure className="flex flex-col gap-1">
    <figcaption className="font-mono text-xs text-muted-foreground">tray: {name}</figcaption>
    {children}
  </figure>
);
