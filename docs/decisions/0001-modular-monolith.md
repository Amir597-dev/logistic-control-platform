# ADR 0001 – Modular monolith with separate web and API containers

- Status: accepted (technical specification v1.1, section 2.1)
- Date: 2026-12-02

## Context

The quoted scope (8–10 weeks, one company, ~50 concurrent users) needs strong transactional
consistency across orders, waybills and finance, and clear boundaries so each phase can be
accepted and frozen independently.

## Decision

One Express API containing all business modules, one PostgreSQL database, and a separate
Next.js web container. Modules communicate through their `index.ts` public interfaces; the
boundaries are enforced automatically (`scripts/check-architecture.mjs`). The API is the only
writer of business data.

## Consequences

- Cross-module changes (for example, a waybill updating an order status) run in one database
  transaction.
- One deployment unit for the business logic keeps operations simple for the client.
- Reporting or document generation can later move to a worker process using the same modules
  if measured load requires it. Microservices are not justified for this scope.
