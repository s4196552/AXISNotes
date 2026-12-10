import ExpoModulesCore
import Foundation
import Security

// AI provider keys for AXISNotes on iOS (see the Android module for the design).
//
// Each key is a Keychain item (this device only, readable after first unlock) holding the
// key and the endpoint origin it was saved for. JavaScript can save, check and delete a
// key but never read one: requests that need a key are sent from here.

struct AiError: Error, CustomStringConvertible {
  let description: String
  init(_ message: String) { description = message }
}

private let service = "app.axis.axisnotes.ai-keys"
private let keyHeaders: Set<String> = ["authorization", "x-api-key", "x-goog-api-key"]
private let maxBody = 8 * 1024 * 1024
private let plainHttp =
  "Plain http:// is only allowed for a server on this phone (localhost or 127.0.0.1). Use https:// for other servers, so keys and notes aren't sent unencrypted."

public class AxisAiModule: Module {
  public func definition() -> ModuleDefinition {
    Name("AxisAi")

    Function("endpoint") { (url: String) -> [String: Any] in
      let parsed = parse(url)
      return [
        "origin": parsed.map(originOf) ?? "",
        "local": parsed.map(isLocal) ?? false,
        "problem": problem(parsed),
      ]
    }

    AsyncFunction("setKey") { (id: String, endpoint: String, key: String) throws in
      let url = try usable(endpoint)
      let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines)
      if trimmed.isEmpty { throw AiError("The key is empty.") }
      let entry = try JSONSerialization.data(withJSONObject: [
        "origin": originOf(url), "key": trimmed,
      ])
      deleteItem(id)
      let status = SecItemAdd(
        [
          kSecClass: kSecClassGenericPassword,
          kSecAttrService: service,
          kSecAttrAccount: id,
          kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
          kSecValueData: entry,
        ] as CFDictionary, nil)
      if status != errSecSuccess { throw AiError("The key couldn't be saved (\(status)).") }
    }

    AsyncFunction("keyOrigin") { (id: String) -> String? in
      readItem(id)?["origin"]
    }

    AsyncFunction("deleteKey") { (id: String) in
      deleteItem(id)
    }

    AsyncFunction("send") { (request: [String: Any], promise: Promise) in
      do {
        try send(request, promise)
      } catch {
        promise.reject("ERR_AI", String(describing: error))
      }
    }
  }
}

// ---- Keychain ----

private func readItem(_ id: String) -> [String: String]? {
  var out: CFTypeRef?
  let status = SecItemCopyMatching(
    [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: service,
      kSecAttrAccount: id,
      kSecReturnData: true,
      kSecMatchLimit: kSecMatchLimitOne,
    ] as CFDictionary, &out)
  guard status == errSecSuccess, let data = out as? Data,
    let json = try? JSONSerialization.jsonObject(with: data) as? [String: String]
  else { return nil }
  return json
}

private func deleteItem(_ id: String) {
  SecItemDelete(
    [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: service,
      kSecAttrAccount: id,
    ] as CFDictionary)
}

// ---- Endpoints ----

private func parse(_ text: String) -> URLComponents? {
  guard let c = URLComponents(string: text.trimmingCharacters(in: .whitespaces)),
    let host = c.host, !host.isEmpty
  else { return nil }
  return c
}

private func problem(_ c: URLComponents?) -> String {
  guard let c = c else { return "That isn't a web address." }
  if c.user != nil || c.password != nil {
    return "The address can't include a user name or password."
  }
  switch c.scheme?.lowercased() {
  case "https": return ""
  case "http": return isLocal(c) ? "" : plainHttp
  default: return "The address must start with https://."
  }
}

private func usable(_ text: String) throws -> URLComponents {
  let c = parse(text)
  let why = problem(c)
  if !why.isEmpty { throw AiError(why) }
  return c!
}

private func originOf(_ c: URLComponents) -> String {
  let scheme = (c.scheme ?? "").lowercased()
  let port = c.port ?? (scheme == "https" ? 443 : 80)
  return "\(scheme)://\(hostOf(c)):\(port)"
}

/// The host as the Android module writes it: lowercased, IPv6 in brackets.
private func hostOf(_ c: URLComponents) -> String {
  let host = (c.host ?? "").lowercased()
  return host.contains(":") && !host.hasPrefix("[") ? "[\(host)]" : host
}

private func isLocal(_ c: URLComponents) -> Bool {
  if c.user != nil || c.password != nil { return false }
  let host = hostOf(c)
  if host == "localhost" || host == "[::1]" { return true }
  if host.hasSuffix(".localhost") && host.count > ".localhost".count { return true }
  let parts = host.split(separator: ".", omittingEmptySubsequences: false)
  return parts.count == 4 && parts[0] == "127" && parts.allSatisfy { Int($0) != nil }
}

// ---- Sending ----

private final class NoRedirects: NSObject, URLSessionTaskDelegate {
  // A redirect could carry the key elsewhere, so the 3xx response is returned as it is.
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

private let session: URLSession = {
  let config = URLSessionConfiguration.ephemeral
  config.urlCache = nil
  return URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
}()

private func send(_ request: [String: Any], _ promise: Promise) throws {
  let c = try usable(request["url"] as? String ?? "")
  guard let url = c.url else { throw AiError("That isn't a web address.") }
  let method = (request["method"] as? String ?? "GET").uppercased()
  if method != "GET" && method != "POST" { throw AiError("Unsupported method \(method).") }
  var req = URLRequest(url: url)
  req.httpMethod = method
  req.timeoutInterval = (request["timeoutMs"] as? Double).map { $0 / 1000 } ?? 120
  for (name, value) in request["headers"] as? [String: Any] ?? [:] {
    if keyHeaders.contains(name.lowercased()) {
      throw AiError("Key headers are added by the app.")
    }
    req.setValue("\(value)", forHTTPHeaderField: name)
  }
  let auth = request["auth"] as? String ?? "none"
  if let keyId = request["keyId"] as? String, auth != "none" {
    guard let item = readItem(keyId), let origin = item["origin"], let key = item["key"] else {
      throw AiError("No API key is saved for this provider.")
    }
    if origin != originOf(c) {
      throw AiError(
        "This provider's key was saved for \(origin), not \(originOf(c)). Save the key again for the new address."
      )
    }
    switch auth {
    case "bearer": req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
    case "x-api-key": req.setValue(key, forHTTPHeaderField: "x-api-key")
    case "x-goog-api-key": req.setValue(key, forHTTPHeaderField: "x-goog-api-key")
    default: throw AiError("Unknown key style \(auth).")
    }
  }
  if let body = request["body"] as? String { req.httpBody = Data(body.utf8) }
  let host = c.host ?? ""
  session.dataTask(with: req) { data, response, error in
    if let error = error {
      promise.reject("ERR_AI", "Couldn't reach \(host): \(error.localizedDescription)")
      return
    }
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    let data = data ?? Data()
    if data.count > maxBody {
      promise.reject("ERR_AI", "The response was too large.")
      return
    }
    promise.resolve(["status": status, "body": String(decoding: data, as: UTF8.self)])
  }.resume()
}
