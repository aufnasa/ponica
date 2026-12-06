/**
 * Shared form validation for the system create/edit sheets (web-dashboard owner).
 * Validation always runs through the shared schemas so the worker and the UI agree.
 */
import { createSystemSchema, updateSystemSchema } from "@ponica/shared";
import type { CreateSystemInput, HydroMethod, UpdateSystemInput } from "@ponica/shared";

export interface SystemFormValues {
  name: string;
  method: HydroMethod;
  totalSlots: number;
  abIntervalDays: number;
}

export type SystemFormField = "name" | "method" | "totalSlots" | "abIntervalDays";
export type SystemFormErrorKey = "nameRequired" | "nameTooLong" | "slotsRange" | "abIntervalRange";
export type SystemFormErrors = Partial<Record<SystemFormField, SystemFormErrorKey>>;

function formPayload(values: SystemFormValues) {
  return {
    name: values.name.trim(),
    method: values.method,
    totalSlots: values.totalSlots,
    defaultAbIntervalDays: values.abIntervalDays,
  };
}

function collectErrors(
  issues: ReadonlyArray<{ path: readonly PropertyKey[] }>,
  values: SystemFormValues,
): SystemFormErrors {
  const errors: SystemFormErrors = {};
  for (const issue of issues) {
    const field = issue.path[0];
    if (field === "name") {
      errors.name = values.name.trim().length === 0 ? "nameRequired" : "nameTooLong";
    } else if (field === "totalSlots") {
      errors.totalSlots = "slotsRange";
    } else if (field === "defaultAbIntervalDays") {
      errors.abIntervalDays = "abIntervalRange";
    } else if (field === "method") {
      // The segmented control can only produce a valid method; guard anyway.
      errors.method = "nameRequired";
    }
  }
  // Never submit silently if the schema rejects a field we did not map.
  if (Object.keys(errors).length === 0) errors.name = "nameRequired";
  return errors;
}

export function validateCreateSystem(values: SystemFormValues): {
  input: CreateSystemInput | null;
  errors: SystemFormErrors;
} {
  const parsed = createSystemSchema.safeParse(formPayload(values));
  if (parsed.success) return { input: parsed.data, errors: {} };
  return { input: null, errors: collectErrors(parsed.error.issues, values) };
}

export function validateUpdateSystem(values: SystemFormValues): {
  input: UpdateSystemInput | null;
  errors: SystemFormErrors;
} {
  const parsed = updateSystemSchema.safeParse(formPayload(values));
  if (parsed.success) return { input: parsed.data, errors: {} };
  return { input: null, errors: collectErrors(parsed.error.issues, values) };
}
