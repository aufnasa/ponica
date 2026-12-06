/** Small request-shape helpers shared by routes. */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Optional client-generated UUID used for offline-safe replays. Some queued mutations
 * (e.g. batch creation) carry it as an extra field the shared schema does not model, so
 * the raw JSON body is inspected before validation.
 */
export function optionalClientId(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const value = (body as { clientId?: unknown }).clientId;
  return typeof value === "string" && UUID_PATTERN.test(value) ? value : undefined;
}

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}
