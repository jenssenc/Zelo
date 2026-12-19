/** 显式选装的本人CSV执行扫描器。每次只推进原行；停止等待在途事务，不能取消后换键重派。 */
import { Logger } from "@nestjs/common";
import type { CrmImportRuntime } from "@rental-os/crm-core/platform-host";

type Runtime = Pick<CrmImportRuntime, "candidates" | "advance">;
type Candidate = Awaited<ReturnType<Runtime["candidates"]>>[number];
export class CrmImportWorker {
  private readonly logger = new Logger(CrmImportWorker.name);
  private cursor?: Candidate;
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private started = false;
  private stopped = false;

  constructor(private readonly runtime: Runtime) {}

  start(): void {
    if (this.started || this.stopped) return;
    this.started = true; this.schedule(0);
  }
  async stop(): Promise<void> {
    this.stopped = true; clearTimeout(this.timer); await this.running;
  }
  private schedule(delay: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.run().catch(() => { this.logger.warn("CRM_IMPORT_SCAN_FAILED"); }).finally(() => {
        this.running = undefined; this.schedule(1_000);
      });
    }, delay);
    this.timer.unref();
  }
  private async run(): Promise<void> {
    const candidates = await this.runtime.candidates(this.cursor);
    for (const candidate of candidates) {
      if (this.stopped) return;
      try { await this.runtime.advance(candidate); }
      catch { this.logger.warn("CRM_IMPORT_ADVANCE_FAILED"); }
      this.cursor = candidate;
    }
    if (candidates.length < 25) this.cursor = undefined;
  }
}
