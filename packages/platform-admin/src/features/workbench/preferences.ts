/** 仅保存当前成员已登记菜单的键；不保存对象、正文、查询词或任何凭据。 */
import { useEffect, useState } from "react";
import { CoreIdSchema, CorePageDescriptorSchema } from "@rental-os/core-contracts";
import { useAdminRuntime, useAdminSession } from "../../runtime";

export interface WorkPreferences { favorites: string[]; recent: string[] }
const eventName = "zelo-work-pages-changed";
export function readWorkPreferences(storage: Pick<Storage, "getItem"> | undefined, key: string): WorkPreferences {
  try {
    const data: unknown = JSON.parse(storage?.getItem(key) ?? "null");
    const array = (value: unknown, limit: number) => Array.isArray(value)
      ? [...new Set(value.filter((key): key is string => {
        if (typeof key !== "string") return false;
        const [core, page, extra] = key.split(":");
        return extra === undefined && CoreIdSchema.safeParse(core).success && CorePageDescriptorSchema.shape.id.safeParse(page).success;
      }))].slice(0, limit) : [];
    const value = data && typeof data === "object" ? data as Partial<WorkPreferences> : {};
    return { favorites: array(value.favorites, 12), recent: array(value.recent, 8) };
  } catch { return { favorites: [], recent: [] }; }
}
function storage() { try { return window.localStorage; } catch { return undefined; } }
export function useWorkPreferences() {
  const { tenant, user, sessionVerified } = useAdminSession();
  const runtime = useAdminRuntime(), epoch = runtime.currentSessionEpoch();
  const key = JSON.stringify(["zelo-work-pages", tenant?.tenantId, user?.id]);
  const [, refresh] = useState(0);
  useEffect(() => {
    const changed = () => refresh(value => value + 1);
    const external = (event: StorageEvent) => { if (event.key === key || event.key === null) changed(); };
    window.addEventListener(eventName, changed); window.addEventListener("storage", external);
    return () => { window.removeEventListener(eventName, changed); window.removeEventListener("storage", external); };
  }, [key]);
  const enabled = sessionVerified && !!tenant && !!user && !user.isSaasAdmin;
  return { ...(enabled ? readWorkPreferences(storage(), key) : { favorites: [], recent: [] }), key,
    update(change: (value: WorkPreferences) => WorkPreferences) {
      const current = runtime.getSession();
      if (!enabled || runtime.currentSessionEpoch() !== epoch || !current.sessionVerified
        || current.tenant?.tenantId !== tenant?.tenantId || current.user?.id !== user?.id) return;
      const target = storage();
      if (!target) throw new Error("当前浏览器无法保存页面偏好");
      target.setItem(key, JSON.stringify(change(readWorkPreferences(target, key))));
      window.dispatchEvent(new Event(eventName));
    }
  };
}
