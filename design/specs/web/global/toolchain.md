# Toolchain Spec

language: ts
packageManager: yarn
adapter: static

notes:
- Static, so the same build serves from sereus.org or from anyone's own copy (navigation.md).
- Builds on `packages/core` as `apps/mobile` does, with a web host after sereus's `reference-app-web`
  (docs/STATUS.md, Phase 9).
