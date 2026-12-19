/** 显式选装的CRM outbox消费。只推进有限原委托，不领取公共规则或制造外发授权。 */
import { Logger } from "@nestjs/common";
import type { CrmOutreachRunService } from "@rental-os/crm-core/platform-host";
export class CrmOutreachWorker {
  private readonly logger=new Logger(CrmOutreachWorker.name);
  private timer?:ReturnType<typeof setTimeout>;
  private running?:Promise<void>;
  private started=false;
  private stopped=false;
  constructor(private readonly runtime:Pick<CrmOutreachRunService<never>,"advanceOnce">,private readonly enabled=false) {}
  start() { if(!this.enabled||this.started||this.stopped)return;this.started=true;this.schedule(); }
  async stop() { this.stopped=true;clearTimeout(this.timer);await this.running; }
  get state():"disabled"|"stopped"|"running" {return !this.enabled?"disabled":this.stopped||!this.started?"stopped":"running";}
  private schedule() { if(this.stopped)return;this.timer=setTimeout(()=>{
    this.running=this.tick().catch(()=>{this.logger.warn("CRM_OUTREACH_CONSUMER_UNAVAILABLE");}).finally(()=>{this.running=undefined;this.schedule();});
  },5_000);this.timer.unref(); }
  private async tick() {for(let index=0;index<5&&!this.stopped;index++){if(!await this.runtime.advanceOnce())return;}}
}
