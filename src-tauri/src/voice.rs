//! AXISVoice speech to text (T-312): talk to the Agent.
//!
//! On Windows the speech is recognised on this computer by the Windows (SAPI 5) desktop
//! dictation recognizer: no audio leaves the machine and no AI provider is involved. (The
//! WebView2 page's own `SpeechRecognition` is refused in the app, and Windows' newer
//! `Windows.Media.SpeechRecognition` dictation uses Microsoft's online service.) One
//! listening session runs at a time, on its own thread; what it hears streams to the page
//! over a channel. Only the app's own pages may listen. Elsewhere `voice_support` says
//! it's unavailable and the page falls back to the browser's speech recognition.

// Only Windows listens; what a session sends is the same type everywhere.
#![cfg_attr(not(windows), allow(dead_code))]

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;

use crate::clipboard::app_page;
use crate::error::{AppError, AppResult};

/// What the page hears from a listening session, in order: `started`, any number of
/// `heard`, then `done` or `error` (always last).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum VoiceEvent {
    /// The microphone is open.
    Started,
    /// Everything heard so far. `settled` is false while the recognizer is still guessing
    /// the words being spoken now.
    Heard { text: String, settled: bool },
    /// The session ended; `text` is the whole transcript (may be empty).
    Done { text: String },
    /// The session couldn't start or broke off. `code`: `unavailable` (no recognizer),
    /// `denied` (microphone blocked in Windows' privacy settings), `mic` (no microphone or
    /// it couldn't be opened) or `failed`.
    Error { code: String, message: String },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceSupport {
    /// Whether this computer can recognise speech here (on-device).
    pub available: bool,
    /// The recognizer's name, for Settings.
    pub engine: String,
    /// Why not, when unavailable.
    pub reason: Option<String>,
}

struct Session {
    id: String,
    stop: Arc<AtomicBool>,
}

/// The listening session running now, if any.
#[derive(Default)]
pub struct VoiceState {
    current: Mutex<Option<Session>>,
}

fn own_page(webview: &tauri::Webview) -> AppResult<()> {
    let url = webview.url().map_err(|e| AppError::Io(e.to_string()))?;
    if app_page(&url) {
        Ok(())
    } else {
        Err(AppError::Blocked(
            "Only AXISNotes's own pages can use the microphone.".into(),
        ))
    }
}

/// Whether on-device speech recognition is available.
#[tauri::command]
pub async fn voice_support() -> VoiceSupport {
    tauri::async_runtime::spawn_blocking(native::support)
        .await
        .unwrap_or(VoiceSupport {
            available: false,
            engine: String::new(),
            reason: Some("Speech recognition couldn't be checked.".into()),
        })
}

/// Start listening (stopping a session already running). Events go to `on_event`.
#[tauri::command]
pub fn voice_listen_start(
    webview: tauri::Webview,
    state: State<'_, VoiceState>,
    session: String,
    on_event: Channel<VoiceEvent>,
) -> AppResult<()> {
    own_page(&webview)?;
    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut cur = state.current.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(old) = cur.take() {
            old.stop.store(true, Ordering::SeqCst);
        }
        *cur = Some(Session {
            id: session,
            stop: stop.clone(),
        });
    }
    std::thread::Builder::new()
        .name("axis-voice".into())
        .spawn(move || {
            // A page that's gone (reloaded, window closed) can't hear the session: end it,
            // closing the microphone, rather than listening on until MAX_SESSION.
            let gone = stop.clone();
            let mut emit = |e: VoiceEvent| {
                if on_event.send(e).is_err() {
                    gone.store(true, Ordering::SeqCst);
                }
            };
            native::listen(native::Input::Microphone, &stop, &mut emit);
        })
        .map_err(|e| AppError::Io(e.to_string()))?;
    Ok(())
}

/// Stop listening: the words being spoken get a moment to settle, then `done` is sent.
#[tauri::command]
pub fn voice_listen_stop(state: State<'_, VoiceState>, session: String) {
    let mut cur = state.current.lock().unwrap_or_else(|e| e.into_inner());
    if cur.as_ref().is_some_and(|s| s.id == session) {
        if let Some(s) = cur.take() {
            s.stop.store(true, Ordering::SeqCst);
        }
    }
}

