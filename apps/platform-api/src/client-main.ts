/** 公共客户身份显式启动叶；沿同一数据库/会话/请求排空，不自动开户、授Core、迁移或开启外发。 */
import { bootstrapPlatform } from "./main";
import { createSelectedPlatformAppModule } from "./app.module";

export function bootstrapPlatformClientIdentity() {
  return bootstrapPlatform(async () => createSelectedPlatformAppModule({ clientIdentity: {},
    extendHttp: access => access, extendOpenApi: document => document, modules: () => [] }));
}
if (require.main === module) void bootstrapPlatformClientIdentity().catch(() => {
  console.error("公共客户身份宿主启动失败，请核固定版本、原公共库与授权运行配置。");
  process.exitCode = 1;
});
