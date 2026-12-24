// Records what Chromium says of a computer's graphics: how it draws, before
// and after it has looked (`first`, `status`), its full report (`info`), or
// that it refused one, and when each came, in ms from Electron's start.
// Run it by hand on each kind of computer, with the Electron the app ships:
//
//   GPU_OUT=<file> electron capture-graphics.cjs
//
// and put its output into chromium-graphics.json under that computer's name.
const { app } = require("electron");
const { writeFileSync } = require("node:fs");

const started = Date.now();
const out = { at: {} };
app.on("gpu-info-update", () => {
  out.at.update ??= Date.now() - started;
});
app.whenReady().then(async () => {
  out.at.ready = Date.now() - started;
  out.first = app.getGPUFeatureStatus();
  await new Promise((ok) => setTimeout(ok, 1500));
  out.status = app.getGPUFeatureStatus();
  try {
    out.info = await app.getGPUInfo("complete");
  } catch (e) {
    out.refused = String(e);
  }
  out.at.report = Date.now() - started;
  out.electron = process.versions.electron;
  out.chrome = process.versions.chrome;
  writeFileSync(process.env.GPU_OUT, JSON.stringify(out, null, 1));
  app.quit();
});
