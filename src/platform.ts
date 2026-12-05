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

export function clipboardPath(text: string): string | undefined {
  if (/[\r\n]/.test(text)) return;
  const path = text.trim().replace(/^(["'])(.*)\1$/, '$2');
  if (/^(?:[a-z]:\\|\\\\[^\\]+\\|\/[^/\0]|~\/)/i.test(path)) return path;
}
