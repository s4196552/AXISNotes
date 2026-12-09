import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Clapperboard, ImagePlus, Pencil, Plus, Search, Tv, X } from "lucide-react";
import { LibraryIcon } from "../icons/selectedIcons";
import { backend, isBackendError } from "../../ipc";
import { useAppStore } from "../../app/store";
import { useConfig } from "../../app/config";
import { useUi } from "../commands/ui";
import { resolveAttachment } from "../../lib/attachments";
import { splitFrontmatter, withFrontmatter } from "../../lib/markdown";
import { editNote } from "../files/editNote";
import { renameEntry } from "../files/renameEntry";
import {
  applyFields,
  choices,
  emptyFields,
  fieldsOf,
  fileNameFor,
  type Filter,
  inLibrary,
  type ItemFields,
  itemFromNote,
  type Kind,
  KIND_INFO,
  KINDS,
  type LibraryItem,
  newItemNote,
  NO_FILTER,
  NOT_RATED,
  numberLabel,
  RATINGS,
  ratingTone,
  selectItems,
  type SortKey,
  SORTS,
  statusTone,
} from "./libraryModel";
import { useLibraryRequests } from "./libraryActions";
import "./library.css";

// AXISLibrary (T-313): the library as a gallery of covers. Each card is a note in the
// library folder; clicking it opens the note. Filters by type, status, rating and tag, a
// search box and a sort order pick what's shown. "Add" makes a new item's note (with an
// uploaded cover); the pencil on a card edits its details.

const errorText = (e: unknown) => (isBackendError(e) ? e.message : String(e));
const PREFS_KEY = "axisnotes:library-view";

const KIND_ICON: Record<Kind, typeof BookOpen> = {
  book: BookOpen,
  movie: Clapperboard,
  show: Tv,
};

function loadPrefs(): { filter: Filter; sort: SortKey } {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as {
      kind?: unknown;
      sort?: unknown;
    } | null;
    const kind = KINDS.find((k) => k === v?.kind) ?? "all";
    const sort = SORTS.find((s) => s.id === v?.sort)?.id ?? "title";
    return { filter: { ...NO_FILTER, kind }, sort };
  } catch {
    return { filter: NO_FILTER, sort: "title" };
  }
}

/** Every library item, read again when notes change. */
function useLibraryItems(folder: string): LibraryItem[] | null {
  const notes = useAppStore((s) => s.notes);
  const paths = useMemo(
    () => notes.map((n) => n.path).filter((p) => inLibrary(p, folder)),
    [notes, folder],
  );
  const version = useAppStore(
    (s) => `${s.structureVersion}:${paths.map((p) => s.contentVersions[p] ?? 0).join(",")}`,
  );
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      paths.map((p) =>
        backend.readFile(p).then(
          (f) => itemFromNote(p, f.content, f.modifiedMs),
          () => null,
        ),
      ),
    ).then((all) => {
      if (!cancelled) setItems(all.filter((x): x is LibraryItem => x !== null));
    });
    return () => {
      cancelled = true;
    };
  }, [paths, version]);
  return items;
}

export function LibraryView() {
  const enabled = useConfig((s) => s.config.plugins.library.enabled);
  if (!enabled) {
    return (
      <div className="library-off empty">
        <LibraryIcon size={28} aria-hidden="true" />
        <p>AXISLibrary is turned off.</p>
        <button
          type="button"
          className="pill"
          onClick={() => useUi.getState().open({ kind: "settings", section: "plugins" })}
        >
          Open Settings → Plugins
        </button>
      </div>
    );
  }
  return <LibraryBody />;
}

