# ADR 0004 – Toolchain and framework versions

- Status: accepted
- Date: 2026-12-02

## Decision

| Component  | Version line    | Reason                                                                                                                                                                                          |
| ---------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js    | 26 LTS (26.9.0) | Active LTS since October 2026, supported into 2029; changed from 24 on 2026-12-03 to match the development machines                                                                             |
| pnpm       | 10              | Workspaces, strict dependency isolation, build-script allow list                                                                                                                                |
| TypeScript | 5.9             | Fully supported by typescript-eslint and the frameworks below                                                                                                                                   |
| Express    | 5               | Native async error propagation                                                                                                                                                                  |
| Next.js    | 16 / React 19.2 | Current major; App Router; `proxy.ts`                                                                                                                                                           |
| Prisma     | 7 (7.10.1)      | `prisma-client` generator and node-postgres driver adapter; 7.10.1 is the first stable release whose CLI uses the patched `deepmerge-ts` 8 (GHSA-ggr8-5vv4-36mx). Upgraded from 6 on 2026-12-03 |
| Zod        | 4               | Shared contracts and native JSON Schema output for OpenAPI                                                                                                                                      |
| PostgreSQL | 17              | Current stable release supported by the managed and self-hosted options                                                                                                                         |

Exact versions are pinned by `pnpm-lock.yaml`, which is committed. Upgrades are made in
dedicated pull requests with the full CI run.

## Consequences

The spec's "Node.js active LTS, exact version pinned at kickoff" is met by `.nvmrc`, the
`engines` field and the Docker base image `node:26.9.0-bookworm-slim`. Patch releases
(26.x) are adopted by updating these three places together.

## Dependency security overrides

`package.json` → `pnpm.overrides` forces `effect` to 3.22.1 or later (GHSA-7589-6fvf-x4pw), because
Prisma 7.10.1 still pins 3.20.0. Remove the override once Prisma ships a patched `effect`; check
with `pnpm why effect`.
