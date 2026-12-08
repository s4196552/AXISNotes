//! Runs AI requests for the app: resolves which provider and model to use (task
//! defaults, then the fallback order), enforces the vault's AI privacy rules and the
//! token cap, streams the answer, and logs metadata.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::{Deserialize, Serialize};

use super::adapter::Adapter;
use super::keys::KeyStore;
use super::log::{self, LogEntry};
use super::privacy::{self, AiRule};
use super::registry::{Registry, Task};
use super::settings::{AiSettings, ProviderConfig};
use super::transport::Transport;
use super::{
    estimate_tokens, is_local_url, AiError, AiProvider, Effort, Message, ModelInfo, Part, Request,
    Role, Usage,
};
use crate::error::{AppError, AppResult};
use crate::index::passages;
use crate::vault::Vault;

/// A request from the UI.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RunRequest {
    pub task: Option<Task>,
    pub messages: Vec<Message>,
    /// Notes whose text the UI put into `messages` (for privacy rules).
    pub sources: Vec<String>,
    /// Notes Rust reads and attaches itself (always covered by privacy rules).
    pub attach: Vec<String>,
    /// Override the task's provider/model.
    pub provider: Option<String>,
    pub model: Option<String>,
    pub max_output_tokens: Option<u32>,
    pub temperature: Option<f32>,
    pub effort: Option<Effort>,
    pub json: bool,
    /// Parts of notes ("Ask your vault"): Rust reads each section itself and holds the
    /// request to its note's rule, like `attach`.
    pub passages: Vec<PassageRef>,
    /// A floor for the request's rule: a conversation whose earlier answers came from
    /// stricter notes sends their rule here. It can only make a request stricter.
    pub at_least: Option<AiRule>,
}

/// One section of a note: its path and the heading it sits under (`None` = before the
/// first heading).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PassageRef {
    pub path: String,
    pub heading: Option<String>,
}

impl PassageRef {
    /// How the model should cite it, as a wikilink: `[[School/Bio#Energy]]`.
    pub fn cite(&self) -> String {
        let note = self.path.strip_suffix(".md").unwrap_or(&self.path);
        match &self.heading {
            Some(h) => format!("[[{note}#{h}]]"),
            None => format!("[[{note}]]"),
        }
    }
}

impl RunRequest {
    /// Every note the request reads, for the rules.
    fn read_paths(&self) -> impl Iterator<Item = &String> {
        self.sources
            .iter()
            .chain(&self.attach)
            .chain(self.passages.iter().map(|p| &p.path))
    }

