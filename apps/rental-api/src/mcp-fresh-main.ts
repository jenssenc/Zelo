/** 显式运行才启动原 MCP 新装宿主；导入不启动、不迁移或生成 Client。 */
import { bootstrapFreshRentalMcp } from "./mcp-bootstrap";

if (require.main === module) void bootstrapFreshRentalMcp().catch(error => {
  process.stderr.write(`${error instanceof Error ? error.name : "Error"}: Rental MCP 新装启动失败\n`);
  process.exitCode = 1;
});