/// The transcript: settled phrases, then the guess at what's being said now.
pub(crate) fn transcript(phrases: &[String], pending: &str) -> String {
    phrases
        .iter()
        .map(String::as_str)
        .chain(std::iter::once(pending))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// The longest one session may listen, so a forgotten microphone closes on its own.
const MAX_SESSION: std::time::Duration = std::time::Duration::from_secs(120);
/// After stop, how long the words being spoken may take to settle.
const SETTLE: std::time::Duration = std::time::Duration::from_millis(1500);

#[cfg(windows)]
mod native {
    use super::{transcript, VoiceEvent, VoiceSupport, MAX_SESSION, SETTLE};
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Instant;
    use windows::core::{Interface, HRESULT, PCWSTR, PWSTR};
    use windows::Win32::Foundation::E_ACCESSDENIED;
    use windows::Win32::Media::Speech::{
        ISpPhrase, ISpRecoContext, ISpRecoGrammar, ISpRecognizer, ISpStream, SpInprocRecognizer,
        SpMMAudioIn, SpStream, SPEI_END_SR_STREAM, SPEI_FALSE_RECOGNITION, SPEI_HYPOTHESIS,
        SPEI_RECOGNITION, SPEI_RESERVED1, SPEI_RESERVED2, SPET_LPARAM_IS_OBJECT,
        SPET_LPARAM_IS_POINTER, SPET_LPARAM_IS_STRING, SPET_LPARAM_IS_TOKEN, SPEVENT, SPEVENTENUM,
        SPFM_OPEN_READONLY, SPLO_STATIC, SPRST_INACTIVE, SPRS_ACTIVE, SPRS_INACTIVE,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::System::Registry::{
        RegGetValueW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ,
    };

    pub enum Input {
        Microphone,
        #[cfg_attr(not(test), allow(dead_code))]
        WaveFile(PathBuf),
    }

    /// Initialises COM on this thread for as long as it lives.
    pub(super) struct Com;
    impl Com {
        pub(super) fn init() -> Com {
            // SAFETY: paired with CoUninitialize in Drop on the same thread. S_FALSE
            // (already initialised) still needs the matching uninitialise.
            let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
            Com
        }
    }
    impl Drop for Com {
        fn drop(&mut self) {
            // SAFETY: see `init`.
            unsafe { CoUninitialize() };
        }
    }

    const SP_GETWHOLEPHRASE: u32 = u32::MAX;
    const ENGINE: &str = "Windows speech recognition (on this computer)";

    fn interest(ids: &[SPEVENTENUM]) -> u64 {
        // SPFEI(): each event's bit plus SAPI's two check bits.
        let check = (1u64 << SPEI_RESERVED1.0) | (1u64 << SPEI_RESERVED2.0);
        ids.iter().fold(check, |m, id| m | (1u64 << id.0))
    }

    /// The event id and the kind of its `lParam`, from SPEVENT's packed first field.
    pub(super) fn event_kind(bits: i32) -> (i32, i32) {
        (bits & 0xFFFF, (bits >> 16) & 0xFFFF)
    }

    /// Whether Windows' privacy settings block desktop apps (or every app) from the
    /// microphone.
    fn mic_blocked() -> bool {
        const STORE: &str =
            "Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone";
        let read = |root: HKEY, sub: &str| -> Option<String> {
            let sub: Vec<u16> = sub.encode_utf16().chain(Some(0)).collect();
            let name: Vec<u16> = "Value".encode_utf16().chain(Some(0)).collect();
            let mut buf = [0u16; 32];
            let mut len = (buf.len() * 2) as u32;
            // SAFETY: buffer and its byte length describe the same array.
            let r = unsafe {
                RegGetValueW(
                    root,
                    PCWSTR(sub.as_ptr()),
                    PCWSTR(name.as_ptr()),
                    RRF_RT_REG_SZ,
                    None,
                    Some(buf.as_mut_ptr().cast()),
                    Some(&mut len),
                )
            };
            if r.is_err() {
                return None;
            }
            let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            Some(String::from_utf16_lossy(&buf[..n]))
        };
        let nonpackaged = format!("{STORE}\\NonPackaged");
        let places = [
            (HKEY_LOCAL_MACHINE, STORE),
            (HKEY_CURRENT_USER, STORE),
            (HKEY_CURRENT_USER, nonpackaged.as_str()),
        ];
        // Bound so the iterator (which borrows `nonpackaged`) is dropped before it is.
        #[allow(clippy::let_and_return)]
        let blocked = places
            .into_iter()
            .any(|(root, sub)| read(root, sub).is_some_and(|v| v.eq_ignore_ascii_case("Deny")));
        blocked
    }

    const DENIED: &str = "AXISNotes isn't allowed to use the microphone. In Windows Settings → \
        Privacy & security → Microphone, turn on \"Microphone access\" and \"Let desktop apps \
        access your microphone\".";
    const NO_RECOGNIZER: &str = "Windows speech recognition isn't installed for dictation. Add \
        a speech language in Windows Settings → Time & language → Speech.";

    fn error(code: &str, message: impl Into<String>) -> VoiceEvent {
        VoiceEvent::Error {
            code: code.into(),
            message: message.into(),
        }
    }

    fn mic_error(e: &windows::core::Error) -> VoiceEvent {
        if e.code() == E_ACCESSDENIED {
            return error("denied", DENIED);
        }
        error(
            "mic",
            format!(
                "The microphone couldn't be opened ({:#010x}). Check that one is connected \
                 and chosen as the default recording device in Windows' sound settings.",
                e.code().0
            ),
        )
    }

    struct Recognizer {
        recognizer: ISpRecognizer,
        context: ISpRecoContext,
        grammar: ISpRecoGrammar,
    }

    impl Drop for Recognizer {
        fn drop(&mut self) {
            // SAFETY: plain COM calls on live interfaces; this closes the microphone.
            unsafe {
                let _ = self.grammar.SetDictationState(SPRS_INACTIVE);
                let _ = self.recognizer.SetRecoState(SPRST_INACTIVE);
            }
        }
    }

    /// Make the recognizer: dictation loaded, not yet listening.
    fn recognizer() -> Result<Recognizer, VoiceEvent> {
        // SAFETY: COM is initialised on this thread (see `Com`); every interface comes
        // from SAPI and is used as documented.
        unsafe {
            let recognizer: ISpRecognizer = CoCreateInstance(&SpInprocRecognizer, None, CLSCTX_ALL)
                .map_err(|_| error("unavailable", NO_RECOGNIZER))?;
            let context = recognizer
                .CreateRecoContext()
                .map_err(|_| error("unavailable", NO_RECOGNIZER))?;
            let grammar = context
                .CreateGrammar(0)
                .map_err(|_| error("unavailable", NO_RECOGNIZER))?;
            grammar
                .LoadDictation(PCWSTR::null(), SPLO_STATIC)
                .map_err(|_| error("unavailable", NO_RECOGNIZER))?;
            Ok(Recognizer {
                recognizer,
                context,
                grammar,
            })
        }
    }

    pub fn support() -> VoiceSupport {
        let _com = Com::init();
        match recognizer() {
            Ok(_) => VoiceSupport {
                available: true,
                engine: ENGINE.into(),
                reason: None,
            },
            Err(VoiceEvent::Error { message, .. }) => VoiceSupport {
                available: false,
                engine: ENGINE.into(),
                reason: Some(message),
            },
            Err(_) => unreachable!(),
        }
    }

    /// The text of a recognition or hypothesis result.
    unsafe fn phrase_text(result: &windows::core::IUnknown) -> Option<String> {
        // SAFETY: the caller passes the event's live result object.
        unsafe {
            let phrase: ISpPhrase = result.cast().ok()?;
            let mut text = PWSTR::null();
            phrase
                .GetText(SP_GETWHOLEPHRASE, SP_GETWHOLEPHRASE, true, &mut text, None)
                .ok()?;
            if text.is_null() {
                return None;
            }
            let s = text.to_string().ok();
            CoTaskMemFree(Some(text.0 as *const _));
            s
        }
    }

    /// Listen until `stop` (then let the words being spoken settle), the end of a wave
    /// file, an error or `MAX_SESSION`. Always ends with `done` or `error`.
    pub fn listen(input: Input, stop: &AtomicBool, emit: &mut dyn FnMut(VoiceEvent)) {
        let _com = Com::init();
        if matches!(input, Input::Microphone) && mic_blocked() {
            emit(error("denied", DENIED));
            return;
        }
        let r = match recognizer() {
            Ok(r) => r,
            Err(e) => {
                emit(e);
                return;
            }
        };
        // SAFETY: as in `recognizer`; event objects are released as SAPI's SpClearEvent
        // does (objects released, pointers and strings freed with CoTaskMemFree).
        unsafe {
            let set_input = match &input {
                Input::Microphone => {
                    CoCreateInstance::<_, windows::core::IUnknown>(&SpMMAudioIn, None, CLSCTX_ALL)
                        .and_then(|audio| r.recognizer.SetInput(&audio, true))
                }
                Input::WaveFile(path) => {
                    let wide: Vec<u16> = path
                        .to_string_lossy()
                        .encode_utf16()
                        .chain(Some(0))
                        .collect();
                    CoCreateInstance::<_, ISpStream>(&SpStream, None, CLSCTX_ALL)
                        .and_then(|s| {
                            s.BindToFile(PCWSTR(wide.as_ptr()), SPFM_OPEN_READONLY, None, None, 0)
                                .map(|_| s)
                        })
                        .and_then(|s| r.recognizer.SetInput(&s, true))
                }
            };
            if let Err(e) = set_input {
                emit(mic_error(&e));
                return;
            }
            let ids = [
                SPEI_RECOGNITION,
                SPEI_HYPOTHESIS,
                SPEI_FALSE_RECOGNITION,
                SPEI_END_SR_STREAM,
            ];
            let mask = interest(&ids);
            if let Err(e) = r
                .context
                .SetNotifyWin32Event()
                .and_then(|_| r.context.SetInterest(mask, mask))
            {
                emit(error("failed", format!("Speech recognition failed: {e}")));
                return;
            }
            if let Err(e) = r.grammar.SetDictationState(SPRS_ACTIVE) {
                emit(mic_error(&e));
                return;
            }
            emit(VoiceEvent::Started);

            let mut phrases: Vec<String> = Vec::new();
            let mut pending = String::new();
            let started = Instant::now();
            let mut settle_until: Option<Instant> = None;
            let mut ended = false;
            loop {
                let _ = r.context.WaitForNotifyEvent(50);
                loop {
                    let mut ev = SPEVENT::default();
                    let mut fetched = 0u32;
                    if r.context.GetEvents(1, &mut ev, &mut fetched).is_err() || fetched == 0 {
                        break;
                    }
                    let (id, ptype) = event_kind(ev._bitfield);
                    let raw = ev.lParam.0 as *mut core::ffi::c_void;
                    let object = (ptype == SPET_LPARAM_IS_OBJECT.0
                        || ptype == SPET_LPARAM_IS_TOKEN.0)
                        && !raw.is_null();
                    // Takes ownership: dropped (released) at the end of this iteration.
                    let result = object.then(|| windows::core::IUnknown::from_raw(raw));
                    if (ptype == SPET_LPARAM_IS_POINTER.0 || ptype == SPET_LPARAM_IS_STRING.0)
                        && !raw.is_null()
                    {
                        CoTaskMemFree(Some(raw as *const _));
                    }
                    if id == SPEI_RECOGNITION.0 {
                        if let Some(text) = result.as_ref().and_then(|o| phrase_text(o)) {
                            phrases.push(text);
                        }
                        pending.clear();
                        emit(VoiceEvent::Heard {
                            text: transcript(&phrases, ""),
                            settled: true,
                        });
                    } else if id == SPEI_HYPOTHESIS.0 {
                        if let Some(text) = result.as_ref().and_then(|o| phrase_text(o)) {
                            pending = text;
                            emit(VoiceEvent::Heard {
                                text: transcript(&phrases, &pending),
                                settled: false,
                            });
                        }
                    } else if id == SPEI_FALSE_RECOGNITION.0 {
                        pending.clear();
                        emit(VoiceEvent::Heard {
                            text: transcript(&phrases, ""),
                            settled: true,
                        });
                    } else if id == SPEI_END_SR_STREAM.0 {
                        // lParam is the stream's result.
                        let hr = HRESULT(ev.lParam.0 as i32);
                        if hr.is_err() {
                            emit(mic_error(&windows::core::Error::from_hresult(hr)));
                            return;
                        }
                        ended = true;
                    }
                }
                if ended {
                    break;
                }
                if stop.load(Ordering::SeqCst) || started.elapsed() > MAX_SESSION {
                    // Let the words being spoken settle into a recognition first.
                    if pending.is_empty() {
                        break;
                    }
                    let until = *settle_until.get_or_insert_with(|| Instant::now() + SETTLE);
                    if Instant::now() >= until {
                        break;
                    }
                }
            }
            emit(VoiceEvent::Done {
                text: transcript(&phrases, &pending),
            });
        }
    }
}

#[cfg(not(windows))]
mod native {
    use super::{VoiceEvent, VoiceSupport};
    use std::sync::atomic::AtomicBool;

    pub enum Input {
        Microphone,
    }

    pub fn support() -> VoiceSupport {
        VoiceSupport {
            available: false,
            engine: String::new(),
            reason: Some("On-device speech recognition is only built in on Windows.".into()),
        }
    }

    pub fn listen(_input: Input, _stop: &AtomicBool, emit: &mut dyn FnMut(VoiceEvent)) {
        emit(VoiceEvent::Error {
            code: "unavailable".into(),
            message: "On-device speech recognition is only built in on Windows.".into(),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transcript_joins_phrases_and_the_guess() {
        let p = vec!["What is mitosis".to_string(), " explain it ".to_string()];
        assert_eq!(transcript(&p, ""), "What is mitosis explain it");
        assert_eq!(
            transcript(&p, "briefly"),
            "What is mitosis explain it briefly"
        );
        assert_eq!(transcript(&[], "  "), "");
    }

    #[test]
    fn events_serialize_for_the_page() {
        let v = serde_json::to_value(VoiceEvent::Heard {
            text: "hi".into(),
            settled: false,
        })
        .unwrap();
        assert_eq!(
            v,
            serde_json::json!({ "kind": "heard", "text": "hi", "settled": false })
        );
        let e = serde_json::to_value(VoiceEvent::Error {
            code: "denied".into(),
            message: "m".into(),
        })
        .unwrap();
        assert_eq!(e["kind"], "error");
        assert_eq!(e["code"], "denied");
    }

    #[cfg(windows)]
    #[test]
    fn event_bits_unpack() {
        // eEventId in the low 16 bits, elParamType in the high 16.
        assert_eq!(native::event_kind(38 | (2 << 16)), (38, 2));
    }

    /// Speak a sentence into a wave file with a Windows voice, then recognise it on-device.
    /// Skipped where Windows has no voice or no dictation recognizer (e.g. CI servers).
    #[cfg(windows)]
    #[test]
    fn recognises_speech_from_a_wave_file() {
        use std::sync::atomic::AtomicBool;
        use windows::core::{GUID, PCWSTR};
        use windows::Win32::Media::Audio::{WAVEFORMATEX, WAVE_FORMAT_PCM};
        use windows::Win32::Media::Speech::{
            ISpStream, ISpVoice, SpStream, SpVoice, SPFM_CREATE_ALWAYS,
        };
        use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};

        let dir = tempfile::tempdir().unwrap();
        let wav = dir.path().join("speech.wav");
        let made = {
            let _com = native::Com::init();
            // SAFETY: COM initialised above; SAPI objects used as documented.
            unsafe {
                const SPDFID_WAVE_FORMAT_EX: GUID =
                    GUID::from_u128(0xc31adbae_527f_4ff5_a230_f62bb61ff70c);
                let format = WAVEFORMATEX {
                    wFormatTag: WAVE_FORMAT_PCM as u16,
                    nChannels: 1,
                    nSamplesPerSec: 16_000,
                    nAvgBytesPerSec: 32_000,
                    nBlockAlign: 2,
                    wBitsPerSample: 16,
                    cbSize: 0,
                };
                let path: Vec<u16> = wav
                    .to_string_lossy()
                    .encode_utf16()
                    .chain(Some(0))
                    .collect();
                let text: Vec<u16> = "Please summarize my biology notes."
                    .encode_utf16()
                    .chain(Some(0))
                    .collect();
                CoCreateInstance::<_, ISpVoice>(&SpVoice, None, CLSCTX_ALL)
                    .and_then(|voice| {
                        let stream: ISpStream = CoCreateInstance(&SpStream, None, CLSCTX_ALL)?;
                        stream.BindToFile(
                            PCWSTR(path.as_ptr()),
                            SPFM_CREATE_ALWAYS,
                            Some(&SPDFID_WAVE_FORMAT_EX),
                            Some(&format),
                            0,
                        )?;
                        voice.SetOutput(&stream, true)?;
                        voice.Speak(PCWSTR(text.as_ptr()), 0, None)?;
                        stream.Close()
                    })
                    .is_ok()
            }
        };
        if !made || !native::support().available {
            eprintln!("skipped: no Windows voice or dictation recognizer");
            return;
        }
        let mut events = Vec::new();
        native::listen(
            native::Input::WaveFile(wav),
            &AtomicBool::new(false),
            &mut |e| events.push(e),
        );
        assert_eq!(events.first(), Some(&VoiceEvent::Started), "{events:?}");
        let Some(VoiceEvent::Done { text }) = events.last() else {
            panic!("no done event: {events:?}");
        };
        let lower = text.to_lowercase();
        assert!(lower.contains("biology"), "heard {text:?}");
        assert!(events.iter().any(|e| matches!(e, VoiceEvent::Heard { .. })));
    }
}
