import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import styles from "./DataTable.module.css";

/** Icon and visible label always travel together. Only the host supplies colors. */
export function DataTableLabel({ icon: Icon, tone, children }: {
  icon: LucideIcon; tone: "blue" | "violet" | "jade" | "amber"; children: ReactNode;
}) {
  return <span className={styles.iconLabel} data-tone={tone}><Icon aria-hidden="true" />{children}</span>;
}
