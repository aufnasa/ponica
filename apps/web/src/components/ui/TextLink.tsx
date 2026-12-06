import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { cx, type TestIdProps } from "./cx";

/**
 * Client-side anchor. Uses a real `<a href>` so links keep middle-click/open-in-new-tab
 * semantics, and upgrades to router navigation for plain left clicks.
 */
export interface AppLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">, TestIdProps {
  to: string;
  children: ReactNode;
}

export function AppLink({ to, children, className, onClick, ...rest }: AppLinkProps) {
  const navigate = useNavigate();
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void navigate({ to: to as never });
  };
  return (
    <a href={to} className={cx(className)} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
}

export interface TextLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">, TestIdProps {
  to?: string;
  href?: string;
  children: ReactNode;
}

/** Finora inline action: `.text-link` (44 px hit area, jade, semibold). */
export function TextLink({ to, href, children, className, ...rest }: TextLinkProps) {
  if (to) {
    return (
      <AppLink to={to} className={cx("text-link", className)} {...rest}>
        {children}
      </AppLink>
    );
  }
  return (
    <a href={href} className={cx("text-link", className)} {...rest}>
      {children}
    </a>
  );
}
