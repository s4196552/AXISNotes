package app.axis.ai

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

// AI provider keys for AXISNotes on Android.
//
// Keys are encrypted with an AES key that lives in the Android Keystore (it never leaves
// it) and only the ciphertext is kept in this app's private preferences. JavaScript can
// save, check and delete a key but never read one: requests that need a key are sent from
// here, and the key header is added here.
//
// Each key is bound to the endpoint origin (scheme, host, port) it was saved for and is
// only ever sent there. Endpoints must be https://, or http:// to this phone itself.

class AiError(message: String) : CodedException(message)

class AxisAiModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw AiError("The app isn't ready yet.")

  private val prefs
    get() = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  override fun definition() = ModuleDefinition {
    Name("AxisAi")

    // Where requests to `url` would go, as the platform's own parser reads it: its origin,
    // whether it stays on this phone, and why it can't be used (empty when it can).
    Function("endpoint") { url: String ->
      val parsed = parse(url)
      mapOf(
        "origin" to (parsed?.let(::originOf) ?: ""),
        "local" to (parsed?.let(::isLocal) ?: false),
        "problem" to problem(parsed),
      )
    }

    AsyncFunction("setKey") { id: String, endpoint: String, key: String ->
      val uri = usable(endpoint)
      val trimmed = key.trim()
      if (trimmed.isEmpty()) throw AiError("The key is empty.")
      val entry = JSONObject().put("origin", originOf(uri)).put("data", encrypt(trimmed))
      prefs.edit().putString(id, entry.toString()).apply()
    }

    // The origin a saved key is bound to, or null when there's no usable key.
    AsyncFunction("keyOrigin") { id: String ->
      val entry = prefs.getString(id, null) ?: return@AsyncFunction null
      try {
        val json = JSONObject(entry)
        decrypt(json.getString("data")) // a key restored from a backup can't be decrypted
        json.getString("origin")
      } catch (e: Exception) {
        null
      }
    }

    AsyncFunction("deleteKey") { id: String -> prefs.edit().remove(id).apply() }

    AsyncFunction("send") { request: Map<String, Any?> -> send(request) }
  }

  private fun send(request: Map<String, Any?>): Map<String, Any> {
    val uri = usable(request["url"] as? String ?: "")
    val method = (request["method"] as? String ?: "GET").uppercase()
    if (method != "GET" && method != "POST") throw AiError("Unsupported method $method.")
    @Suppress("UNCHECKED_CAST")
    val headers = (request["headers"] as? Map<String, Any?>) ?: emptyMap()
    val keyId = request["keyId"] as? String
    val auth = request["auth"] as? String ?: "none"
    val body = request["body"] as? String

    val conn = uri.toURL().openConnection() as HttpURLConnection
    try {
      conn.instanceFollowRedirects = false // a redirect could carry the key elsewhere
      conn.connectTimeout = 15_000
      conn.readTimeout = ((request["timeoutMs"] as? Number)?.toInt() ?: 120_000)
      conn.requestMethod = method
      conn.useCaches = false
      for ((name, value) in headers) {
        if (name.lowercase() in KEY_HEADERS) throw AiError("Key headers are added by the app.")
        conn.setRequestProperty(name, value.toString())
      }
      if (keyId != null && auth != "none") {
        val entry = prefs.getString(keyId, null)?.let(::JSONObject)
          ?: throw AiError("No API key is saved for this provider.")
        val origin = entry.getString("origin")
        if (origin != originOf(uri)) {
          throw AiError(
            "This provider's key was saved for $origin, not ${originOf(uri)}. Save the key again for the new address.",
          )
        }
        val key = try {
          decrypt(entry.getString("data"))
        } catch (e: Exception) {
          throw AiError("This provider's key can't be read on this phone any more. Save it again.")
        }
        when (auth) {
          "bearer" -> conn.setRequestProperty("Authorization", "Bearer $key")
          "x-api-key" -> conn.setRequestProperty("x-api-key", key)
          "x-goog-api-key" -> conn.setRequestProperty("x-goog-api-key", key)
          else -> throw AiError("Unknown key style $auth.")
        }
      }
      if (body != null) {
        conn.doOutput = true
        val bytes = body.toByteArray(Charsets.UTF_8)
        conn.setFixedLengthStreamingMode(bytes.size)
        conn.outputStream.use { it.write(bytes) }
      }
      val status = conn.responseCode
      val stream = if (status >= 400) conn.errorStream else conn.inputStream
      return mapOf("status" to status, "body" to (stream?.let(::readCapped) ?: ""))
    } catch (e: CodedException) {
      throw e
    } catch (e: Exception) {
      throw AiError("Couldn't reach ${uri.host}: ${e.message ?: e.javaClass.simpleName}")
    } finally {
      conn.disconnect()
    }
  }

  private fun readCapped(input: InputStream): String {
    val out = ByteArrayOutputStream()
    val buf = ByteArray(16_384)
    input.use {
      while (true) {
        val n = it.read(buf)
        if (n < 0) break
        out.write(buf, 0, n)
        if (out.size() > MAX_BODY) throw AiError("The response was too large.")
      }
    }
    return out.toString("UTF-8")
  }

  // ---- Endpoints ----

  private fun parse(url: String): URI? =
    try {
      val uri = URI(url.trim())
      if (uri.host.isNullOrEmpty()) null else uri
    } catch (e: Exception) {
      null
    }

  private fun problem(uri: URI?): String =
    when {
      uri == null -> "That isn't a web address."
      uri.rawUserInfo != null -> "The address can't include a user name or password."
      uri.scheme?.lowercase() == "https" -> ""
      uri.scheme?.lowercase() == "http" && isLocal(uri) -> ""
      uri.scheme?.lowercase() == "http" -> PLAIN_HTTP
      else -> "The address must start with https://."
    }

  private fun usable(url: String): URI {
    val uri = parse(url)
    val why = problem(uri)
    if (why.isNotEmpty()) throw AiError(why)
    return uri!!
  }

  private fun originOf(uri: URI): String {
    val scheme = uri.scheme.lowercase()
    val port = if (uri.port == -1) (if (scheme == "https") 443 else 80) else uri.port
    return "$scheme://${uri.host.lowercase()}:$port"
  }

  // On this phone: localhost, a name under it, or a loopback address. Names aren't looked
  // up, so a name that only resolves to 127.0.0.1 doesn't count.
  private fun isLocal(uri: URI): Boolean {
    val host = uri.host?.lowercase() ?: return false
    if (uri.rawUserInfo != null) return false
    return host == "localhost" ||
      (host.endsWith(".localhost") && host.length > ".localhost".length) ||
      host == "[::1]" ||
      LOOPBACK_V4.matches(host)
  }

  // ---- Encryption with a Keystore key ----

  private fun secretKey(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
    val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    gen.init(
      KeyGenParameterSpec.Builder(
        ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return gen.generateKey()
  }

  private fun encrypt(text: String): String {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, secretKey())
    val sealed = cipher.doFinal(text.toByteArray(Charsets.UTF_8))
    return b64(cipher.iv) + ":" + b64(sealed)
  }

  private fun decrypt(data: String): String {
    val (iv, sealed) = data.split(":").let { it[0] to it[1] }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, unb64(iv)))
    return String(cipher.doFinal(unb64(sealed)), Charsets.UTF_8)
  }

  private fun b64(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP)

  private fun unb64(text: String) = Base64.decode(text, Base64.NO_WRAP)

  companion object {
    private const val PREFS = "app.axis.axisnotes.ai-keys"
    private const val ALIAS = "app.axis.axisnotes.ai-keys"
    private const val MAX_BODY = 8 * 1024 * 1024
    private val KEY_HEADERS = setOf("authorization", "x-api-key", "x-goog-api-key")
    private val LOOPBACK_V4 = Regex("""^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$""")
    private const val PLAIN_HTTP =
      "Plain http:// is only allowed for a server on this phone (localhost or 127.0.0.1). Use https:// for other servers, so keys and notes aren't sent unencrypted."
  }
}
