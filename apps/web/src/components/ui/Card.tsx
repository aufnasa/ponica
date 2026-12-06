import type { HTMLAttributes, ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";

export interface CardProps extends HTMLAttributes<HTMLDivElement>, TestIdProps {
  ink?: boolean;
  flush?: boolean;
  children: ReactNode;
}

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
    <div className={cx("card-head", className)} {...rest}>
      {children}
    </div>
  );
}

export function CardBody({ flush, className, children, ...rest }: CardProps) {
  return (
    <div className={cx("card-body", flush && "card-body--flush", className)} {...rest}>
      {children}
    </div>
  );
}

export function CardFoot({ className, children, ...rest }: CardHeadProps) {
  return (
    <div className={cx("card-foot", className)} {...rest}>
      {children}
    </div>
  );
}
