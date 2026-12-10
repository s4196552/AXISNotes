// Links the system hands the app. A share from the iOS share extension arrives as
// axisnotes://dataUrl=…; the share hook reads it, so the router just shows the app.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  if (path.includes("dataUrl=")) return "/";
  return path;
}
