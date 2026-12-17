/** 直接复用 UIArc 官方 breadcrumb.module.css 与 motion 动效，去除 Next.js next/link 耦合。 */
import type { MouseEvent } from "react";
import { ChevronRight } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { motionTokens } from "@/lib/motion-tokens";
import styles from "@/registry/components/breadcrumb/breadcrumb.module.css";

export interface PortalBreadcrumbItem {
  label: string;
  href?: string;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
}

export interface PortalBreadcrumbProps {
  items: PortalBreadcrumbItem[];
  ariaLabel?: string;
}

export function PortalBreadcrumb({ items, ariaLabel = "当前位置" }: PortalBreadcrumbProps) {
  const reduced = useReducedMotion() ?? false;
  const still = { duration: 0 };
  const path = items.map(item => item.label).join("/");
  return (
    <nav aria-label={ariaLabel}>
      <ol className={styles.list}>
        <AnimatePresence mode="popLayout" initial={false}>
          {items.map((item, index) => {
            const current = index === items.length - 1;
            return (
              <motion.li
                key={`${item.label}-${index}`}
                layout={reduced ? false : "position"}
                layoutDependency={path}
                initial={reduced ? false : { opacity: 0, x: -8, filter: `blur(${motionTokens.blur.subtle}px)` }}
                animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
                exit={
                  reduced
                    ? { opacity: 0, transition: still }
                    : {
                        opacity: 0,
                        x: -4,
                        filter: `blur(${motionTokens.blur.subtle}px)`,
                        transition: { duration: motionTokens.duration.instant, ease: [...motionTokens.ease.standard] },
                      }
                }
                transition={
                  reduced
                    ? still
                    : { duration: motionTokens.duration.standard, ease: [...motionTokens.ease.enter], layout: motionTokens.spring.smooth }
                }
              >
                {index > 0 && <ChevronRight width={14} height={14} aria-hidden="true" />}
                {!current && item.href ? (
                  <a href={item.href} data-label={item.label} onClick={item.onClick}>
                    {item.label}
                  </a>
                ) : !current && item.onClick ? (
                  <button type="button" data-label={item.label} onClick={item.onClick}>
                    {item.label}
                  </button>
                ) : (
                  <span aria-current={current ? "page" : undefined} data-label={item.label}>
                    {item.label}
                  </span>
                )}
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ol>
    </nav>
  );
}
