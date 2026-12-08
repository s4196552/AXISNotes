//! Search query language → SQL over the index.
//!
//! `words "exact phrase" -excluded tag:work/alpha path:School file:calc prop:status=done prop:due`
//! plus Obsidian's `[prop:value]`, `content:`, `task:`/`task-todo:`/`task-done:`, `line:(a b)`,
//! `section:(a b)`, `/regex/` and `a OR b`, and `modified:` dates (`2026-12-08`, `>2026-12-01`,
//! `day-7`). Words match as prefixes; everything else is AND-ed. Nested tags match their children.

use rusqlite::types::Value as SqlValue;
use serde::Serialize;

use super::{db_err, like_escape, Index};
use crate::error::{AppError, AppResult};

/// Highlight markers in snippets (the UI turns them into <mark>).
pub const HL_START: char = '\u{1}';
pub const HL_END: char = '\u{2}';

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub title: String,
    /// Body excerpt with matches wrapped in U+0001 … U+0002; empty for filter-only queries.
    pub snippet: String,
    /// The heading the first match sits under (the last one before it), if any.
    pub heading: Option<String>,
}

/// The text of the last Markdown heading at or before byte `offset` of `body`, skipping
/// code blocks. Mirrors `headingAt` in src/lib/searchText.ts.
pub fn heading_at(body: &str, offset: usize) -> Option<String> {
    let mut found = None;
    let mut fence = false;
    let mut pos = 0;
    for line in body.split('\n') {
        if pos > offset {
            break;
        }
        let l = line.trim_end_matches('\r');
        let t = l.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = !fence;
        } else if !fence {
            let hashes = l.chars().take_while(|&c| c == '#').count();
            let rest = &l[hashes..];
            if (1..=6).contains(&hashes) && rest.starts_with([' ', '\t']) {
                let text = rest.trim().trim_end_matches('#').trim_end();
                if !text.is_empty() {
                    found = Some(text.to_string());
                }
            }
        }
        pos += line.len() + 1;
    }
    found
}

/// Where the snippet's first highlighted word first appears in `body` (case-insensitive).
fn first_match_offset(body: &str, snippet: &str) -> Option<usize> {
    let start = snippet.find(HL_START)? + HL_START.len_utf8();
    let end = start + snippet[start..].find(HL_END)?;
    let word = snippet[start..end].to_lowercase();
    if word.is_empty() {
        return None;
    }
    body.to_lowercase().find(&word)
}

/// How a `modified:` date compares.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DateCmp {
    /// On or after.
    Since,
    /// Strictly before.
    Before,
    /// During that day.
    On,
}

/// One part of a query. Everything is AND-ed, except words joined by `OR`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Term {
    Word(String),
    Phrase(String),
    Not(String),
    Tag(String),
    Path(String),
    File(String),
    Prop(String, Option<String>),
    /// `a OR b`: any of these words or phrases.
    Any(Vec<Term>),
    /// `content:word`: the word in the note's text, not its title.
    Content(String),
    /// `task:`, `task-todo:` (`Some(false)`), `task-done:` (`Some(true)`): a task with this text.
    Task(String, Option<bool>),
    /// `line:(a b)`: all the words on one line.
    Line(Vec<String>),
    /// `section:(a b)`: all the words under one heading.
    Section(Vec<String>),
    /// `/regex/` over the note's text.
    Regex(String),
    /// `modified:2026-12-01`, `modified:>2026-12-01`, `modified:day-7` (also `updated:`).
    Modified(DateCmp, String),
}

