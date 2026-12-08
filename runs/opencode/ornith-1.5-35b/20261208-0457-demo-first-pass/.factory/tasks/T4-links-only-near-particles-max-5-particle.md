# T4 — Links: only near particles (max ~5/particle), gradient transparency (bright at ends, quiet mid), per-link flicker phase, uniform-stride decimation (20% density -> whole shape readable), no ropes; focused-node link soft (alpha 0.15-0.42, pulsing dash-flow, faint glow) does not cover scene

- статус: todo
- роль: lead
- scope: src/engine/scene.ts renderLinks
- DoD: no long straight lines across scene; density slider decimates uniformly; at 20% shape reads fully; focused link soft and pulsing, rule near-only never broken
