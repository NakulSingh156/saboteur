export function errnoCode(e: unknown): string | undefined {
  if (typeof e === 'object' && e !== null && 'code' in e) {
    return (e as { code: string }).code;
  }
  return undefined;
}
