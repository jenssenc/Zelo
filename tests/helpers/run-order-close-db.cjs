"use strict";
// 原订单关闭与服务容量专项：显式专用 PG17 源库与所选组合 schema，复用同一原 Ops 克隆内核。
const { runFromCommandLine } = require("./postgres-clone-runner.cjs");
if (require.main === module) void runFromCommandLine("orderclose");
