---
status: accepted
---

# One daemon per user

Arroxy's core runs as one daemon per user, a process of its own that every client, the app's renderer included, reaches only through the contract, and that quitting the app stops. Downloads outlive any window, every client sees one queue, and the process boundary keeps product rules out of the shell, where a core in Electron's main process would let calls slip past the contract. Tying the daemon to Quit, rather than to an idle timer or to the client that started it, gives every client the same lifetime with no race against one that is connecting.
