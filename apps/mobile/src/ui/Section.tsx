import type { ReactNode } from "react";

interface SectionProps {
  title?: string | undefined;
  action?: ReactNode;
  /** large：内容区块的标题 17/600（“关于我”里朋友写的各区）；默认是列表组上方的 13 号小标题。 */
  size?: "default" | "large";
  children: ReactNode;
}

/** 页面里的一段内容，带可选小标题。 */
export function Section({ title, action, size = "default", children }: SectionProps) {
  return (
    <section className="section" data-size={size === "large" ? size : undefined}>
      {title || action ? (
        <div className="section__head">
          {title ? <h2>{title}</h2> : <span />}
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}