/// A token: its text and whether the whole of it was in double quotes.
fn tokenize(q: &str) -> Vec<(String, bool)> {
    let mut tokens: Vec<(String, bool)> = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    let mut whole_quoted = false;
    let mut parens = 0usize;
    let mut bracket = false;
    let mut regex = false;
    let mut prev = '\0';
    for c in q.chars() {
        if regex {
            cur.push(c);
            if c == '/' && prev != '\\' && cur.len() > 1 {
                regex = false;
            }
            prev = c;
            continue;
        }
        match c {
            '"' => {
                if !quoted && cur.is_empty() {
                    whole_quoted = true;
                }
                quoted = !quoted;
                if parens > 0 || bracket {
                    cur.push(c);
                }
            }
            '/' if !quoted && cur.is_empty() => {
                regex = true;
                cur.push(c);
            }
            '(' if !quoted => {
                parens += 1;
                cur.push(c);
            }
            ')' if !quoted && parens > 0 => {
                parens -= 1;
                cur.push(c);
            }
            '[' if !quoted && cur.is_empty() => {
                bracket = true;
                cur.push(c);
            }
            ']' if !quoted && bracket => {
                bracket = false;
                cur.push(c);
            }
            c if c.is_whitespace() && !quoted && parens == 0 && !bracket => {
                if !cur.is_empty() {
                    tokens.push((std::mem::take(&mut cur), whole_quoted));
                }
                whole_quoted = false;
            }
            c => cur.push(c),
        }
        prev = c;
    }
    if !cur.is_empty() {
        tokens.push((cur, whole_quoted));
    }
    tokens
}

/// The words of an operator's value: `(a "b c")` or a single word.
fn group_words(val: &str) -> Vec<String> {
    let inner = val
        .strip_prefix('(')
        .and_then(|v| v.strip_suffix(')'))
        .unwrap_or(val);
    tokenize(inner)
        .into_iter()
        .map(|(w, _)| w.trim_matches('"').to_lowercase())
        .filter(|w| !w.is_empty())
        .collect()
}

fn unquote(v: &str) -> String {
    v.trim()
        .strip_prefix('"')
        .and_then(|x| x.strip_suffix('"'))
        .unwrap_or(v.trim())
        .to_string()
}

enum Tok {
    T(Term),
    Or,
}

fn term_of(tok: &str, whole_quoted: bool) -> Option<Tok> {
    if whole_quoted {
        return Some(Tok::T(Term::Phrase(tok.to_string())));
    }
    if tok == "OR" {
        return Some(Tok::Or);
    }
    if tok.len() > 2 && tok.starts_with('/') && tok.ends_with('/') {
        return Some(Tok::T(Term::Regex(tok[1..tok.len() - 1].to_string())));
    }
    // Obsidian's property search: `[status:done]`, `[due]`.
    if tok.len() > 2 && tok.starts_with('[') && tok.ends_with(']') {
        let inner = &tok[1..tok.len() - 1];
        return Some(Tok::T(match inner.split_once(':') {
            Some((k, v)) if !v.trim().is_empty() => {
                Term::Prop(k.trim().to_string(), Some(unquote(v)))
            }
            Some((k, _)) => Term::Prop(k.trim().to_string(), None),
            None => Term::Prop(inner.trim().to_string(), None),
        }));
    }
    if let Some(rest) = tok.strip_prefix('-') {
        return (!rest.is_empty()).then(|| Tok::T(Term::Not(rest.to_string())));
    }
    if let Some((op, val)) = tok.split_once(':') {
        if !val.is_empty() {
            let words = || group_words(val);
            let t = match op.to_lowercase().as_str() {
                "tag" => Some(Term::Tag(val.trim_start_matches('#').to_lowercase())),
                "path" => Some(Term::Path(unquote(val))),
                "file" => Some(Term::File(unquote(val))),
                "prop" | "property" => Some(match val.split_once('=') {
                    Some((k, v)) => Term::Prop(k.to_string(), Some(unquote(v))),
                    None => Term::Prop(val.to_string(), None),
                }),
                "content" => Some(Term::Content(unquote(val))),
                "task" => Some(Term::Task(words().join(" "), None)),
                "task-todo" => Some(Term::Task(words().join(" "), Some(false))),
                "task-done" => Some(Term::Task(words().join(" "), Some(true))),
                "line" => Some(Term::Line(words())),
                "section" => Some(Term::Section(words())),
                "modified" | "updated" | "mtime" => {
                    let (cmp, v) = if let Some(v) = val.strip_prefix(">=") {
                        (DateCmp::Since, v.to_string())
                    } else if let Some(v) = val.strip_prefix("<=") {
                        // Up to and including that day: before the next one.
                        (DateCmp::Before, format!("{v}+1"))
                    } else if let Some(v) = val.strip_prefix('>') {
                        (DateCmp::Since, format!("{v}+1"))
                    } else if let Some(v) = val.strip_prefix('<') {
                        (DateCmp::Before, v.to_string())
                    } else if is_relative(val) {
                        (DateCmp::Since, val.to_string())
                    } else {
                        (DateCmp::On, val.to_string())
                    };
                    Some(Term::Modified(cmp, v))
                }
                _ => None,
            };
            if let Some(t) = t {
                return Some(Tok::T(t));
            }
        }
    }
    if let Some(tag) = tok.strip_prefix('#') {
        if !tag.is_empty() {
            return Some(Tok::T(Term::Tag(tag.to_lowercase())));
        }
    }
    Some(Tok::T(Term::Word(tok.to_string())))
}

