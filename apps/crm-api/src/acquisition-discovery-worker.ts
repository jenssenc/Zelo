/** 显式选装的发现消费；Core按原委托及围栏推进，宿主不授来源或重新派发unknown。 */
import { Logger } from "@nestjs/common";
import type { CrmAcquisitionDiscoveryService } from "@rental-os/crm-core/platform-host";
export class CrmAcquisitionDiscoveryWorker {
  private readonly logger=new Logger(CrmAcquisitionDiscoveryWorker.name);
  private timer?:ReturnType<typeof setTimeout>;
  private running?:Promise<void>;
  private started=false;
  private stopped=false;
  constructor(private readonly runtime:Pick<CrmAcquisitionDiscoveryService<never>,"advanceOnce"|"configured">,private readonly enabled=false) {}
  start(){if(!this.enabled||!this.runtime.configured||this.started||this.stopped)return;this.started=true;this.schedule();}
  async stop(){this.stopped=true;clearTimeout(this.timer);await this.running;}
  get state():"disabled"|"stopped"|"running"{return !this.enabled||!this.runtime.configured?"disabled":this.stopped||!this.started?"stopped":"running";}
  private schedule(){if(this.stopped)return;this.timer=setTimeout(()=>{
    this.running=this.tick().catch(()=>{this.logger.warn("CRM_ACQUISITION_DISCOVERY_UNAVAILABLE");}).finally(()=>{this.running=undefined;this.schedule();});
  },5_000);this.timer.unref();}
  private async tick(){for(let index=0;index<5&&!this.stopped;index++)if(!await this.runtime.advanceOnce())return;}
}
