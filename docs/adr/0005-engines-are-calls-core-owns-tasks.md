---
status: accepted
---

# Engines are calls; the core owns tasks

An engine is a set of calls that keeps no task's state between them beyond its own resume notes, and Tasks owns each task's state. A task's state machine then exists once, so no engine can disagree with it, and pause, a crash and an update all resume the same way. Engines that own jobs would suit long-running tools and keep a torrent's peers across a pause, at the cost of two state machines kept in step. Of torrents, whose state no task holds, the torrents module owns it (`0018-a-torrent-is-a-record-of-its-own.md`).
