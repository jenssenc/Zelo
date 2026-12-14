/** 四类运输方式对比表：直接复用 UIArc 官方 comparison-table.module.css 与动效，提供完整中文交互标签（不修改 vendor 源码）。 */
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "motion/react";
import { Check, Minus } from "lucide-react";
import { motionTokens } from "@/lib/motion-tokens";
import type { ComparisonColumn, ComparisonSection, ComparisonValue } from "@/registry/blocks/comparison-table/comparison-table-data";
import styles from "@/registry/blocks/comparison-table/comparison-table.module.css";

export interface PortalTransportComparisonProps {
  title: string;
  description?: string;
  columns: ComparisonColumn[];
  sections: ComparisonSection[];
  cta?: { label: string; onClick: () => void };
  stickyTop?: number;
  stackBelow?: number;
}

const snappy = motionTokens.spring.snappy;
const smooth = motionTokens.spring.smooth;
const morph = motionTokens.spring.morph;

function normalize(value: ComparisonValue | undefined) {
  if (value === undefined) return { value: false as const, note: undefined };
  if (typeof value === "object") return value;
  return { value, note: undefined };
}

const keyOf = (value: ComparisonValue | undefined) => `${normalize(value).value}`;

function Mark({ value, own, index, reduced }: { value: ComparisonValue | undefined; own: boolean; index: number; reduced: boolean }) {
  const { value: v, note } = normalize(value);
  if (typeof v === "string" && v !== "partial") return <span className={styles.text}>{v}</span>;
  if (v === true) {
    return (
      <span className={styles.markWrap}>
        <svg className={styles.check} data-own={own || undefined} width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
          <circle cx="11" cy="11" r="10" />
          <motion.path
            d="M6.6 11.3l3 3 5.9-6.4"
            initial={reduced ? false : { pathLength: 0 }}
            whileInView={{ pathLength: 1 }}
            viewport={{ once: true, amount: 1 }}
            transition={{ duration: 0.32, ease: [...motionTokens.ease.enter], delay: own ? 0.06 + Math.min(index, 12) * 0.035 : 0 }}
          />
        </svg>
        <span className={styles.srOnly}>支持</span>
      </span>
    );
  }
  if (v === "partial") {
    return (
      <span className={styles.markWrap}>
        <svg className={styles.partial} width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
          <circle cx="11" cy="11" r="9.25" />
          <path d="M11 1.75a9.25 9.25 0 0 1 0 18.5z" />
        </svg>
        <span className={styles.srOnly}>部分支持</span>
        {note && <span className={styles.note}>{note}</span>}
      </span>
    );
  }
  return (
    <span className={styles.markWrap}>
      <Minus className={styles.cross} size="18" strokeWidth={1.75} aria-hidden="true" />
      <span className={styles.srOnly}>不适用</span>
    </span>
  );
}

