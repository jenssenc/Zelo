/** 登录表单先就绪。小屏从不需要演示；曾打开后保持挂载以保留轮播状态。 */
import { Suspense, useEffect, useState, useSyncExternalStore, type ComponentProps } from "react";
import { lazyAdminPage } from "../../../lazyAdminPage";
import "./login-showcase-frame.css";

const LoginShowcase = lazyAdminPage(() => import("./LoginShowcase").then(module => module.LoginShowcase),
  message => <div className="login-showcase login-showcase--failed">{message}</div>);
// Keep this breakpoint aligned with the login grid and the frame stylesheet.
const narrowViewport = "(max-width: 879px)";
const isWide = () => !window.matchMedia(narrowViewport).matches;
function subscribeViewport(listener: () => void) {
  const media = window.matchMedia(narrowViewport);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}
const hiddenOnServer = () => false;

export function LoginShowcaseFrame(props: ComponentProps<typeof LoginShowcase>) {
  const wide = useSyncExternalStore(subscribeViewport, isWide, hiddenOnServer);
  const [requested, setRequested] = useState(false);
  useEffect(() => {
    if (!wide || requested) return;
    const frame = window.requestAnimationFrame(() => setRequested(true));
    return () => window.cancelAnimationFrame(frame);
  }, [wide, requested]);
  const placeholder = <div className="login-showcase" aria-hidden="true" />;
  return <div className="login-showcase-slot"><Suspense fallback={placeholder}>
    {requested ? <LoginShowcase {...props} /> : placeholder}
  </Suspense></div>;
}
