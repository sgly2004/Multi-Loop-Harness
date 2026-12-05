/** Snapshot file input lists before any await — FileList can be cleared by the browser. */
export function snapshotInputFiles(files: FileList | File[] | null | undefined): File[] {
  if (!files) return [];
  return Array.from(files);
}