fn is_relative(v: &str) -> bool {
    ["day-", "week-", "month-", "year-"]
        .iter()
        .any(|p| v.strip_prefix(p).is_some_and(|n| n.parse::<u32>().is_ok()))
}

fn joinable(t: &Term) -> bool {
    matches!(t, Term::Word(_) | Term::Phrase(_) | Term::Any(_))
}

/// Split a query into terms, honoring double quotes (also in `prop:k="a b"`), `(groups)`,
/// `[prop:value]`, `/regex/` and `OR` between words.
pub fn parse_query(q: &str) -> Vec<Term> {
    let toks: Vec<Tok> = tokenize(q)
        .into_iter()
        .filter_map(|(t, quoted)| term_of(&t, quoted))
        .collect();
    let mut out: Vec<Term> = Vec::new();
    let mut pending_or = false;
    for tok in toks {
        match tok {
            Tok::Or => pending_or = !out.is_empty(),
            Tok::T(t) => {
                if pending_or && joinable(&t) && out.last().is_some_and(joinable) {
                    let prev = out.pop().unwrap();
                    let mut any = match prev {
                        Term::Any(v) => v,
                        p => vec![p],
                    };
                    match t {
                        Term::Any(v) => any.extend(v),
                        t => any.push(t),
                    }
                    out.push(Term::Any(any));
                } else {
                    out.push(t);
                }
                pending_or = false;
            }
        }
    }
    out
}

/// The `[from, to)` milliseconds a `modified:` value covers, given today's date and how to
/// turn a day's local midnight into milliseconds. `value` may end in `+1` (the next day).
pub fn date_bounds(
    cmp: &DateCmp,
    value: &str,
    today: chrono::NaiveDate,
    midnight_ms: &dyn Fn(chrono::NaiveDate) -> i64,
) -> Result<(Option<i64>, Option<i64>), String> {
    use chrono::{Days, Months, NaiveDate};
    let (raw, next) = match value.strip_suffix("+1") {
        Some(v) => (v, true),
        None => (value, false),
    };
    let bad = || format!("couldn't read the date \"{raw}\" (use 2026-12-08 or day-7)");
    let rel = |prefix: &str| raw.strip_prefix(prefix).and_then(|n| n.parse::<u32>().ok());
    let day: NaiveDate = if let Some(n) = rel("day-") {
        today
            .checked_sub_days(Days::new(n.into()))
            .ok_or_else(bad)?
    } else if let Some(n) = rel("week-") {
        today
            .checked_sub_days(Days::new(7 * u64::from(n)))
            .ok_or_else(bad)?
    } else if let Some(n) = rel("month-") {
        today.checked_sub_months(Months::new(n)).ok_or_else(bad)?
    } else if let Some(n) = rel("year-") {
        today
            .checked_sub_months(Months::new(12 * n))
            .ok_or_else(bad)?
    } else {
        NaiveDate::parse_from_str(raw, "%Y-%m-%d")
            .or_else(|_| NaiveDate::parse_from_str(raw, "%Y%m%d"))
            .map_err(|_| bad())?
    };
    let day = if next {
        day.checked_add_days(Days::new(1)).ok_or_else(bad)?
    } else {
        day
    };
    let start = midnight_ms(day);
    Ok(match cmp {
        DateCmp::Since => (Some(start), None),
        DateCmp::Before => (None, Some(start)),
        DateCmp::On => (
            Some(start),
            Some(midnight_ms(
                day.checked_add_days(Days::new(1)).ok_or_else(bad)?,
            )),
        ),
    })
}

