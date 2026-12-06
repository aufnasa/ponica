import type { HTMLAttributes, ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";

export interface CardProps extends HTMLAttributes<HTMLDivElement>, TestIdProps {
  ink?: boolean;
  flush?: boolean;
  children: ReactNode;
}

/** Finora card: white instrument surface (`.card`), or the navy `.card--ink`. */
export function Card({ ink = false, flush = false, className, children, ...rest }: CardProps) {
  return (
    <div className={cx("card", ink && "card--ink", flush && "card--flush", className)} {...rest}>
      {children}
    </div>
  );
}

export interface CardHeadProps extends HTMLAttributes<HTMLDivElement>, TestIdProps {
  children: ReactNode;
}

export function CardHead({ className, children, ...rest }: CardHeadProps) {
  return (
    <div className={cx("card-head", className)} data-testid={rest["data-testid"]}>
      {children}
    </div>
  );
}

export function CardBody({ flush, className, children, ...rest }: CardProps) {
  return (
    <div
      className={cx("card-body", flush && "card-body--flush", className)}
      data-testid={rest["data-testid"]}
    >
      {children}
    </div>
  );
}

export function CardFoot({ className, children, ...rest }: CardHeadProps) {
  return (
    <div className={cx("card-foot", className)} data-testid={rest["data-testid"]}>
      {children}
    </div>
  );
}
