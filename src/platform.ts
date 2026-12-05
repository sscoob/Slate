export function isMacOS(): boolean {
  return typeof navigator !== 'undefined' &&
    /Mac/i.test([navigator.platform, navigator.userAgent].join(' '));
}

export const modKeyLabel = (isMac = isMacOS()) => isMac ? 'Cmd' : 'Ctrl';
export const altKeyLabel = (isMac = isMacOS()) => isMac ? 'Option' : 'Alt';
export const fileManagerName = (isMac = isMacOS()) => isMac ? 'Finder' : 'Explorer';
export const revealFileLabel = (isMac = isMacOS()) => isMac ? 'Reveal in Finder' : 'Show in Folder';

export function formatPlatformHint(text: string, isMac = isMacOS()): string {
  return isMac ? text.replace(/\bCtrl\b/gi, 'Cmd').replace(/\bAlt\b/gi, 'Option') : text;
}

/** macOS Control-click is the system secondary click; treat it like a right-click (button 2). */
export function effectiveMouseButton(
  e: Pick<MouseEvent, 'button' | 'ctrlKey' | 'metaKey'>,
  isMac = isMacOS(),
): number {
  return isMac && e.button === 0 && e.ctrlKey && !e.metaKey ? 2 : e.button;
}

export function clipboardPath(text: string): string | undefined {
  if (/[\r\n]/.test(text)) return;
  const path = text.trim().replace(/^(["'])(.*)\1$/, '$2');
  if (/^(?:[a-z]:\\|\\\\[^\\]+\\|\/[^/\0]|~\/)/i.test(path)) return path;
}