/// A day's local midnight in milliseconds since the epoch.
fn local_midnight_ms(day: chrono::NaiveDate) -> i64 {
    use chrono::TimeZone;
    let naive = day.and_hms_opt(0, 0, 0).expect("midnight exists");
    chrono::Local
        .from_local_datetime(&naive)
        .earliest()
        .map(|d| d.timestamp_millis())
        // A day that starts in a daylight-saving gap: its UTC midnight is close enough.
        .unwrap_or_else(|| naive.and_utc().timestamp_millis())
}

/// Whether one line of `body` holds every word (lowercased).
fn on_one_line(body: &str, words: &[String]) -> bool {
    body.lines().any(|l| {
        let l = l.to_lowercase();
        words.iter().all(|w| l.contains(w.as_str()))
    })
}

/// Whether one heading section of `body` holds every word (lowercased).
fn in_one_section(body: &str, words: &[String]) -> bool {
    let mut sections: Vec<String> = vec![String::new()];
    let mut fence = false;
    for line in body.lines() {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = !fence;
        }
        let hashes = line.chars().take_while(|&c| c == '#').count();
        if !fence && (1..=6).contains(&hashes) && line[hashes..].starts_with([' ', '\t']) {
            sections.push(String::new());
        }
        let s = sections.last_mut().unwrap();
        s.push_str(&line.to_lowercase());
        s.push('\n');
    }
    sections
        .iter()
        .any(|s| words.iter().all(|w| s.contains(w.as_str())))
}

/// A snippet around `body[start..end]` with the match highlighted.
fn snippet_around(body: &str, start: usize, end: usize) -> String {
    let mut from = start.saturating_sub(60);
    while !body.is_char_boundary(from) {
        from -= 1;
    }
    let mut to = (end + 80).min(body.len());
    while !body.is_char_boundary(to) {
        to += 1;
    }
    let clean = |s: &str| s.replace(['\n', '\r'], " ");
    format!(
        "{}{}{HL_START}{}{HL_END}{}{}",
        if from > 0 { "…" } else { "" },
        clean(&body[from..start]),
        clean(&body[start..end]),
        clean(&body[end..to]),
        if to < body.len() { "…" } else { "" }
    )
}

/// The words a `line:`/`section:` term narrows the text search with.
fn narrowing(words: &[String]) -> impl Iterator<Item = String> + '_ {
    words.iter().map(|w| format!("{}*", fts_quote(w)))
}

fn fts_expr(t: &Term) -> String {
    match t {
        Term::Word(w) => format!("{}*", fts_quote(w)),
        Term::Phrase(p) => fts_quote(p),
        Term::Any(v) => format!(
            "({})",
            v.iter().map(fts_expr).collect::<Vec<_>>().join(" OR ")
        ),
        _ => String::new(),
    }
}

pub(super) fn fts_quote(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\"\""))
}

fn json_key_path(key: &str) -> String {
    format!("$.\"{}\"", key.replace('"', "\\\""))
}

impl Index {
    pub fn search(&self, query: &str, limit: usize) -> AppResult<Vec<SearchHit>> {
        self.search_up_to(query, limit.clamp(1, 500))
    }

