// 薄装配沿用本仓 apps/example-tickets-api（2420a25）生命周期/制备模式，MIT。
/** 单多式联运宿主的唯一生命周期：原权限登记、自动化作业、Guard及完整处理器都结束后才允许断库。
 * 数据库早到的destroy只触发同一次排空，shutdown在HTTP dispose之后释放同一池。
 * 断线只弃置响应，不取消原事务或把unknown视为可重发。 */
import { ServiceUnavailableException, type CallHandler, type ExecutionContext, type NestInterceptor,
  type OnApplicationShutdown, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import type { PlatformDatabaseClient } from "@rental-os/platform-api/database";
import type { CoreHostPermissionStartup } from "@rental-os/platform-core-host";
import type { AutomationWorker } from "@rental-os/platform-server/automation";
import { Observable } from "rxjs";

export class MultimodalApplicationLifecycle implements OnModuleInit, OnModuleDestroy, OnApplicationShutdown, NestInterceptor {
  private initialization?: Promise<void>;
  private draining?: Promise<void>;
  private closing?: Promise<void>;
  private disconnection?: Promise<void>;
  private stopping = false;
  private readonly requests = new Set<Promise<unknown>>();
  private readonly optionalClosers = new Set<() => Promise<void>>();

  constructor(private readonly database: PlatformDatabaseClient, private readonly permissions: CoreHostPermissionStartup,
    private readonly automation?: Pick<AutomationWorker, "onModuleInit" | "onModuleDestroy">) {
    database.manageLifecycle(this);
    if (automation) this.attachProtocol(() => automation.onModuleDestroy());
  }

  onModuleInit(): Promise<void> {
    return this.initialization ??= this.initialize();
  }

  private async initialize(): Promise<void> {
    try {
      if (this.stopping) return;
      if (process.env.DATABASE_CONNECT_ON_START === "true") await this.database.$connect();
      if (this.stopping) return;
      await this.permissions.initialize();
      // 只启动本宿主显式启用的原作业。权限登记期间收到停机请求时不能再次开始领取。
      if (!this.stopping) this.automation?.onModuleInit();
    } catch (error) {
      this.stop();
      // 启动入口在init/listen失败后关闭同一个Nest应用，保持HTTP dispose先于断库。
      throw error;
    }
  }

  /** Guard与处理器各等待原工作；停止后的下一阶段在派发前拒绝。 */
  runRequest<T>(consume: () => Promise<T>): Promise<T> {
    if (this.stopping) return Promise.reject(new ServiceUnavailableException("多式联运宿主正在停止新请求"));
    const request = Promise.resolve().then(consume);
    this.requests.add(request);
    return request.finally(() => { this.requests.delete(request); });
  }

  /** 受控装配登记原协议排空，不接收请求提供的生命周期；失败仍等待其他工作再交回宿主。 */
  attachProtocol(close: () => Promise<void>): void {
    if (this.stopping) throw new Error("停止后不能装配协议入口");
    this.optionalClosers.add(close);
  }

  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    let dispatched = false;
    return new Observable(subscriber => {
      if (dispatched) {
        subscriber.error(new Error("多式联运请求不能重复派发"));
        return;
      }
      dispatched = true;
      void this.runRequest(() => new Promise<void>((resolve, reject) => {
        // 原源只订阅一次；响应unsubscribe之后仍等原complete/error，保留多值及文件对象。
        next.handle().subscribe({
          next: value => subscriber.next(value),
          error: error => { reject(error); subscriber.error(error); },
          complete: () => { resolve(); subscriber.complete(); }
        });
      })).catch(error => subscriber.error(error));
    });
  }

  private stop(): void {
    this.stopping = true;
    this.permissions.stop();
  }

  onModuleDestroy(): Promise<void> {
    this.stop();
    return this.draining ??= (async () => {
      const closed = await Promise.allSettled([...this.optionalClosers].map(close => Promise.resolve().then(close)));
      await Promise.allSettled([this.initialization]);
      // 原拒绝仍交HTTP出口；排空只等真实完成，不把业务403/409解释为关停失败。
      await Promise.allSettled([...this.requests]);
      const failures = closed.flatMap(result => result.status === "rejected" ? [result.reason] : []);
      if (failures.length) throw new AggregateError(failures, "原可选协议排空失败");
    })();
  }

  onApplicationShutdown(): Promise<void> {
    return this.closing ??= (async () => {
      await this.onModuleDestroy();
      await (this.disconnection ??= Promise.resolve().then(() => this.database.$disconnect()));
    })();
  }
}
