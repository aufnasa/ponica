/**
 * Minimal ambient types for the `http_ece` devDependency. It is a CommonJS package with
 * no bundled TypeScript declarations; the unit suite uses it to decrypt our RFC 8291
 * payloads with an independent implementation.
 */
declare module "http_ece" {
  export function decrypt(data: Uint8Array, params: Record<string, unknown>): Uint8Array;
  export function encrypt(data: Uint8Array | string, params: Record<string, unknown>): Uint8Array;
  const ece: {
    decrypt: typeof decrypt;
    encrypt: typeof encrypt;
  };
  export default ece;
}
