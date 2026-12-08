import { useEffect, useState } from "react";
import { Bookmark, BookmarkCheck, Search, X } from "lucide-react";
import { useConfig } from "../../app/config";
import { backend, HL_END, HL_START, isBackendError, type SearchHit } from "../../ipc";
import { useAppStore } from "../../app/store";
import { cleanSnippet } from "../../lib/searchText";
import { Highlighted } from "./Highlighted";
import { openOnClick } from "../../lib/openClick";

/** Examples under an empty search box; clicking one adds it to the query. */
const OPERATORS: { example: string; meaning: string }[] = [
  { example: "tag:school", meaning: "notes with a tag (and its child tags)" },
  { example: "path:Daily", meaning: "notes in a folder" },
  { example: "prop:status=done", meaning: "a property with a value" },
  { example: "[status:done]", meaning: "the same, as Obsidian writes it" },
  { example: '"exact phrase"', meaning: "words together, in order" },
  { example: "-word", meaning: "leave out notes with a word" },
  { example: "cat OR dog", meaning: "either word" },
  { example: "task-todo:milk", meaning: "an open task (task-done:, task: for any)" },
  { example: "line:(mix flour)", meaning: "words on the same line (section: under one heading)" },
  { example: String.raw`/\d{4}/`, meaning: "a regular expression" },
  { example: "modified:day-7", meaning: "changed in the last 7 days (or >2026-12-01)" },
];

/** Saved searches: at most this many, newest first. */
const MAX_SAVED = 50;

const DEBOUNCE_MS = 150;

export function SearchPanel() {
  const query = useAppStore((s) => s.searchQuery);
  const setQuery = useAppStore((s) => s.setSearchQuery);
  const structureVersion = useAppStore((s) => s.structureVersion);
  const openFile = useAppStore((s) => s.openFile);
  const saved = useConfig((s) => s.config.savedSearches);
  const updateConfig = useConfig((s) => s.update);
  const isSaved = saved.includes(query.trim());
  const toggleSaved = () => {
    const q = query.trim();
    if (!q) return;
    void updateConfig((c) => ({
      ...c,
      savedSearches: c.savedSearches.includes(q)
        ? c.savedSearches.filter((x) => x !== q)
        : [q, ...c.savedSearches].slice(0, MAX_SAVED),
    }));
  };
  const unsave = (q: string) =>
    void updateConfig((c) => ({ ...c, savedSearches: c.savedSearches.filter((x) => x !== q) }));
  const focusInput = () =>
    document.querySelector<HTMLInputElement>('input[aria-label="Search notes"]')?.focus();
  // Results remember the query they answer; stale ones are simply not shown.
  const [result, setResult] = useState<{
    query: string;
    hits: SearchHit[];
    ms: number;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!query.trim()) return;
    const t = setTimeout(async () => {
      const started = performance.now();
      try {
        const hits = await backend.search(query, 100);
        if (!cancelled) setResult({ query, hits, ms: performance.now() - started, error: null });
      } catch (e) {
        const error = isBackendError(e) ? e.message : String(e);
        if (!cancelled) setResult({ query, hits: [], ms: 0, error });
      }
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, structureVersion]);

  const current = query.trim() && result?.query === query ? result : null;
  const hits = current && !current.error ? current.hits : null;
  const error = current?.error ?? null;
  const ms = current?.ms ?? null;

  return (
    <div className="panel">
      <label className="panel-search">
        <Search size={14} aria-hidden />
        <input
          type="search"
          aria-label="Search notes"
          placeholder="Search…  tag:  path:  prop:k=v  -word"
          value={query}
          autoFocus
          onChange={(e) => setQuery(e.target.value)}
        />
        {query.trim() && (
          <button
            type="button"
            className="search-save"
            aria-pressed={isSaved}
            aria-label={isSaved ? "Remove saved search" : "Save this search"}
            title={isSaved ? "Remove saved search" : "Save this search"}
            onClick={toggleSaved}
          >
            {isSaved ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
          </button>
        )}
      </label>
      {!query.trim() && saved.length > 0 && (
        <div className="search-saved">
          <p className="panel-note muted">Saved searches</p>
          <ul aria-label="Saved searches">
            {saved.map((q) => (
              <li key={q}>
                <button
                  className="search-op"
                  onClick={() => {
                    setQuery(q);
                    focusInput();
                  }}
                >
                  <code>{q}</code>
                </button>
                <button
                  type="button"
                  className="search-unsave"
                  aria-label={`Remove saved search ${q}`}
                  title="Remove"
                  onClick={() => unsave(q)}
                >
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!query.trim() && (
        <div className="search-help">
          <p className="panel-note muted">
            Search note text, titles and grid cells. Combine words with:
          </p>
          <ul aria-label="Search operators">
            {OPERATORS.map((o) => (
              <li key={o.example}>
                <button
                  className="search-op"
                  onClick={() => {
                    setQuery(o.example);
                    focusInput();
                  }}
                >
                  <code>{o.example}</code>
                </button>
                <span className="muted">{o.meaning}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && <p className="panel-note error">{error}</p>}
      {hits && (
        <p className="panel-note muted search-summary" aria-live="polite">
          {hits.length === 0
            ? "No results"
            : `${hits.length}${hits.length === 100 ? "+" : ""} ${hits.length === 1 ? "result" : "results"}`}
          {ms !== null && hits.length > 0 && ` · ${Math.round(ms)} ms`}
        </p>
      )}
      <ul className="panel-list" aria-label="Search results">
        {hits?.map((hit) => (
          <li key={hit.path}>
            <button
              className="panel-item"
              {...openOnClick((newTab) =>
                openFile(hit.path, hit.heading ? { heading: hit.heading } : undefined, { newTab }),
              )}
            >
              <span className="panel-item-title">
                {hit.title}
                {hit.heading && hit.heading !== hit.title && (
                  <span className="search-heading muted"> › {hit.heading}</span>
                )}
              </span>
              <span className="panel-item-path muted">{hit.path}</span>
              {hit.snippet && (
                <span className="panel-item-snippet">
                  <Highlighted text={cleanSnippet(hit.snippet)} start={HL_START} end={HL_END} />
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
