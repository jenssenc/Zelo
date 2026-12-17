import { List, Table2 } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { useLocale } from "../../../app/locale";
import { Button } from "../Button";

const phone = "(max-width: 639px)";
function subscribe(notify: () => void) {
  const media = window.matchMedia(phone);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}

/** Change presentation only. The same table keeps its current query, columns and pager. */
export function useCompactList() {
  const { t } = useLocale();
  const narrow = useSyncExternalStore(subscribe, () => window.matchMedia(phone).matches, () => false);
  const [full, setFull] = useState(false);
  const label = t(full ? "紧凑列表" : "完整表格");
  const toggle = narrow && <Button type="text" onClick={() => setFull(value => !value)}
    aria-label={label} title={label} icon={full ? <List size={16}/> : <Table2 size={16}/>}>{label}</Button>;
  return { narrow, compact: narrow && !full, toggle };
}