    fn task(&self) -> Task {
        self.task.unwrap_or(Task::Chat)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderStatus {
    #[serde(flatten)]
    pub config: ProviderConfig,
    pub has_key: bool,
    pub account: Option<String>,
    pub requires_key: bool,
    pub local: bool,
    pub default_base_url: &'static str,
}

/// Where a request would go, shown before sending.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub provider_id: String,
    pub provider_name: String,
    pub model: String,
    pub local: bool,
    pub estimated_input_tokens: u32,
    /// Above the "confirm" threshold: the UI should ask before sending.
    pub needs_confirm: bool,
    /// Estimated input cost in USD, when the model's price is known.
    pub estimated_cost: Option<f64>,
    pub rule: AiRule,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    pub text: String,
    pub provider_id: String,
    pub provider_name: String,
    pub model: String,
    pub local: bool,
    pub usage: Option<Usage>,
    /// Set when the answer came from a fallback provider.
    pub fallback_from: Option<String>,
    /// The strictest AI rule of what the request read: output saved from this answer
    /// carries it (`ai-access`), so it keeps its sources' privacy.
    pub rule: AiRule,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelList {
    pub models: Vec<ModelInfo>,
    /// Why the live list couldn't be fetched (the registry's list is returned instead).
    pub error: Option<String>,
}

#[derive(Clone)]
struct Candidate {
    cfg: ProviderConfig,
    model: String,
}

pub struct AiService {
    settings_path: PathBuf,
    log_path: PathBuf,
    registry: Arc<Registry>,
    keys: Arc<dyn KeyStore>,
    transport: Arc<dyn Transport>,
    settings: Mutex<AiSettings>,
    sessions: super::subscription::Sessions,
}

/// The model allowlists a request is held to: where each is set, and the models it allows.
type Allowlists = Vec<(String, Vec<String>)>;

fn is_local(cfg: &ProviderConfig) -> bool {
    if cfg.kind == super::ProviderKind::ChatGpt {
        return false;
    }
    let url = if cfg.base_url.trim().is_empty() {
        cfg.kind.default_base_url()
    } else {
        cfg.base_url.as_str()
    };
    !url.is_empty() && is_local_url(url)
}

/// The vectors of an OpenAI-style `/embeddings` response, in input order.
fn parse_embeddings(body: &[u8], count: usize) -> Result<Vec<Vec<f32>>, String> {
    let v: serde_json::Value =
        serde_json::from_slice(body).map_err(|e| format!("response is not JSON: {e}"))?;
    let data = v["data"]
        .as_array()
        .ok_or("the response has no embeddings (is this an embedding model?)")?;
    let mut out: Vec<(usize, Vec<f32>)> = Vec::new();
    for (i, item) in data.iter().enumerate() {
        let index = item["index"].as_u64().map_or(i, |n| n as usize);
        let vector = item["embedding"]
            .as_array()
            .ok_or("an embedding is not a list of numbers")?
            .iter()
            .map(|x| x.as_f64().map(|f| f as f32))
            .collect::<Option<Vec<f32>>>()
            .ok_or("an embedding is not a list of numbers")?;
        out.push((index, vector));
    }
    if out.len() != count {
        return Err(format!(
            "{} embeddings came back for {count} texts",
            out.len()
        ));
    }
    out.sort_by_key(|(i, _)| *i);
    Ok(out.into_iter().map(|(_, v)| v).collect())
}

fn has_images(messages: &[Message]) -> bool {
    messages
        .iter()
        .flat_map(|m| &m.content)
        .any(|p| matches!(p, Part::Image { .. }))
}

impl AiService {
    pub fn new(
        settings_path: PathBuf,
        log_path: PathBuf,
        registry: Arc<Registry>,
        keys: Arc<dyn KeyStore>,
        transport: Arc<dyn Transport>,
    ) -> Self {
        let mut settings = AiSettings::load(&settings_path);
        if settings.clear_bad_endpoints() {
            // Rewrite now so a secret pasted as an endpoint doesn't stay on disk.
            let _ = settings.save(&settings_path);
        }
        AiService {
            sessions: super::subscription::Sessions::new(
                keys.clone(),
                settings_path.with_file_name("chatgpt-session.lock"),
            ),
            settings_path,
            log_path,
            registry,
            keys,
            transport,
            settings: Mutex::new(settings),
        }
    }

    pub fn settings(&self) -> AiSettings {
        self.settings.lock().unwrap().clone()
    }

    pub fn providers(&self) -> Vec<ProviderStatus> {
        self.settings()
            .providers
            .into_iter()
            .map(|cfg| ProviderStatus {
                has_key: if cfg.kind == super::ProviderKind::ChatGpt {
                    self.sessions.status(&cfg.id).0
                } else {
                    self.keys.get(&cfg.id).ok().flatten().is_some()
                },
                account: if cfg.kind == super::ProviderKind::ChatGpt {
                    self.sessions.status(&cfg.id).1
                } else {
                    None
                },
                requires_key: cfg.kind.requires_key(),
                local: is_local(&cfg),
                default_base_url: cfg.kind.default_base_url(),
                config: cfg,
            })
            .collect()
    }

    /// Replace the settings. Keys of providers that were removed are deleted too.
    pub fn save_settings(&self, mut next: AiSettings) -> AppResult<()> {
        let mut seen = std::collections::HashSet::new();
        for p in &next.providers {
            if p.id.trim().is_empty()
                || p.id.to_ascii_lowercase().starts_with("chatgpt-session:")
                || !seen.insert(p.id.clone())
            {
                return Err(AppError::InvalidName(format!("provider id {:?}", p.id)));
            }
        }
        for cfg in &mut next.providers {
            cfg.base_url = cfg.base_url.trim().to_string();
            if let Some(problem) = super::settings::endpoint_problem(&cfg.base_url) {
                return Err(AppError::Blocked(format!("{}: {problem}", cfg.name)));
            }
        }
        for cfg in &next.providers {
            if cfg.kind == super::ProviderKind::ChatGpt && !cfg.base_url.trim().is_empty() {
                return Err(AppError::Blocked(
                    "ChatGPT plan connections use only the official OpenAI endpoint".into(),
                ));
            }
            if self
                .settings()
                .provider(&cfg.id)
                .is_some_and(|old| old.kind != cfg.kind)
            {
                return Err(AppError::Blocked(
                    "Remove the old provider before changing its type".into(),
                ));
            }
        }
        next.fallback.retain(|id| seen.contains(id));
        next.tasks.retain(|_, c| seen.contains(&c.provider));
        let removed: Vec<String> = self
            .settings()
            .providers
            .iter()
            .filter(|p| !seen.contains(&p.id))
            .map(|p| p.id.clone())
            .collect();
        next.save(&self.settings_path)?;
        for old in &self.settings().providers {
            if !next.provider(&old.id).is_some_and(|p| p.enabled) {
                self.sessions.cancel(&old.id);
            }
        }
        *self.settings.lock().unwrap() = next;
        for id in removed {
            self.sessions.forget(&id)?;
            self.keys.delete(&id)?;
        }
        Ok(())
    }

    pub fn set_key(&self, provider_id: &str, key: &str) -> AppResult<()> {
        if self.settings().provider(provider_id).is_none() {
            return Err(AppError::NotFound(format!("provider {provider_id}")));
        }
        if self.provider_cfg(provider_id)?.kind == super::ProviderKind::ChatGpt {
            return Err(AppError::Blocked(
                "Use Continue with ChatGPT instead of an API key".into(),
            ));
        }
        if key.trim().is_empty() {
            return self.keys.delete(provider_id);
        }
        if !key.trim().chars().all(|c| c.is_ascii_graphic()) {
            return Err(AppError::Blocked(
                "That key has spaces, line breaks or special characters in it. Copy the key again from the provider's site and paste only the key.".into(),
            ));
        }
        self.keys.set(provider_id, key)
    }

    pub fn delete_key(&self, provider_id: &str) -> AppResult<()> {
        if self.provider_cfg(provider_id)?.kind == super::ProviderKind::ChatGpt {
            return Err(AppError::Blocked(
                "Use Disconnect to sign out of ChatGPT".into(),
            ));
        }
        self.keys.delete(provider_id)
    }
    pub async fn subscription_sign_in(&self, id: &str) -> AppResult<()> {
        self.subscription_config(id)?;
        self.sessions.sign_in(id).await
    }
    fn subscription_config(&self, id: &str) -> AppResult<()> {
        if self.provider_cfg(id)?.kind != super::ProviderKind::ChatGpt {
            return Err(AppError::Blocked(
                "This provider does not support ChatGPT plan sign-in".into(),
            ));
        }
        Ok(())
    }
    pub fn subscription_cancel(&self, id: &str) {
        self.sessions.cancel(id);
    }
    /// The sign-in link while a ChatGPT sign-in waits for the browser.
    pub fn subscription_sign_in_link(&self, id: &str) -> Option<String> {
        self.sessions.pending_link(id)
    }
    pub async fn subscription_disconnect(&self, id: &str) -> AppResult<()> {
        self.subscription_config(id)?;
        self.sessions.disconnect(id).await
    }

    async fn adapter(&self, cfg: &ProviderConfig) -> AppResult<Adapter> {
        let key = if cfg.kind == super::ProviderKind::ChatGpt {
            Some(self.sessions.access_token(&cfg.id).await?)
        } else {
            self.keys.get(&cfg.id)?
        };
        if cfg.kind.requires_key() && key.is_none() {
            return Err(AppError::Ai(format!("{} has no API key", cfg.name)));
        }
        if cfg.kind == super::ProviderKind::Custom && cfg.base_url.trim().is_empty() {
            return Err(AppError::Ai(format!("{} has no endpoint URL", cfg.name)));
        }
        Ok(Adapter::new(
            cfg.kind,
            Some(&cfg.base_url),
            key,
            self.transport.clone(),
            self.registry.clone(),
        ))
    }

    fn provider_cfg(&self, id: &str) -> AppResult<ProviderConfig> {
        self.settings()
            .provider(id)
            .cloned()
            .ok_or_else(|| AppError::NotFound(format!("provider {id}")))
    }

    /// Live model list (enriched with capabilities); the registry's list if it fails.
    pub async fn list_models(&self, provider_id: &str) -> AppResult<ModelList> {
        let cfg = self.provider_cfg(provider_id)?;
        let fallback = |e: String| ModelList {
            models: if cfg.kind == super::ProviderKind::ChatGpt {
                Vec::new()
            } else {
                self.registry.listed(cfg.kind)
            },
            error: Some(e),
        };
        let adapter = match self.adapter(&cfg).await {
            Ok(a) => a,
            Err(e) => return Ok(fallback(e.to_string())),
        };
        Ok(match adapter.list_models().await {
            Ok(models) => ModelList {
                models,
                error: None,
            },
            Err(e) => fallback(e.to_string()),
        })
    }

    /// Check a provider's endpoint and key by listing its models.
    pub async fn test_provider(&self, provider_id: &str) -> AppResult<usize> {
        let cfg = self.provider_cfg(provider_id)?;
        let adapter = self.adapter(&cfg).await?;
        adapter
            .list_models()
            .await
            .map(|m| m.len())
            .map_err(|e| AppError::Ai(format!("{}: {e}", cfg.name)))
    }

    /// Turn texts into vectors with a provider's embedding model, for search by meaning.
    /// Only a provider on this computer (Ollama, LM Studio or a localhost endpoint) is
    /// used, so note text never leaves the device for this; the caller still leaves out
    /// notes marked "AI: never" and notes whose model allowlist excludes this model.
    pub async fn embed(
        &self,
        provider_id: &str,
        model: &str,
        inputs: Vec<String>,
    ) -> AppResult<Vec<Vec<f32>>> {
        let cfg = self.provider_cfg(provider_id)?;
        if !cfg.enabled {
            return Err(AppError::Ai(format!("{} is turned off.", cfg.name)));
        }
        if !is_local(&cfg) {
            return Err(AppError::Blocked(format!(
                "Search by meaning only uses a model on this computer (Ollama, LM Studio or a \
                 localhost endpoint); {} is not one.",
                cfg.name
            )));
        }
        if cfg.kind.format() != super::ApiFormat::OpenAiChat {
            return Err(AppError::Ai(format!(
                "{} has no OpenAI-compatible embeddings endpoint.",
                cfg.name
            )));
        }
        let base = if cfg.base_url.trim().is_empty() {
            cfg.kind.default_base_url()
        } else {
            cfg.base_url.trim()
        };
        let url = format!("{}/embeddings", base.trim_end_matches('/'));
        let count = inputs.len();
        let mut http = super::transport::HttpRequest::post(
            url,
            serde_json::json!({ "model": model, "input": inputs }),
        );
        if let Some(key) = self.keys.get(&cfg.id)?.filter(|k| !k.is_empty()) {
            http = http.header("Authorization", format!("Bearer {key}"));
        }
        let res = self
            .transport
            .send(http)
            .await
            .map_err(|e| AppError::Ai(format!("{}: {e}", cfg.name)))?;
        if !(200..300).contains(&res.status) {
            let e = super::codec::error_from(res.status, &res.body);
            return Err(AppError::Ai(format!("{}: {e}", cfg.name)));
        }
        parse_embeddings(&res.body, count).map_err(|e| AppError::Ai(format!("{}: {e}", cfg.name)))
    }

    async fn default_model(&self, cfg: &ProviderConfig, task: Task) -> Option<String> {
        if let Some(m) = self.registry.default_model(cfg.kind, task, &[]) {
            return Some(m);
        }
        let models = self.adapter(cfg).await.ok()?.list_models().await.ok()?;
        self.registry.default_model(cfg.kind, task, &models)
    }

    /// Providers/models to try in order, after privacy and capability filtering.
    async fn candidates(
        &self,
        req: &RunRequest,
        rule: AiRule,
        allowed: &[(String, Vec<String>)],
    ) -> AppResult<Vec<Candidate>> {
        if rule == AiRule::Never {
            return Err(AppError::Blocked(
                "This request includes notes from a folder marked \"AI: never\"; it was not sent."
                    .into(),
            ));
        }
        let settings = self.settings();
        let task = req.task();
        let mut chain: Vec<(ProviderConfig, Option<String>)> = Vec::new();
        let push = |chain: &mut Vec<(ProviderConfig, Option<String>)>, cfg: ProviderConfig, m| {
            if cfg.enabled && !chain.iter().any(|(c, _)| c.id == cfg.id) {
                chain.push((cfg, m));
            }
        };
        if let Some(id) = &req.provider {
            push(&mut chain, self.provider_cfg(id)?, req.model.clone());
        } else if let Some(choice) = settings.task(task) {
            if let Some(cfg) = settings.provider(&choice.provider) {
                push(&mut chain, cfg.clone(), Some(choice.model.clone()));
            }
        }
        for id in &settings.fallback {
            if let Some(cfg) = settings.provider(id) {
                push(&mut chain, cfg.clone(), None);
            }
        }
        if chain.is_empty() {
            // Nothing configured for this task: any enabled provider, in list order.
            for cfg in &settings.providers {
                push(&mut chain, cfg.clone(), None);
            }
        }
        if chain.is_empty() {
            return Err(AppError::Ai(
                "No AI provider is set up. Add one in Settings → AI.".into(),
            ));
        }

        // A plan-selected request must never incur a paid API-key fallback, including
        // when disconnected, over quota or unavailable during model discovery.
        let plan_selected = req
            .provider
            .as_deref()
            .or_else(|| settings.task(task).map(|c| c.provider.as_str()))
            .and_then(|id| settings.provider(id))
            .is_some_and(|p| p.kind == super::ProviderKind::ChatGpt);
        if plan_selected
            || chain
                .first()
                .is_some_and(|(p, _)| p.kind == super::ProviderKind::ChatGpt)
        {
            chain.retain(|(p, _)| p.kind == super::ProviderKind::ChatGpt);
        }
        let needs_vision = has_images(&req.messages);
        let mut out = Vec::new();
        let mut skipped: Vec<String> = Vec::new();
        for (cfg, model) in chain {
            if rule == AiRule::Local && !is_local(&cfg) {
                skipped.push(format!("{} is not a local provider", cfg.name));
                continue;
            }
            if cfg.kind.requires_key() && self.keys.get(&cfg.id).ok().flatten().is_none() {
                skipped.push(format!("{} has no API key", cfg.name));
                continue;
            }
            let model = match model {
                Some(m) if !m.is_empty() => m,
                _ => match self.default_model(&cfg, task).await {
                    Some(m) => m,
                    None => {
                        skipped.push(format!("{} has no model for this task", cfg.name));
                        continue;
                    }
                },
            };
            if let Some((folder, _)) = allowed
                .iter()
                .find(|(_, list)| !privacy::allows(list, &cfg.id, &model))
            {
                skipped.push(format!(
                    "{model} ({}) isn't allowed for notes in \"{folder}\"",
                    cfg.name
                ));
                continue;
            }
            if needs_vision {
                let info = self.registry.enrich(
                    cfg.kind,
                    ModelInfo {
                        id: model.clone(),
                        name: model.clone(),
                        vision: false,
                        json: false,
                        context: None,
                    },
                );
                if !info.vision {
                    skipped.push(format!("{model} ({}) can't read images", cfg.name));
                    continue;
                }
            }
            out.push(Candidate { cfg, model });
        }
        if out.is_empty() {
            let why = skipped.join("; ");
            if !allowed.is_empty() {
                let lists: Vec<String> = allowed
                    .iter()
                    .map(|(folder, list)| {
                        let models = if list.is_empty() {
                            "no models".to_string()
                        } else {
                            list.join(", ")
                        };
                        format!("\"{folder}\" allows {models}")
                    })
                    .collect();
                return Err(AppError::Blocked(format!(
                    "Not sent: {}, and none of those can take this request ({why}).",
                    lists.join("; ")
                )));
            }
            return Err(if rule == AiRule::Local {
                AppError::Blocked(format!(
                    "These notes are marked \"AI: local models only\", and no local provider \
                     (Ollama, LM Studio or a localhost endpoint) is available: {why}."
                ))
            } else {
                AppError::Ai(format!("No provider can take this request: {why}."))
            });
        }
        Ok(out)
    }

    /// Read attached notes (Rust-side, so they are always subject to the rules).
    fn expand(&self, vault: Option<&Vault>, req: &RunRequest) -> AppResult<Vec<Message>> {
        let mut messages = req.messages.clone();
        if req.attach.is_empty() && req.passages.is_empty() {
            return Ok(messages);
        }
        let vault = vault.ok_or(AppError::NoVault)?;
        let mut parts = Vec::new();
        for path in &req.attach {
            let file = vault.read_file(path)?;
            parts.push(Part::Text {
                text: format!("<note path=\"{path}\">\n{}\n</note>", file.content),
            });
        }
        for p in &req.passages {
            // Read now from the file: a section that's gone since it was found is left out.
            let file = vault.read_file(&p.path)?;
            let (_, fm_len) = crate::index::parse::frontmatter(&file.content);
            let body = &file.content[fm_len..];
            let Some(text) = passages::section_text(body, p.heading.as_deref()) else {
                continue;
            };
            let attr = |s: &str| s.replace('"', "&quot;");
            parts.push(Part::Text {
                text: format!(
                    "<passage path=\"{}\" heading=\"{}\" cite=\"{}\">\n{text}\n</passage>",
                    attr(&p.path),
                    attr(p.heading.as_deref().unwrap_or("")),
                    attr(&p.cite())
                ),
            });
        }
        if parts.is_empty() {
            return Ok(messages);
        }
        // Context goes first, right after the system prompt: a conversation's later turns
        // then share the same opening, so providers can reuse their prompt cache.
        let at = messages
            .iter()
            .position(|m| m.role != Role::System)
            .unwrap_or(messages.len());
        messages.insert(
            at,
            Message {
                role: Role::User,
                content: parts,
            },
        );
        Ok(messages)
    }

    /// What may take this request, over every note it reads:
    /// - the strictest rule: each note's folder/file rule (matched as written and ignoring
    ///   case), raised by its own `ai-access` mark (AI output keeps its sources' rule);
    /// - the model allowlists that apply: one per distinct folder that sets one. A model
    ///   must be on all of them.
    ///
    /// Everything fails closed: a vault config that can't be read or parsed, or a note
    /// that exists but can't be read to check its mark, blocks the request.
    fn policy(&self, vault: Option<&Vault>, req: &RunRequest) -> AppResult<(AiRule, Allowlists)> {
        let floor = req.at_least.unwrap_or(AiRule::Any);
        let Some(vault) = vault else {
            return Ok((floor, Vec::new()));
        };
        let config = privacy::read_config(vault).map_err(AppError::Blocked)?;
        let rules = privacy::FolderRules::new(
            privacy::rules_from(config.as_ref()).map_err(AppError::Blocked)?,
        );
        let lists = privacy::allowlists_from(config.as_ref()).map_err(AppError::Blocked)?;
        let mut rule = floor;
        let mut allowed: Allowlists = Vec::new();
        for p in req.read_paths() {
            let text = match vault.read_file(p) {
                Ok(f) => Some(f.content),
                // Not there (yet): only its folder's rule applies.
                Err(AppError::NotFound(_)) => None,
                Err(e) => {
                    return Err(AppError::Blocked(format!(
                        "AXISNotes couldn't read \"{p}\" to check its AI access ({e}), so nothing was sent."
                    )))
                }
            };
            rule = rule.max(privacy::rule_for_note(&rules, p, text.as_deref()));
            for (at, list) in privacy::allowlists_for(&lists, p) {
                if !allowed.iter().any(|(a, _)| a == at) {
                    allowed.push((at.to_string(), list.to_vec()));
                }
            }
        }
        Ok((rule, allowed))
    }

    pub async fn plan(&self, vault: Option<&Vault>, req: &RunRequest) -> AppResult<Plan> {
        let (rule, allowed) = self.policy(vault, req)?;
        let messages = self.expand(vault, req)?;
        let tokens = estimate_tokens(&messages);
        let first = self.candidates(req, rule, &allowed).await?.remove(0);
        let settings = self.settings();
        Ok(Plan {
            local: is_local(&first.cfg),
            estimated_cost: self.registry.cost(first.cfg.kind, &first.model, tokens, 0),
            provider_id: first.cfg.id,
            provider_name: first.cfg.name,
            model: first.model,
            estimated_input_tokens: tokens,
            needs_confirm: tokens > settings.confirm_above_tokens,
            rule,
        })
    }

    fn log(&self, entry: LogEntry) {
        if self.settings().log_requests {
            log::append(&self.log_path, &entry);
        }
    }

    pub fn read_log(&self, limit: usize) -> Vec<LogEntry> {
        log::read(&self.log_path, limit)
    }

    /// Run a request, streaming text deltas to `on_delta`. `cancel` stops it.
    pub async fn run(
        &self,
        vault: Option<&Vault>,
        req: RunRequest,
        cancel: Arc<AtomicBool>,
        on_delta: &mut (dyn FnMut(&str) + Send),
    ) -> AppResult<RunResult> {
        let task = req.task();
        let policy = self.policy(vault, &req);
        let sources = req.sources.len() + req.attach.len() + req.passages.len();
        let messages = self.expand(vault, &req)?;
        let estimate = estimate_tokens(&messages);
        let blocked = |provider: &str, model: &str, why: &str| LogEntry {
            time: log::now_ms(),
            task,
            provider: provider.into(),
            model: model.into(),
            local: false,
            status: "blocked".into(),
            error: Some(why.chars().take(200).collect()),
            estimated_input_tokens: estimate,
            input_tokens: None,
            output_tokens: None,
            cached_input_tokens: None,
            duration_ms: 0,
            sources,
        };
        let (rule, allowed) = match policy {
            Ok(p) => p,
            Err(e) => {
                self.log(blocked("", "", &e.to_string()));
                return Err(e);
            }
        };
        if let Some(cap) = self.settings().max_input_tokens {
            if estimate > cap {
                let why = format!(
                    "This request is about {estimate} input tokens, over your limit of {cap}."
                );
                self.log(blocked("", "", &why));
                return Err(AppError::Blocked(why));
            }
        }
        let candidates = match self.candidates(&req, rule, &allowed).await {
            Ok(c) => c,
            Err(e) => {
                if matches!(e, AppError::Blocked(_)) {
                    self.log(blocked("", "", &e.to_string()));
                }
                return Err(e);
            }
        };

        let mut last_error: Option<String> = None;
        let mut first_provider: Option<String> = None;
        for cand in candidates {
            if cancel.load(Ordering::Relaxed) {
                return Err(AppError::Cancelled);
            }
            let adapter = self.adapter(&cand.cfg).await?;
            let request = Request {
                model: cand.model.clone(),
                messages: messages.clone(),
                max_output_tokens: req.max_output_tokens,
                temperature: req.temperature,
                effort: req.effort,
                json: req.json,
            };
            let started = Instant::now();
            let mut emitted = false;
            let mut forward = |d: &str| -> bool {
                if cancel.load(Ordering::Relaxed) {
                    return false;
                }
                emitted = true;
                on_delta(d);
                true
            };
            let result = adapter.stream(&request, &mut forward).await;
            let local = is_local(&cand.cfg);
            let mut entry = LogEntry {
                time: log::now_ms(),
                task,
                provider: cand.cfg.id.clone(),
                model: cand.model.clone(),
                local,
                status: "ok".into(),
                error: None,
                estimated_input_tokens: estimate,
                input_tokens: None,
                output_tokens: None,
                cached_input_tokens: None,
                duration_ms: started.elapsed().as_millis() as u64,
                sources,
            };
            match result {
                Ok(c) => {
                    entry.input_tokens = c.usage.as_ref().map(|u| u.input_tokens);
                    entry.output_tokens = c.usage.as_ref().map(|u| u.output_tokens);
                    entry.cached_input_tokens = c
                        .usage
                        .as_ref()
                        .map(|u| u.cached_input_tokens)
                        .filter(|n| *n > 0);
                    self.log(entry);
                    return Ok(RunResult {
                        text: c.text,
                        provider_id: cand.cfg.id,
                        provider_name: cand.cfg.name,
                        model: if c.model.is_empty() {
                            cand.model
                        } else {
                            c.model
                        },
                        local,
                        usage: c.usage,
                        fallback_from: first_provider,
                        rule,
                    });
                }
                Err(AiError::Cancelled) => {
                    entry.status = "cancelled".into();
                    self.log(entry);
                    return Err(AppError::Cancelled);
                }
                Err(e) => {
                    entry.status = "error".into();
                    entry.error = Some(e.to_string().chars().take(200).collect());
                    self.log(entry);
                    let msg = format!("{} ({}): {e}", cand.cfg.name, cand.model);
                    if emitted || !e.retryable_elsewhere() {
                        return Err(AppError::Ai(msg));
                    }
                    first_provider.get_or_insert(cand.cfg.name.clone());
                    last_error = Some(msg);
                }
            }
        }
        Err(AppError::Ai(
            last_error.unwrap_or_else(|| "no provider answered".into()),
        ))
    }
}

/// Cancellation flags for running requests, by run id.
#[derive(Default)]
pub struct Runs(Mutex<HashMap<String, Arc<AtomicBool>>>);

impl Runs {
    pub fn start(&self, id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        self.0.lock().unwrap().insert(id.to_string(), flag.clone());
        flag
    }

    pub fn cancel(&self, id: &str) {
        if let Some(f) = self.0.lock().unwrap().get(id) {
            f.store(true, Ordering::Relaxed);
        }
    }

    pub fn finish(&self, id: &str) {
        self.0.lock().unwrap().remove(id);
    }
}

#[cfg(test)]
mod tests;
