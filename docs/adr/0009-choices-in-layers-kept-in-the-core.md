---
status: accepted
---

# Choices in layers, kept in the core

Every setting, profile and subscription lives in the core, typed in the contract, as choices that layers set one field at a time, each profile a stable key over immutable versions. A phone, a browser or an agent reaches a server core's state only through the contract. With one choice per field a layer overrides only what it sets, so a default that prefers HDR never drops a profile's height cap, and with versions an edit to a profile never moves queued work.
