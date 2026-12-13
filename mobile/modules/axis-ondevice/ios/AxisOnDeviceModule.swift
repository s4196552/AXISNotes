import ExpoModulesCore
import Foundation

#if canImport(FoundationModels)
  import FoundationModels
#endif

// The phone's own AI model on iOS: Apple Intelligence's on-device model through the
// Foundation Models framework (iOS 26+). Notes never leave the phone and no key is involved.
//
// UNTESTED: written without a Mac (T-348). It follows Apple's documented API
// (SystemLanguageModel.default.availability, LanguageModelSession, GenerationOptions) but
// has never been compiled. Build and try it on a Mac before relying on it.
//
// Lifetime: nothing runs at startup. Each request makes its own session and drops it when
// it returns, so the model is only held while a request runs.

private let model = "apple-foundation"

struct OnDeviceError: Error, CustomStringConvertible {
  let description: String
  init(_ message: String) { description = message }
}

public class AxisOnDeviceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("AxisOnDevice")

    AsyncFunction("status") { () -> [String: Any] in
      currentStatus()
    }

    // Apple downloads and prepares the model itself; there's nothing to start here.
    AsyncFunction("download") { () -> [String: Any] in
      currentStatus()
    }

    AsyncFunction("generate") { (request: [String: Any]) async throws -> [String: Any] in
      try await generate(request)
    }
  }
}

private func result(_ state: String, _ detail: String) -> [String: Any] {
  [
    "state": state,
    "model": state == "unavailable" ? "" : model,
    "engine": state == "available" ? "Apple on-device model" : "",
    "detail": detail,
  ]
}

private func currentStatus() -> [String: Any] {
  #if canImport(FoundationModels)
    if #available(iOS 26.0, *) {
      switch SystemLanguageModel.default.availability {
      case .available:
        return result("available", "")
      case .unavailable(.deviceNotEligible):
        return result("unavailable", "This iPhone can't run Apple Intelligence.")
      case .unavailable(.appleIntelligenceNotEnabled):
        return result(
          "unavailable", "Turn on Apple Intelligence in Settings to use the phone's own model.")
      case .unavailable(.modelNotReady):
        return result("downloading", "Apple Intelligence is still getting its model ready.")
      case .unavailable:
        return result("unavailable", "Apple's on-device model isn't available right now.")
      }
    }
  #endif
  return result("unavailable", "The phone's own model needs iOS 26 or later with Apple Intelligence.")
}

private func generate(_ request: [String: Any]) async throws -> [String: Any] {
  let system = request["system"] as? String ?? ""
  let prompt = request["prompt"] as? String ?? ""
  if prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
    throw OnDeviceError("There's nothing to send.")
  }
  let maxOut = (request["maxOutputTokens"] as? NSNumber)?.intValue
  #if canImport(FoundationModels)
    if #available(iOS 26.0, *) {
      guard case .available = SystemLanguageModel.default.availability else {
        throw OnDeviceError(
          (currentStatus()["detail"] as? String) ?? "Apple's on-device model isn't ready.")
      }
      let session =
        system.isEmpty ? LanguageModelSession() : LanguageModelSession(instructions: system)
      let options = GenerationOptions(maximumResponseTokens: maxOut)
      do {
        let response = try await session.respond(to: prompt, options: options)
        return ["text": response.content, "engine": "Apple on-device model"]
      } catch let error as LanguageModelSession.GenerationError {
        switch error {
        case .exceededContextWindowSize:
          throw OnDeviceError(
            "This is too long for the phone's own model. Try a shorter note or another provider.")
        case .guardrailViolation:
          throw OnDeviceError("Apple's on-device model declined this request.")
        default:
          throw OnDeviceError("The phone's own model failed: \(error.localizedDescription)")
        }
      }
    }
  #endif
  throw OnDeviceError("The phone's own model needs iOS 26 or later with Apple Intelligence.")
}
