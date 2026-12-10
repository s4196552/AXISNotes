import type { EndpointInfo } from "./gate";

// Where a provider address sends requests, for builds without the native module (the web
// preview and Expo Go), which only ever send to keyless endpoints. The native module uses
// the platform's own URL parser instead (React Native's URL lacks parts of the standard).
//
// Strict on purpose: an address with a backslash, user info or an unusual host form is
// refused or treated as not local, never guessed at.

const PLAIN_HTTP =
  "Plain http:// is only allowed for a server on this phone (localhost or 127.0.0.1). Use https:// for other servers, so keys and notes aren't sent unencrypted.";

export function endpointInfo(url: string): EndpointInfo {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)/i.exec(url.trim());
  if (!m) return { origin: "", local: false, problem: "That isn't a web address." };
  const scheme = m[1]!.toLowerCase();
  const authority = m[2]!;
  if (authority.includes("@"))
    return {
      origin: "",
      local: false,
      problem: "The address can't include a user name or password.",
    };
  const hp = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/i.exec(authority);
  if (!hp) return { origin: "", local: false, problem: "That isn't a web address." };
  const host = hp[1]!.toLowerCase();
  const port = hp[2] ? Number(hp[2]) : scheme === "https" ? 443 : 80;
  const local =
    host === "localhost" ||
    (host.endsWith(".localhost") && host.length > ".localhost".length) ||
    host === "[::1]" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
  const problem =
    scheme === "https"
      ? ""
      : scheme === "http"
        ? local
          ? ""
          : PLAIN_HTTP
        : "The address must start with https://.";
  return { origin: `${scheme}://${host}:${port}`, local, problem };
}