export function PortalTransportComparison({
  title,
  description,
  columns,
  sections,
  cta,
  stickyTop = 0,
  stackBelow = 640,
}: PortalTransportComparisonProps) {
  const reduced = Boolean(useReducedMotion());
  const uid = useId();
  const rootRef = useRef<HTMLElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [differencesOnly, setDifferencesOnly] = useState(false);
  const own = columns.find(column => column.highlight) ?? columns[0];
  const others = columns.filter(column => column !== own);
  const [compareWith, setCompareWith] = useState(others[0]?.id ?? own.id);

  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < stackBelow));
    observer.observe(node);
    return () => observer.disconnect();
  }, [stackBelow]);

  const visible = narrow ? columns.filter(column => column === own || column.id === compareWith) : columns;
  const differs = (values: Record<string, ComparisonValue>) => new Set(visible.map(column => keyOf(values[column.id]))).size > 1;
  const gridStyle = { "--columns": visible.length, "--sticky-top": `${stickyTop}px` } as CSSProperties;
  let rowIndex = 0;

  return (
    <section ref={rootRef} className={styles.root} aria-labelledby={`${uid}-title`} data-narrow={narrow || undefined}>
      <div className={styles.inner}>
        <header className={styles.header}>
          <div className={styles.intro}>
            <h2 id={`${uid}-title`} className={styles.title}>{title}</h2>
            {description && <p className={styles.description}>{description}</p>}
          </div>
          <label className={styles.toggle}>
            <span>仅看差异项</span>
            <input type="checkbox" role="switch" checked={differencesOnly} onChange={event => setDifferencesOnly(event.target.checked)} />
            <span className={styles.switch} aria-hidden="true"><span className={styles.thumb} /></span>
          </label>
        </header>

        {narrow && others.length > 1 && (
          <div className={styles.picker} role="group" aria-label={`选择与${own.name}对比的运输方式`}>
            <LayoutGroup id={`${uid}-picker`}>
              {others.map(column => (
                <button key={column.id} type="button" className={styles.pick} aria-pressed={column.id === compareWith} onClick={() => setCompareWith(column.id)}>
                  {column.id === compareWith && <motion.span layoutId="pick" className={styles.pickHighlight} transition={reduced ? { duration: 0 } : morph} />}
                  <span>{column.name}</span>
                </button>
              ))}
            </LayoutGroup>
          </div>
        )}

        <div className={styles.scroller}>
          <div role="table" aria-labelledby={`${uid}-title`} className={styles.table + " mm-compare-table"} style={gridStyle}>
            <div role="rowgroup" className={styles.head + " mm-compare-head"}>
              <div role="row" className={styles.headRow}>
                <div role="columnheader" className={styles.headFeature}><span className={styles.srOnly}>对比维度</span></div>
                {visible.map(column => (
                  <div key={column === own ? "own" : narrow ? "other" : column.id} role="columnheader" className={styles.headCell} data-own={column === own || undefined}>
                    <AnimatePresence mode="popLayout" initial={false}>
                      <motion.span key={column.id} className={styles.headText} initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={reduced ? { opacity: 0 } : { opacity: 0, y: -8 }} transition={smooth}>
                        <span className={styles.headName}>{column.name}</span>
                        {column.caption && <span className={styles.headCaption}>{column.caption}</span>}
                      </motion.span>
                    </AnimatePresence>
                  </div>
                ))}
              </div>
            </div>

            {sections.map(section => {
              const rows = differencesOnly ? section.rows.filter(row => differs(row.values)) : section.rows;
              return (
                <div role="rowgroup" key={section.id} className={styles.section}>
                  <AnimatePresence initial={false}>
                    {rows.length > 0 && (
                      <motion.div key="title" role="row" className={styles.sectionRow} initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={reduced ? { duration: 0 } : smooth}>
                        <div role="rowheader" className={styles.sectionTitle}>{section.title}</div>
                        {visible.map(column => <div key={column.id} role="cell" className={styles.band} data-own={column === own || undefined} />)}
                      </motion.div>
                    )}
                    {rows.map(row => {
                      const index = rowIndex++;
                      return (
                        <motion.div key={row.id} role="row" className={styles.row} initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={reduced ? { duration: 0 } : smooth}>
                          <div role="rowheader" className={styles.feature}>
                            <span>{row.feature}</span>
                            {row.hint && <span className={styles.hint}>{row.hint}</span>}
                          </div>
                          {visible.map(column => (
                            <div key={column === own ? "own" : narrow ? "other" : column.id} role="cell" className={styles.cell} data-own={column === own || undefined}>
                              <AnimatePresence mode="popLayout" initial={false}>
                                <motion.span key={column.id} className={styles.cellInner} initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.8 }} transition={snappy}>
                                  <Mark value={row.values[column.id]} own={column === own} index={index} reduced={reduced} />
                                </motion.span>
                              </AnimatePresence>
                            </div>
                          ))}
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
              );
            })}

            <div role="rowgroup">
              <div role="row" className={styles.footRow}>
                <div role="cell" className={styles.legend}>
                  <span>
                    <svg className={styles.check} width="16" height="16" viewBox="0 0 22 22" aria-hidden="true">
                      <circle cx="11" cy="11" r="10" />
                      <path d="M6.6 11.3l3 3 5.9-6.4" />
                    </svg>
                    标准支持
                  </span>
                  <span>
                    <svg className={styles.partial} width="16" height="16" viewBox="0 0 22 22" aria-hidden="true">
                      <circle cx="11" cy="11" r="9.25" />
                      <path d="M11 1.75a9.25 9.25 0 0 1 0 18.5z" />
                    </svg>
                    按需选配
                  </span>
                </div>
                {visible.map(column => (
                  <div key={column.id} role="cell" className={styles.footCell} data-own={column === own || undefined}>
                    {column === own && cta && (
                      <button type="button" className={styles.cta + " mm-compare-action"} onClick={cta.onClick}>
                        <span className={styles.ctaLabel}>{cta.label}</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
