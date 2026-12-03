# ADR 0004 – Toolchain and framework versions

- Status: accepted
- Date: 2026-12-02

## Decision

| Component  | Version line    | Reason                                                                                                              |
| ---------- | --------------- | ------------------------------------------------------------------------------------------------------------------- |
| Node.js    | 26 LTS (26.9.0) | Active LTS since October 2026, supported into 2029; changed from 24 on 2026-12-03 to match the development machines |
| pnpm       | 10              | Workspaces, strict dependency isolation, build-script allow list                                                    |
| TypeScript | 5.9             | Fully supported by typescript-eslint and the frameworks below                                                       |
| Express    | 5               | Native async error propagation                                                                                      |
| Next.js    | 16 / React 19.2 | Current major; App Router; `proxy.ts`                                                                               |
| Prisma     | 6               | Mature PostgreSQL support; upgrade to Prisma 7 tracked as a separate change                                         |
| Zod        | 4               | Shared contracts and native JSON Schema output for OpenAPI                                                          |
| PostgreSQL | 17              | Current stable release supported by the managed and self-hosted options                                             |

Exact versions are pinned by `pnpm-lock.yaml`, which is committed. Upgrades are made in
dedicated pull requests with the full CI run.

## Consequences

The spec's "Node.js active LTS, exact version pinned at kickoff" is met by `.nvmrc`, the
`engines` field and the Docker base image `node:26.9.0-bookworm-slim`. Patch releases
(26.x) are adopted by updating these three places together.
