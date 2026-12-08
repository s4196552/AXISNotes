//! Search by meaning. Each section of a note (the same parts "Ask your vault" sends) is
//! turned into a vector by an embedding model **on this computer**, kept in
//! `<vault>/.axisnotes/embeddings/`, and a question is matched by cosine similarity.
//!
//! The store is a cache: deleting it only means building it again. A rebuild re-embeds
//! only the sections whose text changed. Which notes may be embedded, and which may be
//! returned, is decided by the caller from the vault's AI rules.

use std::collections::HashMap;
use std::future::Future;
use std::path::{Path, PathBuf};

use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::index::passages::{estimate_tokens, sections};
use crate::vault::META_DIR;

/// Characters of a section that are embedded (the start of a long section says what
/// it is about; models have small input limits).
const MAX_CHUNK_CHARS: usize = 2000;
/// Sections sent to the model per request.
const BATCH: usize = 16;
/// Passages one question returns, at most, and per note.
pub const MAX_PASSAGES: usize = 12;
const PER_NOTE: usize = 2;
const VERSION: u32 = 1;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Store {
    pub version: u32,
    pub provider: String,
    pub model: String,
    pub chunks: Vec<Chunk>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chunk {
    pub path: String,
    pub heading: Option<String>,
    /// FNV-1a of the embedded text: unchanged text keeps its vector.
    pub hash: String,
    pub tokens: u32,
    /// The unit-length vector as little-endian f32s, base64.
    pub vector: String,
}

/// A note's path and its body (without frontmatter).
pub struct NoteText {
    pub path: String,
    pub body: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildReport {
    /// Sections sent to the model this time.
    pub embedded: usize,
    /// Sections whose vectors were kept from before.
    pub reused: usize,
    pub notes: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub path: String,
    pub heading: Option<String>,
    pub tokens: u32,
    pub score: f32,
}

/// FNV-1a: stable across Rust versions.
fn fnv(text: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in text.as_bytes() {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

/// One store per provider and model: vectors from different models can't be compared.
pub fn store_path(root: &Path, provider: &str, model: &str) -> PathBuf {
    root.join(META_DIR).join("embeddings").join(format!(
        "{:016x}.json",
        fnv(&format!("{provider}\n{model}"))
    ))
}

pub fn load(root: &Path, provider: &str, model: &str) -> Option<Store> {
    let text = std::fs::read_to_string(store_path(root, provider, model)).ok()?;
    let store: Store = serde_json::from_str(&text).ok()?;
    (store.version == VERSION && store.provider == provider && store.model == model)
        .then_some(store)
}

fn save(root: &Path, store: &Store) -> AppResult<()> {
    let path = store_path(root, &store.provider, &store.model);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string(store).map_err(|e| AppError::Io(e.to_string()))?;
    std::fs::write(&tmp, json)?;
    std::fs::rename(&tmp, &path)?;
    Ok(())
}

fn normalize(mut v: Vec<f32>) -> Vec<f32> {
    let len = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if len > 0.0 {
        v.iter_mut().for_each(|x| *x /= len);
    }
    v
}

fn encode(v: &[f32]) -> String {
    let bytes: Vec<u8> = v.iter().flat_map(|x| x.to_le_bytes()).collect();
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn decode(s: &str) -> Vec<f32> {
    base64::engine::general_purpose::STANDARD
        .decode(s)
        .unwrap_or_default()
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect()
}

fn dot(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() {
        return 0.0;
    }
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

/// The text embedded for a section: its start, with the note's name for context.
fn chunk_text(path: &str, text: &str) -> String {
    let name = path
        .rsplit('/')
        .next()
        .unwrap_or(path)
        .trim_end_matches(".md");
    let body: String = text.trim().chars().take(MAX_CHUNK_CHARS).collect();
    format!("{name}\n{body}")
}

/// Bring the store for `provider`/`model` in step with `notes` (the notes that may be
/// embedded): sections whose text is unchanged keep their vectors, the rest are sent
/// to `embed` in batches, and sections of other notes are dropped. What was embedded
/// before a failure is saved, so the next build continues from there.
pub async fn build<F, Fut>(
    root: &Path,
    provider: &str,
    model: &str,
    notes: &[NoteText],
    mut embed: F,
) -> AppResult<BuildReport>
where
    F: FnMut(Vec<String>) -> Fut,
    Fut: Future<Output = AppResult<Vec<Vec<f32>>>>,
{
    let old = load(root, provider, model).unwrap_or_default();
    let mut known: HashMap<(&str, Option<&str>, &str), &Chunk> = HashMap::new();
    for c in &old.chunks {
        known.insert((&c.path, c.heading.as_deref(), &c.hash), c);
    }
    let mut store = Store {
        version: VERSION,
        provider: provider.to_string(),
        model: model.to_string(),
        chunks: Vec::new(),
    };
    let mut pending: Vec<(Chunk, String)> = Vec::new();
    let mut report = BuildReport {
        notes: notes.len(),
        ..Default::default()
    };
    for note in notes {
        let mut seen: Vec<Option<String>> = Vec::new();
        for s in sections(&note.body) {
            // A repeated heading can't be told apart when its passage is read back.
            if seen.contains(&s.heading) || s.text.trim().is_empty() {
                continue;
            }
            seen.push(s.heading.clone());
            let text = chunk_text(&note.path, &s.text);
            let hash = format!("{:016x}", fnv(&text));
            if let Some(c) = known.get(&(note.path.as_str(), s.heading.as_deref(), hash.as_str())) {
                store.chunks.push((*c).clone());
                report.reused += 1;
                continue;
            }
            pending.push((
                Chunk {
                    path: note.path.clone(),
                    heading: s.heading,
                    hash,
                    tokens: estimate_tokens(&s.text),
                    vector: String::new(),
                },
                text,
            ));
        }
    }
    for batch in pending.chunks(BATCH) {
        let inputs = batch.iter().map(|(_, t)| t.clone()).collect();
        let vectors = match embed(inputs).await {
            Ok(v) if v.len() == batch.len() => v,
            Ok(v) => {
                save(root, &store)?;
                return Err(AppError::Ai(format!(
                    "The embedding model returned {} vectors for {} sections.",
                    v.len(),
                    batch.len()
                )));
            }
            Err(e) => {
                save(root, &store)?;
                return Err(e);
            }
        };
        for ((chunk, _), v) in batch.iter().zip(vectors) {
            let mut chunk = chunk.clone();
            chunk.vector = encode(&normalize(v));
            store.chunks.push(chunk);
            report.embedded += 1;
        }
    }
    save(root, &store)?;
    Ok(report)
}

/// The sections closest in meaning to `question` (its vector), best first: at most
/// `MAX_PASSAGES`, two per note, within `budget` tokens. `keep(path)` applies the AI
/// rules as they are now.
pub fn search(
    store: &Store,
    question: Vec<f32>,
    budget: u32,
    keep: &dyn Fn(&str) -> bool,
) -> Vec<Hit> {
    let q = normalize(question);
    let mut scored: Vec<(f32, &Chunk)> = store
        .chunks
        .iter()
        .map(|c| (dot(&q, &decode(&c.vector)), c))
        .filter(|(s, _)| *s > 0.0)
        .collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut out: Vec<Hit> = Vec::new();
    let mut per_note: HashMap<&str, usize> = HashMap::new();
    let mut allowed: HashMap<&str, bool> = HashMap::new();
    let mut used = 0u32;
    for (score, c) in scored {
        if out.len() >= MAX_PASSAGES {
            break;
        }
        if !*allowed.entry(&c.path).or_insert_with(|| keep(&c.path)) {
            continue;
        }
        let n = per_note.entry(&c.path).or_default();
        if *n >= PER_NOTE || used + c.tokens > budget {
            continue;
        }
        *n += 1;
        used += c.tokens;
        out.push(Hit {
            path: c.path.clone(),
            heading: c.heading.clone(),
            tokens: c.tokens,
            score,
        });
    }
    out
}

/// Remove every store of a vault (they are rebuilt on demand).
pub fn clear(root: &Path) -> AppResult<()> {
    let dir = root.join(META_DIR).join("embeddings");
    match std::fs::remove_dir_all(dir) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// A stand-in embedding: how often each of a few words occurs.
    fn fake(text: &str) -> Vec<f32> {
        let t = text.to_lowercase();
        ["cell", "energy", "money", "budget", "dog"]
            .iter()
            .map(|w| t.matches(w).count() as f32)
            .collect()
    }

    fn note(path: &str, body: &str) -> NoteText {
        NoteText {
            path: path.into(),
            body: body.into(),
        }
    }

    async fn run(root: &Path, notes: &[NoteText], calls: &RefCell<usize>) -> BuildReport {
        build(root, "ollama", "nomic", notes, |inputs: Vec<String>| {
            *calls.borrow_mut() += inputs.len();
            async move { Ok(inputs.iter().map(|t| fake(t)).collect()) }
        })
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn builds_reuses_and_finds_sections_by_meaning() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let calls = RefCell::new(0);
        let notes = vec![
            note(
                "Bio.md",
                "intro\n# Energy\nThe cell makes energy. Energy!\n# Dogs\ndog dog\n",
            ),
            note("Money.md", "# Budget\nmoney and budget, budget\n"),
        ];
        let r = run(root, &notes, &calls).await;
        assert_eq!((r.embedded, r.reused, r.notes), (4, 0, 2));

        // Unchanged sections aren't sent again; a changed one is.
        let mut notes = notes;
        notes[1] = note("Money.md", "# Budget\nmoney, budget and more budget\n");
        let r = run(root, &notes, &calls).await;
        assert_eq!((r.embedded, r.reused), (1, 3));
        assert_eq!(*calls.borrow(), 5);

        let store = load(root, "ollama", "nomic").unwrap();
        let hits = search(&store, fake("cell energy"), 8000, &|_| true);
        assert_eq!(hits[0].path, "Bio.md");
        assert_eq!(hits[0].heading.as_deref(), Some("Energy"));
        // Sections that share nothing with the question aren't returned.
        assert!(hits.iter().all(|h| h.path == "Bio.md"));

        // The rules as they are now decide what comes back.
        let hits = search(&store, fake("budget"), 8000, &|p| p != "Money.md");
        assert!(hits.is_empty());

        // Another model has its own store.
        assert!(load(root, "ollama", "other").is_none());
    }

    #[tokio::test]
    async fn drops_notes_that_may_no_longer_be_embedded_and_saves_progress_on_failure() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let calls = RefCell::new(0);
        run(root, &[note("A.md", "cell"), note("B.md", "dog")], &calls).await;
        run(root, &[note("A.md", "cell")], &calls).await;
        let store = load(root, "ollama", "nomic").unwrap();
        assert_eq!(store.chunks.len(), 1);

        let err = build(
            root,
            "ollama",
            "nomic",
            &[note("A.md", "cell"), note("C.md", "x")],
            |_| async { Err(AppError::Ai("offline".into())) },
        )
        .await
        .unwrap_err();
        assert!(err.to_string().contains("offline"));
        // A.md's vector, unchanged, is still there.
        assert_eq!(load(root, "ollama", "nomic").unwrap().chunks.len(), 1);

        clear(root).unwrap();
        assert!(load(root, "ollama", "nomic").is_none());
    }

    #[test]
    fn vectors_survive_the_round_trip() {
        let v = normalize(vec![3.0, 4.0]);
        assert_eq!(decode(&encode(&v)), vec![0.6, 0.8]);
    }
}
