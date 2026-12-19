/** 显式多Core启动入口；沿Rental原启动配置与唯一生命周期，不读.env或自动迁移。 */
import { bootstrapRentalComposition } from "@rental-os/rental-api/bootstrap";
import { rentalCrmCollaborationModule } from "./rental-collaboration";

if (require.main === module) {
  const publicOrigin = process.env.FEDERATION_PUBLIC_ORIGIN;
  // 本机开发只放宽浏览器返回地址；四平台固定出站仍沿公共HTTPS/DNS规则。
  const localBrowserOrigin = publicOrigin && process.env.NODE_ENV === "development"
    && publicOrigin === `http://127.0.0.1:${process.env.REACT_ADMIN_PORT}` ? publicOrigin : undefined;
  bootstrapRentalComposition("disabled", lock => rentalCrmCollaborationModule(lock, {
    ...(publicOrigin ? { federation: { publicOrigin, localBrowserOrigin } } : {})
  })).catch(() => {
    console.error("Rental多Core协作宿主启动失败；请核固定包、部署锁与已授权运行配置。");
    process.exitCode = 1;
  });
}
