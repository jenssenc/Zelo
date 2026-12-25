import { useState } from "react";
import { ChevronDown, Globe } from "lucide-react";
import { ADMIN_BRAND_NAME, ADMIN_DEFAULT_LOGO, localizeAdminBrandName } from "../../app/branding";
import { useLocale } from "../../app/locale";
import { useAppearance } from "../../app/theme";
import { AppearanceSwitcher } from "../../components/AppearanceSwitcher";
import { Button, Dropdown } from "../../components/ui";

export function LoginHeader({ name: loginBrandName, logo: loginBrandLogo = ADMIN_DEFAULT_LOGO }: { name: string; logo?: string }) {
  const { locale, setLocale, t } = useLocale();
  const { mode } = useAppearance();
  const [failedLogo, setFailedLogo] = useState<string>();
  const platformBrand = loginBrandLogo === ADMIN_DEFAULT_LOGO || failedLogo === loginBrandLogo;
  return (
    <header className="login-topline">
      {/* One brand mark remains visible above the form at every width. */}
      <div className={`login-brand login-brand--compact${platformBrand ? " login-brand--platform" : " login-brand--tenant"}`}>
        {platformBrand ? <>
          <span className="zelo-brand-tile" aria-hidden="true" />
          <img src={mode === "dark" ? "/brand/skylark-wordmark-white.svg" : "/brand/skylark-wordmark-black.svg"} alt={localizeAdminBrandName(ADMIN_BRAND_NAME, locale)} />
        </> : <img key={loginBrandLogo} src={loginBrandLogo} alt={loginBrandName} onError={() => setFailedLogo(loginBrandLogo)} />}
      </div>
      <div className="login-appearance">
        <Dropdown trigger={["click"]} menu={{ selectedKeys: [locale],
          items: [{ key: "zh-CN", label: "简体中文" }, { key: "en-US", label: "English" }],
          onClick: ({ key }) => setLocale(key === "en-US" ? "en-US" : "zh-CN") }}>
          <Button type="text" className="login-language" aria-label={t("切换语言")}>
            <Globe aria-hidden="true"/><span className="login-language-name">{locale === "en-US" ? "English" : "简体中文"}</span><ChevronDown aria-hidden="true"/>
          </Button>
        </Dropdown>
        <AppearanceSwitcher iconOnly />
      </div>
    </header>
  );
}
