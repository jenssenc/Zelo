/** 原 Native 的数据库失败必须退出事务，不能变成待核而继续读写；不判定是否可重发。 */
const prismaFailures = new Set([
  "PrismaClientKnownRequestError", "PrismaClientUnknownRequestError", "PrismaClientInitializationError",
  "PrismaClientRustPanicError", "PrismaClientValidationError"
]);
const sqlState = (value: unknown) => typeof value === "string"
  && (/^P\d{4}$/.test(value) || /^[0-9A-Z]{5}$/.test(value) && /\d/.test(value));

/** Prisma 模型写入和原生 PG 语句分别报告 P2002 和 SQLSTATE 23505。 */
export function isMultimodalUniqueViolation(error: unknown): boolean {
  const failure = error as { code?: string; meta?: { code?: string } } | null;
  return failure?.code === "P2002" || failure?.code === "23505"
    || failure?.code === "P2010" && failure.meta?.code === "23505";
}

/** 保留实际 Prisma/PG 原错误；其他业务缺失仍由原服务按原码处理。 */
export function rethrowMultimodalPostgresFailure(error: unknown): void {
  const seen = new Set<object>();
  let current = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const failure = current as { name?: unknown; code?: unknown; errorCode?: unknown; cause?: unknown };
    if (typeof failure.name === "string" && prismaFailures.has(failure.name)
      || sqlState(failure.code) || sqlState(failure.errorCode)) throw current;
    current = failure.cause;
  }
}
