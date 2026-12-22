const MAX_NAME_CHARS = 214;
const PACKAGE_NAME =
  /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/i;

// Names reach output and URLs, so only npm-shaped ones get through.
export function isPackageName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_NAME_CHARS &&
    PACKAGE_NAME.test(value)
  );
}
