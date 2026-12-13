/** Explain device capability gaps before a mobile workflow starts. */
export function mobilePreflight(workflow, capabilities) {
  const warnings = [...capabilities.hints];
  if (capabilities.screenLocked) {
    return {
      warnings,
      error: 'the Android device is locked; unlock it and retry',
    };
  }
  const nodes = Array.isArray(workflow?.nodes) ? workflow.nodes : [];
  if (nodes.some((node) => node.type === 'mobile.pinch') && !capabilities.touchInjection) {
    return {
      warnings,
      error:
        'mobile.pinch requires write access to /dev/input; use an emulator, a rooted device, or grant the adb shell user access',
    };
  }
  const unicodeInput = nodes.some(
    (node) =>
      node.type === 'mobile.input' &&
      [...String(node.params?.text ?? '')].some((character) => character.charCodeAt(0) > 0x7f),
  );
  if (unicodeInput && !capabilities.adbKeyboard) {
    return {
      warnings,
      error: 'Unicode input requires ADBKeyboard (com.android.adbkeyboard) on the device',
    };
  }
  return { warnings };
}
