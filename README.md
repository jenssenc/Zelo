# Tandem

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="packages/platform-admin/public/brand/tandem-logo-white.svg">
  <img src="packages/platform-admin/public/brand/tandem-logo-black.svg" alt="Tandem" width="228">
</picture>

**Open-source, Agent-first multi-tenant Business OS foundation for autonomous Business Cores.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/JinPen-G/Zelo?label=Base&color=0F766E)](https://github.com/JinPen-G/Zelo/releases/latest)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.12-339933.svg)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6.svg)](package-lock.json)
[![NestJS](https://img.shields.io/badge/NestJS-10-E0234E.svg)](apps/platform-api/README.md)
[![React](https://img.shields.io/badge/React-19-61DAFB.svg)](apps/platform-admin/README.md)

**English** | [简体中文](README.zh-CN.md)

---

Foundation models solve general reasoning; **Tandem** solves how reasoning executes safely inside real enterprise operations.

Tandem provides an industry-agnostic multi-tenant kernel (identity, org RBAC, cross-Core object references, transactional events, Model Gateway, and shared UI shell) onto which vertical domains—Rental, CRM, Multimodal/TMS, Ticketing, or custom packages—mount as isolated **Business Cores**. Every installed Core acts simultaneously as:

1. **A structured capability pack for Agents** — exposing typed `read / simulate / draft / commit` capabilities, mandatory domain checkpoints, and versioned proposal targets under enterprise-governed templates.
2. **A complete operational GUI for humans** — mounted in the same unified shell beneath the Agent Workbench for supervision, approval, manual takeover, or zero-AI operation without re-login.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/media/zelo-agent-workbench-dark.png">
    <img src=".github/media/zelo-agent-workbench-light.png" alt="Tandem Workspace" width="100%">
  </picture>
</p>

## Architecture

```mermaid
flowchart TD
  Actor[Human & Org Policy · Goals, Constraints, Approvals, Takeover] --> Workbench[Agent Workbench · Primary Entry & Results Side Panel]
  Actor --> GUI[Business Management GUI · Full Manual Operations]
  Workbench --> Runtime[AI Native Runtime · GoalSpec, Bounded PlanGraph, Recovery & Verification]
  Runtime --> Cap[Governed Capability Layer · Discovery, Live ACLs, Proposals & OAuth MCP]
  GUI --> Cap
  Cap --> Cores[Autonomous Business Cores · Rental / CRM / Tickets / Custom Cores]
  Kernel[Tandem Kernel · Multi-Tenancy, Org RBAC, CoreObjectReference, Reliable Events, Model Gateway, Audit]
  Kernel -.Shared Authority.-> Runtime
  Kernel -.Shared Authority.-> Cap
  Kernel -.Shared Authority.-> Cores
```

### Core Design Invariants

- **Zero-Core Kernel & Data Sovereignty**: `platform-*` and `core-*` define zero industry tables ([public schema](apps/platform-api/prisma/schema.prisma)). The base builds, runs, and exports with zero Cores installed. Each Core owns its PostgreSQL tables, raw SQL migrations, pricing/state rules, and write transactions.
- **Reference ≠ Authority**: [`CoreObjectReference`](packages/core-contracts/src/reference.ts) standardizes cross-Core addressing without granting access. Exploratory cross-Core candidates stay read-only until confirmed as explicit `CollaborationMapping`; every cross-Core read or handoff re-verifies live membership and object/field ACLs on both source and target Cores.
- **Two-Tier Planning with Rigid Checkpoints**: Cores declare non-bypassable domain checkpoints (e.g., capacity verification and human approval before splitting orders); Runtime plans bounded DAGs (`GoalSpec` → `PlanGraph`) within tenant-tightened capability policies and supports partial re-planning while freezing settled step receipts.
- **Hot/Cold Execution Split**: `read / simulate / draft` run through snapshot reads and request-scoped ACL projection for interactive streaming; `Proposal`, Model Gateway budget accounting, and Core `commit` enforce fencing leases, CAS, payload-hash approval binding, and original-receipt reconciliation (`unknown` states reconcile against original receipts—never blind retries).
- **Pinned Lifecycle & Opt-In AI**: Base and Cores upgrade or roll back independently via `CORE_DEPLOYMENT_LOCK`. AI Native and OAuth MCP are opt-in; the operational GUI never depends on model availability.

## Workspace Layout

Stack: **TypeScript 5.9 · NestJS 10 · React 19 · Vite 8 · Tailwind CSS 4 · UIArc · Prisma 5.22 · PostgreSQL 17** (npm workspaces).

```text
apps/
  platform-api / platform-admin      # Standalone zero-Core API & Web hosts
  rental-api   / rental-admin        # Single-Core Rental hosts
  crm-api      / crm-admin           # Explicit CRM & Rental+CRM multi-Core hosts
  example-tickets-*                  # Minimal 3-table / 4-page reference hosts
packages/
  core-contracts / core-host         # Core manifest, capability/UI/data contracts, validator & kernel
  platform-contracts / platform-*    # Multi-tenant auth, RBAC, events/automation, commerce & React shell
  ai-native-* / mcp-server           # Opt-in Runtime, Model Gateway, budget ledger & OAuth MCP server
  ui-arc / ui-motiq / ui-tablecn     # Shared design system, motion primitives & data table sources
  rental-core / crm-core             # First-party Business Cores developed in-workspace
  example-tickets-core / example-records-core
clients/
  harness-plugin                     # Client-side MCP / Harness integration
```

The current PostgreSQL delivery uses L1: public services, selected Cores, and optional AI/MCP share the host database and transaction. Supported hosts may select an empty schema through the PostgreSQL URL. Separate pools and hosts (L2/L3) belong to UB-DND and require their own delivery; a URL change does not establish those boundaries.

Module documentation: [Core Hard Integration Standard](packages/core-contracts/CORE_INTEGRATION_STANDARD.md) · [Core Integration Guide](packages/core-contracts/README.md) · [Platform Server](packages/platform-server/README.md) · [Platform Admin Shell](packages/platform-admin/README.md) · [Events & Automation](packages/platform-server/src/modules/automation/README.md) · [Business Components](packages/platform-server/src/modules/business-components/README.md) · [AI Native Server](packages/ai-native-server/README.md) · [MCP Server](packages/mcp-server/README.md).

<a id="本地运行"></a>

## Quick Start

Prerequisites: **Node.js >= 22.12** · **npm** · **PostgreSQL 17**.

### 1. Zero-Core Base

Provision an empty PostgreSQL 17 database (`zelo_platform_*`) and export `ZELO_PLATFORM_DATABASE_URL`, `AUTH_TOKEN_SECRET` (>= 32 bytes), and `SEED_PLATFORM_PASSWORD` (>= 8 chars, alphanumeric). Use a `postgresql://` connection URL; an explicitly selected schema must also be empty:

```bash
npm ci
npm run db:generate && npm run build
npm run db:migrate:deploy && npm run db:initialize
npm run dev:platform
```

Web listens on `http://127.0.0.1:5176` and API on `http://127.0.0.1:3091` (`platform / admin`). Manage tenants, org RBAC, encrypted integrations, and `/platform/core-packages`.

### 2. Monorepo Development (Base + Rental + CRM)

Configure `DATABASE_URL`, `AUTH_TOKEN_SECRET`, and `INTEGRATION_SECRET_KEY` in `.env.development.local`. Dev startup never auto-migrates, seeds, or resets existing databases:

```bash
npm ci
npm run dev:prepare
npm run dev:migration-status   # Run `npm run dev:migrate` only after backup & explicit approval
npm run dev                    # Web: http://127.0.0.1:5175 | API: http://127.0.0.1:3000
```

Frontend TSX/CSS hot-reloads via Vite; contract or backend edits rebuild and verify package boundaries before restarting. Third-party Cores installed from GitHub (`zelo-core` topic) are unpacked immutably under `<install-root>/<coreId>-<version>-<sha256>` and wired via deployment locks without touching `packages/`. See [apps/platform-api](apps/platform-api/README.md) and [README.zh-CN.md](README.zh-CN.md#同仓开发-rental-与-crm) for host configuration details.

### macOS Launcher

Run [start-dev.sh](start-dev.sh) from the project directory, or double-click [start-dev.command](start-dev.command) in Finder:

```bash
./start-dev.sh                       # Workspace hosts; keep the terminal open, Ctrl+C to stop
./start-dev.sh --check               # Check dependencies without loading environment files
./start-dev.sh --install --prepare   # Install from the root lock, prepare, then start
./start-dev.sh --platform            # Zero-Core base
```

Use `--api` or `--admin` for one host, `--root <directory>` to select a complete PostgreSQL checkout, and `--dry-run` to inspect the selected directory and commands. The launcher adds common Node.js and Postgres.app 17 tool locations and reuses the host configuration and development checks above. Dependency installation and preparation require their respective flags. The host's existing configuration governs database operations. If the local root contains an old source snapshot, the launcher selects the Git-registered `codex/uxd-wave-one` integration worktree first, then `codex/postgresql-migration-032` when available.

## Build a Business Core

Attach a new domain Core without modifying `platform-*` or `core-*`—full walkthrough in [packages/core-contracts](packages/core-contracts/README.md#五步快速接入):

1. **Manifest & SQL**: Scaffold with `create.js` or follow [example-tickets-core](packages/example-tickets-core/README.md) (`core.manifest.json` + standalone SQL migrations).
2. **Domain API & Events**: Reuse host auth/ALS and transactional event handoff; generate validation and `openapi.json` from a single schema.
3. **UI & Optional AI**: Mount pages via `CorePage` / `CoreList` / `useCoreForm` ([UI & token contract](packages/platform-admin/src/core/README.md#ui-与-token-接入)), and optionally export governed AI capabilities/templates.
4. **Verify & Pin**: Validate package compliance with `check.js`, pin in `CORE_DEPLOYMENT_LOCK`, apply migrations, and grant at tenant → member levels.

```bash
npm run build -w @rental-os/core-contracts
npm run core:gate -- packages/<core-dir> --verify-exports
node packages/core-contracts/dist/capabilities.js --query SaveButton --json
node packages/core-contracts/dist/check.js <core-dir> --host <host-json> --json
npm run export:platform -- --repo . --repository https://github.com/JinPen-G/Zelo --commit <full-sha> --out zelo-platform.tgz
```

## Verification & Compatibility

- **Checks**: `npm run lint` · `npm run build` · `npm run contract:validate` · `npm run dto:validate` · `node scripts/check-selected-prisma-types.cjs --mode <platform|rental|rental-ai>` · deployment & packaging docs in [scripts/ops/deployment](scripts/ops/deployment/README.md).
- **Release Identity**: Discovery uses GitHub topic `zelo-core`. Official base manifests retain `https://github.com/JinPen-G/Nativark` as stable `source.repository`, `zelo-*` wire formats, and `@rental-os/*` package scopes for upgrade lock compatibility ([details](packages/core-contracts/README.md#stable-release-source)).

## Contributing, Security & License

- **Contributing**: Keep `platform-*` and `core-*` strictly domain-agnostic. Coding agents must read [AGENTS.md](AGENTS.md) ([CLAUDE.md](CLAUDE.md)) before editing.
- **Security**: Report auth, tenant-isolation, credential, or Core-boundary issues via **GitHub Private Vulnerability Reporting**—never in public Issues.
- **License**: **[MIT](LICENSE)** (formerly Zelo / Nativark). Third-party notices: [UIArc](packages/ui-arc/LICENSE) · [Motiq](packages/ui-motiq/LICENSE) · [Tablecn](packages/ui-tablecn/README.md) · [Animate UI](packages/platform-admin/src/components/animate-sidebar/LICENSE.md).
