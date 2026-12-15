# 多式联运 API 宿主

薄装配只选择 `@rental-os/multimodal-core`。原公共 API 提供 Auth、Guard、ALS、数据库、账号、租户、Core 授权／成员分配／绑定；行业服务由本 Core 提供。零 Core 的原宿主和其他 Core 不受影响。

先在已授权环境准备原公共数据与本 Core 标准包；[制备入口](src/prepare-deployment.ts)只生成固定部署锁和原 Prisma 迁移组合，不执行迁移。标准包内 `core.manifest.json`、`openapi.json`、迁移和编译资产须与 API 和后台选用的相同固定版本一致。

```sh
npm run build -w @rental-os/multimodal-api
node apps/multimodal-api/dist/prepare-deployment.js <固定底座发行JSON> <已准备Core包目录> <新部署目录>
```

实际启动另行明确授权及环境后，以进程环境提供 `DATABASE_URL`、`AUTH_TOKEN_SECRET`、`CORE_DEPLOYMENT_LOCK`，运行 `npm run start -w @rental-os/multimodal-api`。不读取 `.env`。启动会通过原入口登记本 Core 权限定义，但不会授予角色、执行迁移、创建租户、企业或成员。生命周期沿原示范等待权限登记及在途请求，之后断开唯一数据库池。

接口根路径 `/api/cores/multimodal`；标准 Core 管理及范围接口沿公共宿主。业务页面先通过租户授权→成员分配→绑定，使用显式 `multimodal:*` 权限。停用部署后原操作收据仍按当前身份、原绑定和企业对象权限读取。

客户入口显式选择同版公共`PlatformClientAuthModule`、`withPlatformClientGuard`及`composePlatformClientCoreHttpAccess`，复用同一账号仓储、数据库、Auth算法和生命周期。客户与operator仍使用各自的正式主体锁；客户仅取得本人业务权限，企业成员及对象范围由Core再次核验。仅签发会话不分配Core或企业权。原公开认证路径为`/api/platform/client-auth`，业务走已登记的client路由；参见[官网装配](../multimodal-web/README.md)。AI、支付、短信及真实外部系统未装配。
