---
status: accepted
---

# Every request goes out on the user's route

Every request Arroxy makes goes out on the user's route, the thumbnails clients show and Arroxy's own updates included, which the core fetches for them. A user behind a proxy must never reach a site outside it, which a window loading a thumbnail itself, or electron-updater downloading through Chromium's session, where a SOCKS proxy with a password can't work, would break. With one owner, the phone web app also gets the same pictures over its one connection.
