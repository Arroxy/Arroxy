---
status: accepted
---

# A frozen handshake and one contract number

Every connection opens with a handshake outside `effect/rpc` whose frames never change shape, and a session opens only when both sides have the same integer contract version, which only a breaking change bumps. Because `effect/rpc` is tagged unstable, the calls that must outlive every release, telling which side is older and stopping or updating an older daemon, can't depend on its framing. The app and its daemon ship together, so an exact match costs nothing locally, and a number that moves only on breaking changes keeps remote clients working across releases.