    /// `search` without its 500-hit cap, for callers that filter the hits afterwards
    /// (Claude's search drops notes kept from cloud AI) and so may need more.
    pub fn search_up_to(&self, query: &str, limit: usize) -> AppResult<Vec<SearchHit>> {
        let terms = parse_query(query);
        let mut positive: Vec<String> = Vec::new();
        let mut negative: Vec<String> = Vec::new();
        let mut filters: Vec<String> = Vec::new();
        let mut args: Vec<SqlValue> = Vec::new();
        // Checks made on each note's text after the SQL query.
        let mut lines: Vec<&Vec<String>> = Vec::new();
        let mut sections: Vec<&Vec<String>> = Vec::new();
        let mut regexes: Vec<regex::Regex> = Vec::new();
        let today = chrono::Local::now().date_naive();

        for term in &terms {
            match term {
                Term::Word(_) | Term::Phrase(_) | Term::Any(_) => positive.push(fts_expr(term)),
                Term::Not(w) => negative.push(fts_quote(w)),
                Term::Content(w) => positive.push(format!("body : {}*", fts_quote(w))),
                Term::Tag(t) => {
                    filters.push(
                        "EXISTS (SELECT 1 FROM tags t WHERE t.note_id = n.id AND (t.tag = ? OR t.tag LIKE ? ESCAPE '\\'))"
                            .into(),
                    );
                    args.push(SqlValue::Text(t.clone()));
                    args.push(SqlValue::Text(format!("{}/%", like_escape(t))));
                }
                Term::Path(p) => {
                    filters.push("n.path LIKE ? ESCAPE '\\'".into());
                    args.push(SqlValue::Text(format!("%{}%", like_escape(p))));
                }
                Term::File(f) => {
                    filters.push("n.name LIKE ? ESCAPE '\\'".into());
                    args.push(SqlValue::Text(format!(
                        "%{}%",
                        like_escape(&f.to_lowercase())
                    )));
                }
                Term::Prop(k, None) => {
                    filters.push("json_type(n.props, ?) IS NOT NULL".into());
                    args.push(SqlValue::Text(json_key_path(k)));
                }
                Term::Prop(k, Some(v)) => {
                    // json_each works for scalars and lists alike.
                    filters.push(
                        "EXISTS (SELECT 1 FROM json_each(n.props, ?) j WHERE lower(CAST(j.value AS TEXT)) = lower(?))"
                            .into(),
                    );
                    args.push(SqlValue::Text(json_key_path(k)));
                    args.push(SqlValue::Text(v.clone()));
                }
                Term::Task(text, state) => {
                    let mut f =
                        String::from("EXISTS (SELECT 1 FROM tasks k WHERE k.note_id = n.id");
                    if !text.is_empty() && text != "*" {
                        f.push_str(" AND lower(k.text) LIKE ? ESCAPE '\\'");
                        args.push(SqlValue::Text(format!(
                            "%{}%",
                            like_escape(&text.to_lowercase())
                        )));
                    }
                    if let Some(done) = state {
                        f.push_str(if *done {
                            " AND k.done = 1"
                        } else {
                            " AND k.done = 0"
                        });
                    }
                    f.push(')');
                    filters.push(f);
                }
                Term::Line(words) => {
                    positive.extend(narrowing(words));
                    lines.push(words);
                }
                Term::Section(words) => {
                    positive.extend(narrowing(words));
                    sections.push(words);
                }
                Term::Regex(r) => regexes.push(
                    regex::RegexBuilder::new(r)
                        .size_limit(1 << 20)
                        .build()
                        .map_err(|e| AppError::Io(format!("invalid regular expression: {e}")))?,
                ),
                Term::Modified(cmp, v) => {
                    let (from, to) =
                        date_bounds(cmp, v, today, &local_midnight_ms).map_err(AppError::Io)?;
                    if let Some(from) = from {
                        filters.push("n.mtime >= ?".into());
                        args.push(SqlValue::Integer(from));
                    }
                    if let Some(to) = to {
                        filters.push("n.mtime < ?".into());
                        args.push(SqlValue::Integer(to));
                    }
                }
            }
        }
        let post = !lines.is_empty() || !sections.is_empty() || !regexes.is_empty();

        let use_fts = !positive.is_empty();
        let mut sql = String::from("SELECT n.path, coalesce(n.title, ''), ");
        if use_fts {
            sql.push_str(&format!(
                "snippet(fts, 1, char({}), char({}), '…', 14), fts.body FROM notes n JOIN fts ON fts.rowid = n.id WHERE fts MATCH ?",
                HL_START as u32, HL_END as u32
            ));
            let mut expr = positive.join(" AND ");
            for n in &negative {
                expr = format!("({expr}) NOT {n}");
            }
            args.insert(0, SqlValue::Text(expr));
        } else {
            sql.push_str(if post {
                "'', coalesce((SELECT body FROM fts WHERE fts.rowid = n.id), '') FROM notes n WHERE 1"
            } else {
                "'', '' FROM notes n WHERE 1"
            });
            for n in &negative {
                // No positive words: exclude notes whose text contains the word.
                filters.push("n.id NOT IN (SELECT rowid FROM fts WHERE fts MATCH ?)".into());
                args.push(SqlValue::Text(n.clone()));
            }
        }
        for f in &filters {
            sql.push_str(" AND ");
            sql.push_str(f);
        }
        if use_fts {
            sql.push_str(" ORDER BY bm25(fts, 8.0, 1.0)");
        } else if terms.is_empty() {
            return Ok(Vec::new());
        } else {
            sql.push_str(" ORDER BY n.mtime DESC");
        }
        // Checks on the text come after the query, so it can't stop at `limit`.
        if !post {
            sql.push_str(&format!(" LIMIT {}", limit.max(1)));
        }

        let mut stmt = self.conn().prepare(&sql).map_err(db_err)?;
        let rows = stmt
            .query_map(rusqlite::params_from_iter(args), |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            })
            .map_err(db_err)?;
        let mut hits = Vec::new();
        for row in rows {
            let (path, title, mut snippet, body) = row.map_err(db_err)?;
            if !lines.iter().all(|w| on_one_line(&body, w))
                || !sections.iter().all(|w| in_one_section(&body, w))
            {
                continue;
            }
            let mut found = None;
            if !regexes.is_empty() {
                let mut all = true;
                for re in &regexes {
                    match re.find(&body) {
                        Some(m) => {
                            found.get_or_insert((m.start(), m.end()));
                        }
                        None => all = false,
                    }
                }
                if !all {
                    continue;
                }
            }
            if snippet.is_empty() {
                if let Some((s, e)) = found {
                    snippet = snippet_around(&body, s, e);
                }
            }
            let heading = match found {
                Some((s, _)) if !use_fts => heading_at(&body, s),
                _ => first_match_offset(&body, &snippet).and_then(|o| heading_at(&body, o)),
            };
            hits.push(SearchHit {
                title: if title.is_empty() {
                    path.rsplit('/')
                        .next()
                        .unwrap_or("")
                        .trim_end_matches(".md")
                        .to_string()
                } else {
                    title
                },
                path,
                snippet,
                heading,
            });
            if hits.len() >= limit.max(1) {
                break;
            }
        }
        Ok(hits)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_heading_above_a_match() {
        let body = "# Biology\n\nIntro\n\n## Cells\n\n```\n# not a heading\n```\nThe cell wall.\n";
        let at = body.find("cell wall").unwrap();
        assert_eq!(heading_at(body, at).as_deref(), Some("Cells"));
        assert_eq!(
            heading_at(body, body.find("Intro").unwrap()).as_deref(),
            Some("Biology")
        );
        assert_eq!(heading_at("No headings here", 3), None);
        assert_eq!(heading_at("##NoSpace\ntext", 12), None);
        let snippet = format!("The {HL_START}cell{HL_END} wall");
        assert_eq!(
            first_match_offset("Intro. The Cell wall", &snippet),
            Some(11)
        );
    }

