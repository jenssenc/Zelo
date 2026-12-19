/** 只投影公共宿主启动时交给原Client的数值，不输出连接身份/口令，不猜测驱动默认或新增worker。 */
import type { DiagnosticRuntimeSettings } from "@rental-os/platform-contracts/diagnostics";

export const DIAGNOSTIC_TRANSACTION_OPTIONS = Object.freeze({ isolationLevel: "RepeatableRead" as const,
  maxWait: 2000, timeout: 45000 });

export function readDiagnosticRuntimeSettings(rawDatabaseUrl: string | undefined, selectedHost: boolean): DiagnosticRuntimeSettings {
  const settings: DiagnosticRuntimeSettings = { activation: "restart", database: { connectionLimit: null,
    poolTimeoutSeconds: null, connectTimeoutSeconds: null, source: "unavailable", unspecified: "driver_default_not_observed" },
    diagnosticTransaction: { isolationLevel: DIAGNOSTIC_TRANSACTION_OPTIONS.isolationLevel,
      maxWaitMs: DIAGNOSTIC_TRANSACTION_OPTIONS.maxWait, timeoutMs: DIAGNOSTIC_TRANSACTION_OPTIONS.timeout },
    worker: selectedHost ? { state: "host_observation_required", concurrency: null, dueBatchLimit: null, automaticDispatch: null }
      : { state: "manual_only", concurrency: 1, dueBatchLimit: 10, automaticDispatch: false } };
  try {
    const url = new URL(rawDatabaseUrl ?? "");
    if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") return settings;
    const read = (name: string, minimum: number) => {
      const values = url.searchParams.getAll(name);
      if (!values.length) return null;
      const value = Number(values[0]);
      if (values.length !== 1 || !/^(0|[1-9][0-9]*)$/u.test(values[0])
        || !Number.isSafeInteger(value) || value < minimum || value > 2147483647) throw new Error("unsupported_database_setting");
      return value;
    };
    settings.database = { connectionLimit: read("connection_limit", 1), poolTimeoutSeconds: read("pool_timeout", 0),
      connectTimeoutSeconds: read("connect_timeout", 0), source: "startup_configuration", unspecified: "driver_default_not_observed" };
  } catch { /* 无可靠范围只返回未观察，不把异常中的连接资料送给诊断。 */ }
  return settings;
}