function LibraryBody() {
  const cfg = useConfig((s) => s.config.plugins.library);
  const items = useLibraryItems(cfg.folder);
  const [prefs, setPrefs] = useState(loadPrefs);
  // "Library: Add…" from the palette or the ribbon: asked before the view opened, or while
  // it's open.
  const [editing, setEditing] = useState<LibraryItem | "new" | null>(() =>
    useLibraryRequests.getState().pendingAdd ? "new" : null,
  );
  const { filter, sort } = prefs;
  useEffect(() => {
    if (useLibraryRequests.getState().pendingAdd)
      useLibraryRequests.setState({ pendingAdd: false });
    return useLibraryRequests.subscribe((s) => {
      if (!s.pendingAdd) return;
      useLibraryRequests.setState({ pendingAdd: false });
      setEditing("new");
    });
  }, []);
  const setFilter = (patch: Partial<Filter>) =>
    setPrefs((p) => ({ ...p, filter: { ...p.filter, ...patch } }));
  useEffect(() => {
    try {
      localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({ kind: prefs.filter.kind, sort: prefs.sort }),
      );
    } catch {
      // Not kept.
    }
  }, [prefs.filter.kind, prefs.sort]);

  const shown = useMemo(
    () => (items ? selectItems(items, filter, sort) : []),
    [items, filter, sort],
  );
  const opts = useMemo(() => choices(items ?? [], filter.kind), [items, filter.kind]);
  const filtered =
    filter.status !== "" || filter.rating !== "" || filter.tag !== "" || filter.query !== "";

  return (
    <div className="library" style={{ "--lib-card": `${cfg.cardWidth}px` } as React.CSSProperties}>
      <header className="library-head">
        <div className="library-title">
          <LibraryIcon size={18} aria-hidden="true" />
          <h1>Library</h1>
          {items && <span className="muted library-count">{items.length}</span>}
        </div>
        <div className="library-kinds" role="tablist" aria-label="Show">
          {(["all", ...KINDS] as const).map((k) => {
            const count = items?.filter((it) => k === "all" || it.kind === k).length ?? 0;
            return (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={filter.kind === k}
                onClick={() => setFilter({ kind: k, status: "" })}
              >
                {k === "all" ? "All" : KIND_INFO[k].plural}
                <span className="library-kind-count">{count}</span>
              </button>
            );
          })}
        </div>
        <button type="button" className="library-add" onClick={() => setEditing("new")}>
          <Plus size={14} /> Add
        </button>
      </header>
      <div className="library-filters">
        <label className="library-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            aria-label="Search the library"
            placeholder="Search titles, authors, tags…"
            value={filter.query}
            onChange={(e) => setFilter({ query: e.target.value })}
          />
        </label>
        <select
          aria-label="Status"
          value={filter.status}
          onChange={(e) => setFilter({ status: e.target.value })}
        >
          <option value="">Any status</option>
          {opts.statuses.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          aria-label="Rating"
          value={filter.rating}
          onChange={(e) => setFilter({ rating: e.target.value })}
        >
          <option value="">Any rating</option>
          {[...RATINGS, NOT_RATED].map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        {opts.tags.length > 0 && (
          <select
            aria-label="Tag"
            value={filter.tag}
            onChange={(e) => setFilter({ tag: e.target.value })}
          >
            <option value="">Any tag</option>
            {opts.tags.map((t) => (
              <option key={t} value={t}>
                #{t}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Sort by"
          value={sort}
          onChange={(e) => setPrefs((p) => ({ ...p, sort: e.target.value as SortKey }))}
        >
          {SORTS.map((s) => (
            <option key={s.id} value={s.id}>
              Sort: {s.label}
            </option>
          ))}
        </select>
        {filtered && (
          <button
            type="button"
            className="library-clear"
            onClick={() => setFilter({ status: "", rating: "", tag: "", query: "" })}
          >
            Clear filters
          </button>
        )}
      </div>

      {items === null ? (
        <p className="muted library-empty">Loading the library…</p>
      ) : shown.length === 0 ? (
        <div className="library-empty">
          {items.length === 0 ? (
            <>
              <p>Your library is empty.</p>
              <p className="muted">
                Add books, movies and shows with a cover and details. Each one is a note in “
                {cfg.folder || "the vault"}”.
              </p>
              <button type="button" onClick={() => setEditing("new")}>
                <Plus size={14} /> Add the first item
              </button>
            </>
          ) : (
            <p className="muted">Nothing matches these filters.</p>
          )}
        </div>
      ) : (
        <ul className="library-grid" aria-label="Library items">
          {shown.map((it) => (
            <LibraryCard key={it.path} item={it} onEdit={() => setEditing(it)} />
          ))}
        </ul>
      )}
      {editing && (
        <ItemDialog
          item={editing === "new" ? null : editing}
          kind={filter.kind === "all" ? "book" : filter.kind}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

/** A vault image's address, or null. */
function useCoverUrl(item: LibraryItem): string | null {
  const tree = useAppStore((s) => s.tree);
  if (!item.cover) return null;
  const file = resolveAttachment(item.cover, item.path, tree);
  return file ? backend.fileUrl(file) : null;
}

function LibraryCard({ item, onEdit }: { item: LibraryItem; onEdit(): void }) {
  const cfg = useConfig((s) => s.config.plugins.library);
  const url = useCoverUrl(item);
  const [failed, setFailed] = useState(false);
  const Icon = KIND_ICON[item.kind];
  const open = (newTab: boolean) =>
    useAppStore.getState().openFile(item.path, undefined, { newTab });
  const details = [item.creator, numberLabel(item), item.year === null ? "" : String(item.year)]
    .filter(Boolean)
    .join(" · ");
  const rating = item.rating || NOT_RATED;
  return (
    <li className="library-card">
      <button
        type="button"
        className="library-card-open"
        aria-label={`Open ${item.title}`}
        title={`Open ${item.title}`}
        onClick={(e) => open(e.ctrlKey || e.metaKey)}
        onAuxClick={(e) => {
          if (e.button === 1) open(true);
        }}
      >
        <span className="library-cover">
          {url && !failed ? (
            <img
              src={url}
              alt=""
              loading="lazy"
              draggable={false}
              onError={() => setFailed(true)}
            />
          ) : (
            <span className={`library-cover-blank kind-${item.kind}`} aria-hidden="true">
              <Icon size={34} />
              <span>{item.title}</span>
            </span>
          )}
        </span>
        <span className="library-card-title">{item.title}</span>
        {cfg.showDetails && details && <span className="library-card-row muted">{details}</span>}
        {cfg.showRating && (
          <span className="library-card-row library-strong" data-tone={ratingTone(rating)}>
            {rating}
          </span>
        )}
        {cfg.showTags && (
          <span className="library-card-row library-tags">
            {(item.tags.length ? item.tags : [KIND_INFO[item.kind].label]).slice(0, 3).map((t) => (
              <span key={t} className="library-tag">
                #{t}
              </span>
            ))}
          </span>
        )}
        {cfg.showStatus && item.status && (
          <span className="library-card-row library-strong" data-tone={statusTone(item.status)}>
            {item.status}
          </span>
        )}
      </button>
      <button
        type="button"
        className="library-card-edit"
        aria-label={`Edit ${item.title}`}
        title="Edit details"
        onClick={onEdit}
      >
        <Pencil size={13} />
      </button>
    </li>
  );
}

const IMAGE_TYPES = /^image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml)$/i;

/** Save an image file as a cover; resolves to its vault path. */
async function saveCover(file: File, title: string, folder: string): Promise<string> {
  const ext = (/\.([a-z0-9]+)$/i.exec(file.name)?.[1] ?? file.type.split("/")[1] ?? "png")
    .toLowerCase()
    .replace("jpeg", "jpg")
    .replace("svg+xml", "svg");
  const bytes = new Uint8Array(await file.arrayBuffer());
  return backend.saveAttachment(folder, `${fileNameFor(title || "Cover")}.${ext}`, bytes);
}

/** Add a new item, or edit one's details (its frontmatter). */
function ItemDialog(props: { item: LibraryItem | null; kind: Kind; onClose(): void }) {
  const { item, onClose } = props;
  const cfg = useConfig((s) => s.config.plugins.library);
  const tree = useAppStore((s) => s.tree);
  const [f, setF] = useState<ItemFields>(() => (item ? fieldsOf(item) : emptyFields(props.kind)));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<ItemFields>) => setF((cur) => ({ ...cur, ...patch }));
  const info = KIND_INFO[f.kind];
  const coverFile = f.cover
    ? resolveAttachment(f.cover, item?.path ?? `${cfg.folder}/x.md`, tree)
    : null;
  const coverUrl = coverFile ? backend.fileUrl(coverFile) : null;

  const pickCover = async (file: File | undefined) => {
    if (!file) return;
    if (!IMAGE_TYPES.test(file.type)) {
      setProblem("Choose an image file (PNG, JPEG, WebP, GIF…).");
      return;
    }
    setProblem(null);
    setBusy(true);
    try {
      const cover = await saveCover(file, f.title, cfg.coversFolder);
      // The preview resolves the cover through the file tree.
      await useAppStore.getState().refreshTree();
      set({ cover });
    } catch (e) {
      setProblem(`The image couldn't be saved: ${errorText(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const title = f.title.trim();
    if (!title) {
      setProblem("Give it a title.");
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      if (item) {
        await editNote(item.path, (text) =>
          withFrontmatter(text, applyFields(splitFrontmatter(text).props, f)),
        );
        // A new title renames the note (links to it follow).
        if (fileNameFor(title) !== item.title) {
          const dir = item.path.slice(0, item.path.lastIndexOf("/") + 1);
          await renameEntry(item.path, `${dir}${fileNameFor(title)}.md`);
        }
      } else {
        const folder = cfg.folder.replace(/^\/+|\/+$/g, "");
        const path = await freePath(folder, fileNameFor(title));
        await backend.createFile(path, newItemNote(f));
        await useAppStore.getState().refreshTree();
      }
      onClose();
    } catch (err) {
      setProblem(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        className="modal library-dialog"
        role="dialog"
        aria-label={item ? `Edit ${item.title}` : "Add to the library"}
        onSubmit={(e) => void submit(e)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
      >
        <div className="library-dialog-head">
          <h2>{item ? "Edit details" : "Add to the library"}</h2>
          <button
            type="button"
            className="library-icon-button"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>
        <div className="library-dialog-body">
          <div
            className="library-dialog-cover"
            data-dragging={dragging || undefined}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("Files")) {
                e.preventDefault();
                setDragging(true);
              }
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDragging(false);
              void pickCover(e.dataTransfer.files[0]);
            }}
          >
            {coverUrl ? (
              <img src={coverUrl} alt="Cover" />
            ) : f.cover ? (
              <span className="muted">{f.cover.slice(f.cover.lastIndexOf("/") + 1)}</span>
            ) : (
              <span className="muted">
                <ImagePlus size={26} aria-hidden="true" />
                Drop a cover image here
              </span>
            )}
            <div className="library-dialog-cover-actions">
              <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}>
                {f.cover ? "Change cover…" : "Upload cover…"}
              </button>
              {f.cover && (
                <button type="button" onClick={() => set({ cover: "" })}>
                  Remove
                </button>
              )}
            </div>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              hidden
              aria-label="Cover image"
              onChange={(e) => {
                void pickCover(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
          <div className="library-dialog-fields">
            <div className="library-kind-pick" role="radiogroup" aria-label="Type">
              {KINDS.map((k) => {
                const Icon = KIND_ICON[k];
                return (
                  <label key={k} data-checked={f.kind === k || undefined}>
                    <input
                      type="radio"
                      name="library-kind"
                      checked={f.kind === k}
                      onChange={() =>
                        set({
                          kind: k,
                          status: KIND_INFO[k].statuses.includes(f.status)
                            ? f.status
                            : KIND_INFO[k].statuses[0]!,
                        })
                      }
                    />
                    <Icon size={14} aria-hidden="true" /> {KIND_INFO[k].label}
                  </label>
                );
              })}
            </div>
            <label>
              Title
              <input
                autoFocus
                value={f.title}
                onChange={(e) => set({ title: e.target.value })}
                placeholder="Fahrenheit 451"
              />
            </label>
            <label>
              {info.creator}
              <input value={f.creator} onChange={(e) => set({ creator: e.target.value })} />
            </label>
            <div className="library-dialog-pair">
              <label>
                {info.number}
                <input
                  inputMode="numeric"
                  value={f.number}
                  onChange={(e) => set({ number: e.target.value })}
                />
              </label>
              <label>
                Year
                <input
                  inputMode="numeric"
                  value={f.year}
                  onChange={(e) => set({ year: e.target.value })}
                />
              </label>
            </div>
            <div className="library-dialog-pair">
              <label>
                Status
                <select value={f.status} onChange={(e) => set({ status: e.target.value })}>
                  <option value="">—</option>
                  {[...new Set([...info.statuses, ...(f.status ? [f.status] : [])])].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Rating
                <select value={f.rating} onChange={(e) => set({ rating: e.target.value })}>
                  <option value="">{NOT_RATED}</option>
                  {[
                    ...new Set([
                      ...RATINGS,
                      ...(f.rating && f.rating !== NOT_RATED ? [f.rating] : []),
                    ]),
                  ].map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              Tags
              <input
                value={f.tags}
                onChange={(e) => set({ tags: e.target.value })}
                placeholder="manga, scifi"
              />
            </label>
            <p className="muted library-dialog-hint">
              Other details go in the note's properties. Everything is saved in the note itself.
            </p>
          </div>
        </div>
        {problem && (
          <p className="library-dialog-problem" role="alert">
            {problem}
          </p>
        )}
        <div className="library-dialog-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {item ? "Save" : "Add"}
          </button>
        </div>
      </form>
    </div>
  );
}

/** `folder/name.md`, or `name 2.md`, … if taken. */
async function freePath(folder: string, name: string): Promise<string> {
  const taken = new Set(useAppStore.getState().notes.map((n) => n.path.toLowerCase()));
  const at = (n: string) => (folder ? `${folder}/${n}.md` : `${n}.md`);
  let candidate = at(name);
  for (let i = 2; taken.has(candidate.toLowerCase()); i++) candidate = at(`${name} ${i}`);
  return candidate;
}