    #[test]
    fn parses_operators_and_quotes() {
        let t = parse_query(
            r#"cell "powerhouse of" -plant tag:#Bio/Cells path:School prop:status=done prop:due file:calc #urgent"#,
        );
        assert_eq!(
            t,
            vec![
                Term::Word("cell".into()),
                Term::Phrase("powerhouse of".into()),
                Term::Not("plant".into()),
                Term::Tag("bio/cells".into()),
                Term::Path("School".into()),
                Term::Prop("status".into(), Some("done".into())),
                Term::Prop("due".into(), None),
                Term::File("calc".into()),
                Term::Tag("urgent".into()),
            ]
        );
        assert_eq!(
            parse_query(r#"prop:owner="Ada L""#),
            vec![Term::Prop("owner".into(), Some("Ada L".into()))]
        );
        assert!(parse_query("   ").is_empty());
    }

    #[test]
    fn parses_obsidian_operators() {
        assert_eq!(
            parse_query(r#"[status:"in progress"] [due] content:mitosis"#),
            vec![
                Term::Prop("status".into(), Some("in progress".into())),
                Term::Prop("due".into(), None),
                Term::Content("mitosis".into()),
            ]
        );
        assert_eq!(
            parse_query("task-todo:(buy milk) task-done:call task:*"),
            vec![
                Term::Task("buy milk".into(), Some(false)),
                Term::Task("call".into(), Some(true)),
                Term::Task("*".into(), None),
            ]
        );
        assert_eq!(
            parse_query(r#"line:(mix "flour") section:(cell wall)"#),
            vec![
                Term::Line(vec!["mix".into(), "flour".into()]),
                Term::Section(vec!["cell".into(), "wall".into()]),
            ]
        );
        assert_eq!(
            parse_query(r"/\d{4} km/ cat OR dog OR bird"),
            vec![
                Term::Regex(r"\d{4} km".into()),
                Term::Any(vec![
                    Term::Word("cat".into()),
                    Term::Word("dog".into()),
                    Term::Word("bird".into()),
                ]),
            ]
        );
        // A lone OR, or OR next to a filter, is just ignored.
        assert_eq!(
            parse_query("OR cat OR tag:x"),
            vec![Term::Word("cat".into()), Term::Tag("x".into())]
        );
        assert_eq!(
            parse_query(
                "modified:2026-12-08 updated:>2026-12-01 modified:<=20261130 modified:day-7"
            ),
            vec![
                Term::Modified(DateCmp::On, "2026-12-08".into()),
                Term::Modified(DateCmp::Since, "2026-12-01+1".into()),
                Term::Modified(DateCmp::Before, "20261130+1".into()),
                Term::Modified(DateCmp::Since, "day-7".into()),
            ]
        );
    }

    #[test]
    fn date_bounds_in_days() {
        let today = chrono::NaiveDate::from_ymd_opt(2026, 12, 8).unwrap();
        // Days since 2026-01-01 stand in for milliseconds, so the numbers are easy to read.
        let base = chrono::NaiveDate::from_ymd_opt(2026, 1, 1).unwrap();
        let ms = |d: chrono::NaiveDate| (d - base).num_days();
        let b = |cmp: DateCmp, v: &str| date_bounds(&cmp, v, today, &ms);
        assert_eq!(b(DateCmp::On, "2026-12-08"), Ok((Some(341), Some(342))));
        assert_eq!(b(DateCmp::Since, "2026-12-01+1"), Ok((Some(335), None)));
        assert_eq!(b(DateCmp::Before, "20261130+1"), Ok((None, Some(334))));
        assert_eq!(b(DateCmp::Since, "day-7"), Ok((Some(334), None)));
        assert_eq!(b(DateCmp::Since, "week-1"), Ok((Some(334), None)));
        assert_eq!(b(DateCmp::Since, "month-1"), Ok((Some(311), None)));
        assert!(b(DateCmp::On, "yesterday").is_err());
    }

    #[test]
    fn lines_sections_and_snippets() {
        let body = "# Bread\nMix the flour.\nAdd water.\n## Cake\nflour and sugar\n";
        assert!(on_one_line(body, &["mix".into(), "flour".into()]));
        assert!(!on_one_line(body, &["mix".into(), "water".into()]));
        assert!(in_one_section(body, &["mix".into(), "water".into()]));
        assert!(!in_one_section(body, &["water".into(), "sugar".into()]));
        assert_eq!(
            snippet_around("abc 1234 km def", 4, 11),
            format!("abc {HL_START}1234 km{HL_END} def")
        );
    }
}
