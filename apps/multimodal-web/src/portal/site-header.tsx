/** 直接复用 UIArc 官方 site-header.module.css 样式与动效规范，适配 Vite 零 next/image 运行。 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "motion/react";
import { ChevronDown, Menu, X } from "lucide-react";
import { motionTokens } from "@/lib/motion-tokens";
import styles from "@/registry/blocks/site-header/site-header.module.css";

export interface PortalHeaderLink {
  label: string;
  description?: string;
  icon?: ReactNode;
}

export interface PortalHeaderItem {
  value: string;
  label: string;
  links?: PortalHeaderLink[];
}

export interface PortalHeaderAction {
  label: string;
  onClick: () => void;
}

export interface PortalSiteHeaderProps {
  brandName: string;
  items: PortalHeaderItem[];
  current?: string;
  onNavigate: (dest: { label: string; section?: string }) => void;
  themeControl?: ReactNode;
  secondaryAction?: PortalHeaderAction;
  primaryAction?: PortalHeaderAction;
  label?: string;
}

export function PortalSiteHeader({
  brandName,
  items,
  current,
  onNavigate,
  themeControl,
  secondaryAction,
  primaryAction,
  label = "主导航",
}: PortalSiteHeaderProps) {
  const id = useId();
  const reduced = !!useReducedMotion();
  const [scrolled, setScrolled] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [openValue, setOpenValue] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeTimer = useRef<number | undefined>(undefined);
  const hoverOpenedRef = useRef<{ value: string; at: number } | null>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  useEffect(() => {
    if (!openValue && !menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenValue(null);
        setMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openValue, menuOpen]);

  const openItem = openValue ? items.find(i => i.value === openValue && i.links?.length) : undefined;

  const scheduleClose = () => {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setOpenValue(null), 140);
  };

  const cancelClose = () => window.clearTimeout(closeTimer.current);

  return (
    <header
      className={`${styles.header} ${styles.sticky} mm-portal-header`}
      data-variant="mega"
      data-scrolled={scrolled ? "" : undefined}
      onMouseLeave={scheduleClose}
      onMouseEnter={cancelClose}
    >
      <div className={styles.inner}>
        <div className={styles.bar}>
          <div className={styles.brandSlot}>
            <button
              type="button"
              className={`${styles.brand} mm-header-brand`}
              onClick={() => {
                setOpenValue(null);
                setMenuOpen(false);
                onNavigate({ label: "首页" });
              }}
            >
              <span
                className={styles.brandMark}
                aria-hidden="true"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 6,
                  background: "var(--accent)",
                  color: "var(--accent-foreground)",
                  fontSize: 12,
                  fontWeight: 700,
                }}
              >
                Z
              </span>
              <span>{brandName}</span>
            </button>
          </div>

          <nav className={`${styles.nav} mm-header-nav`} aria-label={label}>
            <LayoutGroup id={`${id}-nav`}>
              <ul className={styles.navList} onMouseLeave={() => setHovered(null)}>
                {items.map(item => {
                  const hasLinks = Boolean(item.links?.length);
                  const isCurrent = current === item.value;
                  const isOpen = openValue === item.value;
                  return (
                    <li key={item.value} className={styles.navCell}>
                      <button
                        type="button"
                        className={styles.navItem}
                        data-current={isCurrent ? "" : undefined}
                        data-open={isOpen ? "" : undefined}
                        aria-haspopup={hasLinks ? "true" : undefined}
                        aria-expanded={hasLinks ? isOpen : undefined}
                        onMouseEnter={() => {
                          setHovered(item.value);
                          cancelClose();
                          if (hasLinks) {
                            if (openValue !== item.value) {
                              hoverOpenedRef.current = { value: item.value, at: Date.now() };
                            }
                            setOpenValue(item.value);
                          } else {
                            setOpenValue(null);
                          }
                        }}
                        onClick={() => {
                          if (hasLinks) {
                            const justHovered =
                              hoverOpenedRef.current?.value === item.value &&
                              Date.now() - hoverOpenedRef.current.at < 350;
                            if (justHovered) return;
                            setOpenValue(prev => (prev === item.value ? null : item.value));
                          } else {
                            setOpenValue(null);
                            onNavigate({ label: item.label, section: item.value });
                          }
                        }}
                      >
                        {hovered === item.value && (
                          <motion.span
                            layoutId={`${id}-hover`}
                            className={styles.hover}
                            transition={reduced ? { duration: 0 } : motionTokens.spring.snappy}
                          />
                        )}
                        <span className={styles.navLabel}>{item.label}</span>
                        {hasLinks && <ChevronDown className={styles.chevron} size={14} strokeWidth={1.75} aria-hidden="true" />}
                        {isCurrent && (
                          <motion.span
                            layoutId={`${id}-indicator`}
                            className={styles.indicator}
                            transition={reduced ? { duration: 0 } : motionTokens.spring.snappy}
                          />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </LayoutGroup>
          </nav>

          <div className={styles.actions}>
            {themeControl && <div className="mm-header-theme-slot">{themeControl}</div>}
            {secondaryAction && (
              <button
                type="button"
                className={`${styles.action} ${styles.secondary} mm-header-desktop-only`}
                onClick={() => {
                  setOpenValue(null);
                  secondaryAction.onClick();
                }}
              >
                {secondaryAction.label}
              </button>
            )}
            {primaryAction && (
              <button
                type="button"
                className={`${styles.action} ${styles.primary} mm-header-desktop-only`}
                onClick={() => {
                  setOpenValue(null);
                  primaryAction.onClick();
                }}
              >
                {primaryAction.label}
              </button>
            )}
            <button
              type="button"
              className={`${styles.menuButton} mm-header-menu-btn`}
              aria-label={menuOpen ? "关闭导航菜单" : "打开导航菜单"}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(v => !v)}
            >
              {menuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>
      </div>

      <AnimatePresence>
        {openItem && (
          <motion.div
            key={openItem.value}
            initial={reduced ? { opacity: 1 } : { opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
            className="mm-mega-panel"
          >
            <div className="mm-container">
              <div className="mm-mega-grid">
                {openItem.links?.map(link => (
                  <button
                    key={link.label}
                    type="button"
                    className="mm-mega-link"
                    onClick={() => {
                      setOpenValue(null);
                      onNavigate({ label: link.label, section: openItem.value });
                    }}
                  >
                    {link.icon && <span className="mm-mega-icon">{link.icon}</span>}
                    <span className="mm-mega-copy">
                      <span className="mm-mega-title">{link.label}</span>
                      {link.description && <span className="mm-mega-desc">{link.description}</span>}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {menuOpen && (
        <div className="mm-mobile-drawer">
          <div className="mm-mobile-drawer-body">
            {items.map(item =>
              item.links?.length ? (
                <div key={item.value} className="mm-mobile-drawer-group">
                  <div className="mm-mobile-drawer-group-title">{item.label}</div>
                  {item.links.map(link => (
                    <button
                      key={link.label}
                      type="button"
                      className="mm-mobile-drawer-link"
                      onClick={() => {
                        setMenuOpen(false);
                        onNavigate({ label: link.label, section: item.value });
                      }}
                    >
                      {link.icon && <span className="mm-mobile-drawer-icon">{link.icon}</span>}
                      <span>{link.label}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <button
                  key={item.value}
                  type="button"
                  className="mm-mobile-drawer-link"
                  data-current={current === item.value ? "" : undefined}
                  onClick={() => {
                    setMenuOpen(false);
                    onNavigate({ label: item.label, section: item.value });
                  }}
                >
                  <span>{item.label}</span>
                </button>
              ),
            )}
          </div>
            {(secondaryAction || primaryAction) && (
              <div className="mm-mobile-drawer-actions">
                {secondaryAction && (
                  <button
                    type="button"
                    className={`${styles.action} ${styles.secondary}`}
                    style={{ width: "100%", justifyContent: "center" }}
                    onClick={() => {
                      setMenuOpen(false);
                      secondaryAction.onClick();
                    }}
                  >
                    {secondaryAction.label}
                  </button>
                )}
                {primaryAction && (
                  <button
                    type="button"
                    className={`${styles.action} ${styles.primary}`}
                    style={{ width: "100%", justifyContent: "center" }}
                    onClick={() => {
                      setMenuOpen(false);
                      primaryAction.onClick();
                    }}
                  >
                    {primaryAction.label}
                  </button>
                )}
              </div>
            )}
        </div>
      )}
    </header>
  );
}
