import ExpoModulesCore
import Foundation

// A folder picked in the Files app is only reachable while the app keeps its security scope.
// A bookmark saved from it gets that access back after the app restarts.
public class VaultBookmarkModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VaultBookmark")

    // Bookmark data (base64) for a picked folder's file:// URI.
    Function("create") { (uri: String) throws -> String in
      guard let url = URL(string: uri) else { throw BookmarkException("Not a folder address: \(uri)") }
      let accessing = url.startAccessingSecurityScopedResource()
      defer { if accessing { url.stopAccessingSecurityScopedResource() } }
      let data = try url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil)
      return data.base64EncodedString()
    }

    // The folder's current URI with access started (kept for the app's lifetime), and a fresh
    // bookmark when the old one has gone stale (the folder moved or was renamed).
    Function("resolve") { (bookmark: String) throws -> [String: Any] in
      guard let data = Data(base64Encoded: bookmark) else { throw BookmarkException("Damaged bookmark") }
      var stale = false
      let url = try URL(
        resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &stale)
      let accessing = url.startAccessingSecurityScopedResource()
      var current = bookmark
      if stale, let fresh = try? url.bookmarkData(
        options: [], includingResourceValuesForKeys: nil, relativeTo: nil) {
        current = fresh.base64EncodedString()
      }
      return ["uri": url.absoluteString, "accessing": accessing, "bookmark": current]
    }
  }
}

final class BookmarkException: GenericException<String> {
  override var reason: String { param }
}
