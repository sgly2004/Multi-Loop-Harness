export function join(...parts: string[]) {
  return parts.filter(Boolean).join("/");
}
export function resolve(...parts: string[]) {
  return join(...parts);
}
export function dirname(value: string) {
  return value.split("/").slice(0, -1).join("/");
}
export function basename(value: string) {
  return value.split("/").pop() || "";
}
export default { join, resolve, dirname, basename };
