/** 浏览器与根Guard只消费同源路由声明，不加载Nest、仓储或服务工厂。 */
import { MULTIMODAL_EXCEPTIONS_HTTP } from "./http";
import { EXCEPTION_EXECUTION_HTTP } from "./execution-http";
import { REVERSE_RETURN_HTTP } from "./reverse-return-http";
import { REVERSE_CUSTODY_HTTP } from "./reverse-custody-http";
export const EXCEPTIONS_MODULE_HTTP: Readonly<typeof MULTIMODAL_EXCEPTIONS_HTTP & typeof EXCEPTION_EXECUTION_HTTP & typeof REVERSE_RETURN_HTTP & typeof REVERSE_CUSTODY_HTTP> = { ...MULTIMODAL_EXCEPTIONS_HTTP, ...EXCEPTION_EXECUTION_HTTP, ...REVERSE_RETURN_HTTP, ...REVERSE_CUSTODY_HTTP } as const;
