import type { HydroMethod } from "@ponica/shared";
import { METHOD_PRESETS } from "@ponica/shared";
import { useTranslation } from "@/lib/i18n";
import { cx, type TestIdProps } from "../ui/cx";
import { MethodIcon } from "./MethodIcon";
import { toneClass } from "./tone";
import "./product.css";

export interface MethodChipProps extends TestIdProps {
  method: HydroMethod;
  className?: string;
}

/** Method identity chip — Finora `.chip` in the method's identity family. */
export function MethodChip({ method, className, ...rest }: MethodChipProps) {
  const { t } = useTranslation();
  const preset = METHOD_PRESETS[method];
  return (
    <span
      className={cx("chip", "method-chip", toneClass(preset.tone), className)}
      data-testid={rest["data-testid"]}
    >
      <MethodIcon method={method} />
      {t(`methods.${method}`)}
    </span>
  );
}
