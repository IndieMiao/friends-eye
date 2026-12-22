import { type ReactNode, useEffect, useState } from "react";
import { Link } from "../router/Router.js";
import { Icon, type IconName } from "./Icon.js";

/** 标题即下拉：点标题弹出系统选择器（可见范围预览“以 某群 成员看 ▾”）。 */
export interface TitlePicker {
  /** 下拉框的读屏名称，如“以哪个群的成员看”。 */
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}

interface NavBarProps {
  title: string;
  subtitle?: string | undefined;
  /** 传了就在左侧显示返回按钮。 */
  onBack?: (() => void) | undefined;
  actions?: ReactNode;
  titlePicker?: TitlePicker | undefined;
  /** preview：可见范围预览，导航栏换成预览色。 */
  tone?: "preview" | undefined;
  /** 标题下面常驻的一行（群聊的“聊天 / 照片墙”切换），跟导航栏一起固定在顶部。 */
  toolbar?: ReactNode;
  /**
   * large：入口首页，32 号大标题左对齐，滚动后收起为居中的小标题；
   * headline：大标题写在页面里（登录），导航栏只留返回，滚过大标题后才出现居中的小标题。
   */
  variant?: "default" | "large" | "headline";
}

/** 页面滚动过多少（px）算“滚动后”：导航栏换玻璃底和细线，大标题收起。 */
const SCROLLED_AFTER_PX = 4;

/** 页面滚动离开顶部后为 true。 */
export function useScrolled(): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > SCROLLED_AFTER_PX);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  return scrolled;
}

/**
 * 顶部导航栏：左返回、中标题、右操作，可在标题下面再带一行。顶部留出刘海安全区。
 * 滚动前白底无线，滚动后玻璃白 + 底边细线（规范第 6.8 节）。
 */
export function NavBar({
  title,
  subtitle,
  onBack,
  actions,
  titlePicker,
  tone,
  toolbar,
  variant = "default",
}: NavBarProps) {
  const scrolled = useScrolled();
  const large = variant === "large";
  // 大标题模式里居中的小标题只是收起后的样子，读屏只念一次标题（大标题那个）。
  const compactHidden = variant !== "default";
  return (
    <header
      className="navbar"
      data-shell="navbar"
      data-tone={tone}
      data-toolbar={toolbar ? true : undefined}
      data-large={large || undefined}
      data-headline={variant === "headline" || undefined}
      data-scrolled={scrolled || undefined}
    >
      {large ? (
        <h1 className="navbar__large">{title}</h1>
      ) : (
        <div className="navbar__side">
          {onBack ? (
            <button type="button" className="icon-button" aria-label="返回" onClick={onBack}>
              <Icon name="back" />
            </button>
          ) : null}
        </div>
      )}
      <div className="navbar__title" aria-hidden={compactHidden || undefined}>
        {compactHidden ? (
          <p className="navbar__compact">{title}</p>
        ) : titlePicker ? (
          <h1 className="navbar__picked">
            <span>{title}</span>
            <Icon name="down" />
          </h1>
        ) : (
          <h1>{title}</h1>
        )}
        {subtitle ? <p>{subtitle}</p> : null}
        {titlePicker ? (
          <select
            className="navbar__select"
            aria-label={titlePicker.label}
            value={titlePicker.value}
            onChange={(event) => titlePicker.onChange(event.currentTarget.value)}
          >
            {titlePicker.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      <div className="navbar__side navbar__side--end">{actions}</div>
      {toolbar ? <div className="navbar__toolbar">{toolbar}</div> : null}
    </header>
  );
}

type NavActionProps = { icon: IconName; label: string } & (
  | { to: string; onClick?: never }
  /** 不跳页、在本页弹出底部面板（⋯ 更多操作）。 */
  | { onClick: () => void; to?: never }
);

/** 导航栏右侧的图标链接，或者弹出面板的图标按钮。 */
export function NavAction({ icon, label, to, onClick }: NavActionProps) {
  if (onClick) {
    return (
      <button type="button" className="icon-button" aria-label={label} aria-haspopup="dialog" onClick={onClick}>
        <Icon name={icon} />
      </button>
    );
  }
  return (
    <Link to={to} className="icon-button" aria-label={label}>
      <Icon name={icon} />
    </Link>
  );
}
