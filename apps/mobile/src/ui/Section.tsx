import type { ReactNode } from "react";

interface SectionProps {
  title?: string | undefined;
  action?: ReactNode;
  children: ReactNode;
}

/** 页面里的一段内容，带可选小标题。 */
export function Section({ title, action, children }: SectionProps) {
  return (
    <section className="section">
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
