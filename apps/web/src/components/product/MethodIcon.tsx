import type { ReactNode } from "react";
import type { HydroMethod } from "@ponica/shared";
import "./product.css";

export interface MethodIconProps {
  method: HydroMethod;
  size?: number;
}

const PATHS: Record<HydroMethod, ReactNode> = {
  kratky: (
    <>
      <path d="M6 8h12l-1.2 10.5a2 2 0 0 1-2 1.8H9.2a2 2 0 0 1-2-1.8z" />
      <path d="M8.5 13h7" />
      <path d="M12 8V5.5M12 5.5c0-1 1-1.8 2.2-1.8" />
    </>
  ),
  dwc: (
    <>
      <path d="M4 14.5h16v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
      <circle cx="9" cy="8.5" r="1.6" />
      <circle cx="14" cy="6.5" r="1.1" />
      <circle cx="15" cy="10.5" r="1.6" />
    </>
  ),
  nft: (
    <>
      <path d="M3.5 8.5h17M3.5 12.5h17M3.5 16.5h17" />
      <path d="M7 8.5v-4M12 8.5v-4M17 8.5v-4" />
    </>
  ),
  wick: (
    <>
      <path d="M6 6.5h12l-1 11a2 2 0 0 1-2 1.8H9a2 2 0 0 1-2-1.8z" />
      <path d="M12 12.5v6" />
      <path d="M8.5 9.5h7" />
    </>
  ),
};

/** 16 px identity glyph per hydroponic method (still water, bubbles, channel, wick). */
export function MethodIcon({ method, size = 16 }: MethodIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[method]}
    </svg>
  );
}
