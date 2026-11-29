// Only our own paths: never another host, protocol-relative or backslash tricks, nor a tab or
// line break, which browsers drop, so '/\t/evil.test' would become '//evil.test'.
export function safeNextPath(next: string | undefined | null): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return null;
  if ([...next].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f))
    return null;
  return next;
}
