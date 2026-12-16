const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** true si la conexión TCP proviene de loopback (localhost). */
export function isLoopbackAddress(remoteAddress: string | undefined): boolean {
  return LOOPBACK_ADDRESSES.has(remoteAddress ?? '');
}
