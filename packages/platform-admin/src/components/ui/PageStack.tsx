import type { ReactNode } from "react";
import styles from "./PageStack.module.css";

/** Group page blocks inside the shared workspace. No additional outer insets. */
export function PageStack({ children }: { children: ReactNode }) {
  return <div className={styles.pageShell}>{children}</div>;
}
