// Metro for the AXISNotes phone app. The app shares pure TypeScript modules with the desktop
// (`@axis/lib/*` → ../src/lib/*, see docs/MOBILE.md). Packages those shared files import
// (such as `yaml`) are resolved from this app's node_modules, never the desktop's, so the
// phone bundle has one copy of each and only what this package.json installs.
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const appRoot = __dirname;
const desktopSrc = path.resolve(appRoot, "../src");
const config = getDefaultConfig(appRoot);

config.watchFolders = [...(config.watchFolders ?? []), desktopSrc];

const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstream ?? context.resolveRequest;
  if (moduleName.startsWith("@axis/")) {
    return resolve(context, path.join(desktopSrc, moduleName.slice("@axis/".length)), platform);
  }
  const bare = !moduleName.startsWith(".") && !path.isAbsolute(moduleName);
  if (bare && context.originModulePath.startsWith(desktopSrc + path.sep)) {
    return resolve(
      { ...context, originModulePath: path.join(appRoot, "package.json") },
      moduleName,
      platform,
    );
  }
  return resolve(context, moduleName, platform);
};

module.exports = config;
