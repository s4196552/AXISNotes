import { useState } from "react";
import { backend, isBackendError, type AiProviderKind, type AiSettingsView } from "../../ipc";
import { useConfig } from "../../app/config";

// Settings → AI → Search by meaning (T-322). Notes are embedded only by a model on this
// computer; the vectors live in `.axisnotes/embeddings/` and can be rebuilt at any time.

/** Providers with an OpenAI-compatible `/embeddings` endpoint that can run locally. */
const EMBEDDING_KINDS: AiProviderKind[] = ["ollama", "lmstudio", "custom"];

const message = (e: unknown) => (isBackendError(e) ? e.message : String(e));

export function SemanticSettings({ view }: { view: AiSettingsView }) {
  const semantic = useConfig((s) => s.config.ai.semantic);
  const update = useConfig((s) => s.update);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const host = backend.semanticSearch;
  if (!host) return null;

  const locals = view.providers.filter(
    (p) => p.local && p.enabled && EMBEDDING_KINDS.includes(p.kind),
  );
  const provider = semantic?.provider ?? "";
  const model = semantic?.model ?? "";
  const set = (patch: Partial<{ provider: string; model: string }>) => {
    setStatus(null);
    setError(null);
    void update((c) => ({
      ...c,
      ai: { ...c.ai, semantic: { provider, model, ...c.ai.semantic, ...patch } },
    }));
  };

  const build = async () => {
    setBuilding(true);
    setStatus("Reading your notes…");
    setError(null);
    try {
      const r = await host.index(provider, model.trim());
      setStatus(
        `Up to date: ${r.notes} notes. ${r.embedded} sections embedded now, ${r.reused} unchanged.`,
      );
    } catch (e) {
      setStatus(null);
      setError(message(e));
    } finally {
      setBuilding(false);
    }
  };

  return (
    <section className="ai-section" aria-label="Search by meaning">
      <h3>Search by meaning</h3>
      <p className="settings-hint muted">
        “Ask your vault” can also find passages that match what a question means, not only its
        words. An embedding model on this computer (for example <code>nomic-embed-text</code> in
        Ollama) reads your notes; nothing is sent elsewhere. Notes marked <strong>Never</strong> are
        left out. The index is kept in <code>.axisnotes/embeddings</code> and only changed sections
        are read again when you update it.
      </p>
      {locals.length === 0 ? (
        <p className="muted">
          Add Ollama, LM Studio or a localhost endpoint under Providers first.
        </p>
      ) : (
        <div className="ai-provider-row">
          <label>
            Provider{" "}
            <select
              aria-label="Embedding provider"
              value={provider}
              onChange={(e) => set({ provider: e.target.value })}
            >
              <option value="">Off</option>
              {locals.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Model{" "}
            <input
              aria-label="Embedding model"
              placeholder="nomic-embed-text"
              value={model}
              onChange={(e) => set({ model: e.target.value })}
            />
          </label>
          <button
            type="button"
            disabled={building || !provider || !model.trim()}
            onClick={() => void build()}
          >
            {building ? "Building…" : "Build or update index"}
          </button>
        </div>
      )}
      {status && (
        <p className="muted" role="status">
          {status}
        </p>
      )}
      {error && (
        <p className="ai-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
