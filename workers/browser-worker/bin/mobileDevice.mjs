/**
 * Resolve the serial for one node. A pinned run (force=true with a fallback)
 * always uses the fallback serial, even when the node names another device.
 */
export function resolveMobileSerial(device, fallback, force = false) {
  const pinned = String(fallback ?? '').trim();
  const explicit = String(device ?? '').trim();
  return force && pinned ? pinned : explicit || pinned;
}

/** Pick a default Android device when a mobile node has no explicit serial. */
export function resolveDefaultMobileDevice(attached) {
  const serials = [
    ...new Set((attached ?? []).map((serial) => String(serial ?? '').trim()).filter(Boolean)),
  ];
  if (serials.length === 0) {
    return { error: 'no Android device is attached; connect a device and retry' };
  }
  if (serials.length === 1) {
    return { serial: serials[0] };
  }
  const physical = serials.filter((serial) => !serial.startsWith('emulator-'));
  if (physical.length === 1) {
    return {
      serial: physical[0],
      warning: `multiple Android devices attached; using ${physical[0]}. Set a device on the task to override.`,
    };
  }
  return {
    error: `multiple Android devices attached (${serials.join(', ')}); choose a device serial on the task or run`,
  };
}
