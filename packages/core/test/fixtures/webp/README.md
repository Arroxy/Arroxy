# WebP fixtures

Copied from the feedback intake's own fixtures (its `test/fixtures/`, where its README has the same account): captured 2026-11-25 from Chromium 156.0.8078.4 (Playwright's build) with `canvas.toBlob("image/webp", 0.85)` on a 640x400 canvas, transparent (`chromium-alpha.webp`) and opaque (`chromium-opaque.webp`), and with quality 1 on a 64x40 transparent canvas (`chromium-lossless.webp`). Chromium always adds an ICCP chunk, so the intake refuses these as they are.

`stripped-*.webp` are the same files with their ICCP, EXIF and XMP chunks dropped, those flags cleared in the VP8X chunk and the RIFF length fixed (a container edit, no decoding), made by the intake's `strip.mjs`. Each decodes in Chromium. The core's output for each `chromium-*` file must equal its `stripped-*` file byte for byte.
