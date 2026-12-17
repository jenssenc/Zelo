import type { ReactNode } from "react";
import { useLocale } from "../../app/locale";
import { useAdminSession } from "../../runtime";
import "./agent-workbench.css";

export function WorkWelcome({ freight, children }: { freight?: boolean; children: ReactNode }) {
  const en = useLocale().locale === "en-US";
  const name = useAdminSession().user?.displayName?.trim();
  const hour = new Date().getHours();
  const greeting = en ? hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"
    : hour < 6 ? "你好" : hour < 12 ? "早上好" : hour < 18 ? "下午好" : "晚上好";
  return <div className="agent-welcome" data-freight={freight || undefined}>
    <div><h1><span>{greeting}{name && (en ? ", " : "，") + name}</span><img src="/brand/sunrise.svg" alt="" /></h1>
      <div className="agent-welcome-actions">{children}</div>
    </div>
  </div>;
}
