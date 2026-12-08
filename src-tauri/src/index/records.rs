//! Every indexed file with its properties, tags and links, for database views (`.base`
//! files, T-321). One query instead of reading each note.

use serde::Serialize;

use super::{db_err, Index};
use crate::error::AppResult;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NoteRecord {
    pub path: String,
    pub mtime_ms: u64,
    /// Frontmatter and inline `key:: value` properties.
    pub props: serde_json::Value,
    /// Lower-case, without `#`.
    pub tags: Vec<String>,
    /// Link targets as written (`[[Note#h|x]]` gives `Note`), embeds included.
    pub links: Vec<String>,
}

const SEP: char = '\u{1f}';

fn split(list: Option<String>) -> Vec<String> {
    let mut out: Vec<String> = list
        .map(|s| s.split(SEP).map(str::to_string).collect())
        .unwrap_or_default();
    out.sort();
    out.dedup();
    out
}

impl Index {
    pub fn records(&self) -> AppResult<Vec<NoteRecord>> {
        let mut stmt = self
            .conn()
            .prepare(
                "SELECT n.path, n.mtime, n.props,
                   (SELECT group_concat(t.tag, char(31)) FROM tags t WHERE t.note_id = n.id),
                   (SELECT group_concat(l.target, char(31)) FROM links l WHERE l.note_id = n.id)
                 FROM notes n ORDER BY n.path",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |r| {
                let props: String = r.get(2)?;
                Ok(NoteRecord {
                    path: r.get(0)?,
                    mtime_ms: r.get::<_, i64>(1)? as u64,
                    props: serde_json::from_str(&props)
                        .unwrap_or_else(|_| serde_json::Value::Object(Default::default())),
                    tags: split(r.get(3)?),
                    links: split(r.get(4)?),
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }
}
