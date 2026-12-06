/**
 * Minimal ambient types for the Node built-ins used only by the unit tests
 * (`node:crypto` for the receiver side of the RFC 8291 cross-check). The Worker itself
 * never imports Node built-ins.
 */
declare module "node:crypto" {
  export interface NodeEcdh {
    generateKeys(): Uint8Array;
    getPublicKey(encoding: "base64url", format: "uncompressed"): string;
  }
  export function createECDH(curve: "prime256v1"): NodeEcdh;
  export function randomBytes(size: number): Uint8Array;
}
