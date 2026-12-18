/** Immutable AI persistence assets (PostgreSQL 17 baseline). */
export const AI_NATIVE_DATA_VERSION = "0.2.0";
export const AI_NATIVE_DATA_READABLE = { minInclusive: "0.2.0", maxExclusive: "0.3.0" } as const;
export const AI_NATIVE_DATA_SOURCE = {
  "commit": "a3ba65b408fbc1be97f0f6e1170330b256a1ab29",
  "file": "apps/api/prisma/schema.prisma",
  "sha256": "ba38e13d620d7fca3205410992e4d483f14d3ca6e8ccab532e035b7376b3b1af"
} as const;
export const AI_NATIVE_PRISMA_SCHEMA = {
  "file": "prisma/schema.prisma",
  "sha256": "9f6268101e60e67e7b1990c454176070e8b5034b04d59c7817ae331fd18b15b8"
} as const;
export const AI_NATIVE_DATA_PROVENANCE = {
  "file": "prisma/provenance.json",
  "sha256": "54e3245a1b12cc015f8a21d1323da1277bf1aa8722a5972690d14dd6a1e79604"
} as const;
export const AI_NATIVE_DATA_MIGRATIONS = [
  {
    "id": "ai-native.20261219000000-pg-initial",
    "file": "prisma/migrations/20261219000000_pg_ai_legacy_initial/migration.sql",
    "name": "platform-capability.ai-native.20261219000000-pg-initial",
    "originalName": "20261219000000_pg_ai_legacy_initial",
    "sha256": "e8059f6f6467fdf975267be768118b394717d12c67c166a7cf80b91f42a6447f"
  }
] as const;
