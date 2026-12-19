/** 当前 PostgreSQL 17 基线与不可变摘要；纯数据清单，不加载路由、领域服务或选装 SDK。 */
export const MULTIMODAL_MIGRATION = { id: "multimodal.postgres.initial", file: "migrations/001-postgres-baseline.sql",
  sha256: "7366bf68f7d4d0b8b9b06ae773e93108c981121aadc33b789bc42b25cd706986" } as const;
export const MULTIMODAL_MIGRATIONS = [MULTIMODAL_MIGRATION, {
  id: "multimodal.postgres.v2.business", file: "migrations/002-postgres-business.sql",
  sha256: "1254bdfe17b813a971393d0a8b374919ba61cbf6ea955440739be4c375fe6b84"
}] as const;
