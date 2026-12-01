/** Electron 会把主进程抛出的错误包装成 "Error invoking remote method 'x': Error: ..."，这里扒掉外壳 */
export function cleanError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const stripped = raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
  return stripped.trim() || '操作失败，请稍后再试';
}
