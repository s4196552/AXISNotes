import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { router, Stack, useFocusEffect } from "expo-router";
import {
  defaultBase,
  endpointOf,
  isOnDevice,
  KIND_LABELS,
  KINDS,
  needsKey,
  uniqueId,
  type ModelInfo,
} from "../core/ai/providers";
import { ON_DEVICE_ID, statusLine, type OnDeviceStatus } from "../core/ai/onDevice";
import { listModels, onDeviceStatus } from "../core/ai/run";
import {
  removeProvider,
  TASK_LABELS,
  type AiTask,
  type LogEntry,
  type PhoneAiSettings,
  type PhoneProvider,
} from "../core/ai/settings";
import { clearAiLog, loadAiLog, loadAiSettings, saveAiSettings } from "../platform/aiStore";
import { aiTransport, canSaveKeys, deleteKey, saveKey } from "../platform/aiTransport";
import { usePalette } from "./theme";
import { useDialogs } from "./useDialogs";

// Settings → AI: the providers this phone may use (keys go to the OS key store and are
// never shown again), the provider for each task, fallbacks and the request log. Which
// notes may go where is set on the desktop, in the vault (`ai.folders`, `ai.models`).

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The saved settings, re-read whenever the screen comes back into view. */
function useAiSettings() {
  const [settings, setSettings] = useState<PhoneAiSettings>(loadAiSettings);
  useFocusEffect(useCallback(() => setSettings(loadAiSettings()), []));
  const update = (fn: (s: PhoneAiSettings) => PhoneAiSettings) => {
    const next = fn(loadAiSettings());
    saveAiSettings(next);
    setSettings(next);
  };
  return [settings, update] as const;
}

/** Provider id → the origin its key is saved for. */
function useKeyOrigins(providers: PhoneProvider[]) {
  const [origins, setOrigins] = useState(new Map<string, string>());
  const ids = providers.map((p) => p.id).join("\n");
  const refresh = useCallback(() => {
    let live = true;
    void Promise.all(
      ids
        .split("\n")
        .filter(Boolean)
        .map(async (id) => [id, await aiTransport.keyOrigin(id).catch(() => null)] as const),
    ).then((pairs) => {
      if (live) setOrigins(new Map(pairs.filter((p): p is [string, string] => !!p[1])));
    });
    return () => {
      live = false;
    };
  }, [ids]);
  useFocusEffect(refresh);
  return [origins, refresh] as const;
}

const ON_DEVICE_PROBE: PhoneProvider = {
  id: ON_DEVICE_ID,
  kind: "ondevice",
  name: "",
  baseUrl: "",
  enabled: true,
  model: "",
};

/**
 * Whether the phone's own model can run, checked when the screen comes into view and only
 * if an on-device provider is set up and turned on (nothing is asked otherwise).
 */
function useOnDeviceStatus(providers: PhoneProvider[]) {
  const [status, setStatus] = useState<OnDeviceStatus | undefined>();
  const wanted = providers.some((p) => isOnDevice(p) && p.enabled);
  const refresh = useCallback(() => {
    let live = true;
    void onDeviceStatus(aiTransport, wanted ? [ON_DEVICE_PROBE] : []).then((st) => {
      if (live) setStatus(st);
    });
    return () => {
      live = false;
    };
  }, [wanted]);
  useFocusEffect(refresh);
  return [status, setStatus, refresh] as const;
}

/** The model a provider would use, in words. */
function modelLabel(p: PhoneProvider, chosen: string | undefined, onDevice?: OnDeviceStatus) {
  if (isOnDevice(p)) return onDevice?.model || "the phone's own model";
  return chosen || p.model || "no model chosen";
}

export function AiSettingsScreen() {
  const c = usePalette();
  const [settings, update] = useAiSettings();
  const [origins] = useKeyOrigins(settings.providers);
  const [onDevice] = useOnDeviceStatus(settings.providers);
  const [log, setLog] = useState<LogEntry[]>(loadAiLog);
  const { showMenu, element } = useDialogs();
  useFocusEffect(useCallback(() => setLog(loadAiLog()), []));

  const add = () =>
    showMenu({
      title: "Add a provider",
      // The phone's own model can be added once.
      actions: KINDS.filter(
        (kind) => kind !== "ondevice" || !settings.providers.some((p) => p.id === ON_DEVICE_ID),
      ).map((kind) => ({
        label: KIND_LABELS[kind],
        onPress: () => {
          const id = uniqueId(kind, loadAiSettings().providers);
          update((s) => ({
            ...s,
            providers: [
              ...s.providers,
              { id, kind, name: KIND_LABELS[kind], baseUrl: "", enabled: true, model: "" },
            ],
            // The first provider does every task until the user says otherwise.
            tasks: s.providers.length
              ? s.tasks
              : { ask: { provider: id, model: "" }, fix: { provider: id, model: "" } },
          }));
          router.push({ pathname: "/ai-provider", params: { id } });
        },
      })),
    });

  const chooseFor = (task: AiTask) =>
    showMenu({
      title: TASK_LABELS[task],
      actions: [
        ...settings.providers
          .filter((p) => p.enabled)
          .map((p) => ({
            label: `${p.name}${isOnDevice(p) ? "" : p.model ? ` · ${p.model}` : ""}`,
            onPress: () =>
              update((s) => ({
                ...s,
                tasks: { ...s.tasks, [task]: { provider: p.id, model: "" } },
              })),
          })),
        {
          label: "Don't use AI for this",
          onPress: () =>
            update((s) => {
              const tasks = { ...s.tasks };
              delete tasks[task];
              return { ...s, tasks };
            }),
        },
      ],
    });

  const status = (p: PhoneProvider) => {
    if (!p.enabled) return "Turned off";
    if (isOnDevice(p)) return onDevice ? statusLine(onDevice) : "Checking…";
    const key = origins.get(p.id);
    const endpoint = aiTransport.endpoint(endpointOf(p));
    if (endpoint.problem) return endpoint.problem;
    const where = endpoint.local ? "on this phone" : "over the internet";
    if (key && key !== endpoint.origin) return "Key saved for another address";
    if (needsKey(p) && !key) return "No API key yet";
    return `${p.model || "No model chosen"} · ${where}`;
  };

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={s.body}>
      <Stack.Screen options={{ title: "AI" }} />
      <Text style={[s.hint, { color: c.muted }]}>
        AI is optional. Notes go only to providers you add here, and only when you ask. Keys are
        kept in this phone&apos;s secure storage and never shown again. The vault&apos;s AI rules,
        set on the desktop (“AI: never”, “local models only”, allowed models), apply here too.
      </Text>
      {!canSaveKeys ? (
        <Text style={[s.hint, { color: c.warnText, backgroundColor: c.warnBg }, s.banner]}>
          {Platform.OS === "web"
            ? "This preview can't save keys: only a provider on this computer that needs no key works here."
            : "Keys need the full app build (not Expo Go): only a provider on this phone that needs no key works here."}
        </Text>
      ) : null}

      <Text style={[s.section, { color: c.muted }]}>Providers</Text>
      {settings.providers.map((p) => (
        <Row
          key={p.id}
          label={p.name}
          detail={
            p.name === KIND_LABELS[p.kind] ? status(p) : `${KIND_LABELS[p.kind]} · ${status(p)}`
          }
          onPress={() => router.push({ pathname: "/ai-provider", params: { id: p.id } })}
        />
      ))}
      <Row label="Add a provider…" onPress={add} accent />

      {settings.providers.length ? (
        <>
          <Text style={[s.section, { color: c.muted }]}>Use for</Text>
          {(Object.keys(TASK_LABELS) as AiTask[]).map((task) => {
            const choice = settings.tasks[task];
            const p = settings.providers.find((x) => x.id === choice?.provider);
            return (
              <Row
                key={task}
                label={TASK_LABELS[task]}
                detail={p ? `${p.name} · ${modelLabel(p, choice?.model, onDevice)}` : "Not set"}
                onPress={() => chooseFor(task)}
              />
            );
          })}
          <Text style={[s.hint, { color: c.muted }]}>
            {settings.fallback.length
              ? `If that fails: ${settings.fallback
                  .map((id) => settings.providers.find((p) => p.id === id)?.name ?? id)
                  .join(", then ")}.`
              : "Turn on “Use as a fallback” in a provider to try it when the chosen one fails."}
          </Text>
        </>
      ) : null}

      <Text style={[s.section, { color: c.muted }]}>Request log</Text>
      <View style={[s.card, s.switchRow, { backgroundColor: c.surface, borderColor: c.border }]}>
        <View style={s.fill}>
          <Text style={[s.label, { color: c.text }]}>Keep a log on this phone</Text>
          <Text style={[s.hint, { color: c.muted }]}>
            When, where and which model. Never note text or answers.
          </Text>
        </View>
        <Switch
          value={settings.logRequests}
          onValueChange={(v) => update((x) => ({ ...x, logRequests: v }))}
        />
      </View>
      {log.length ? (
        <View style={[s.card, { backgroundColor: c.surface, borderColor: c.border }]}>
          {log
            .slice(-30)
            .reverse()
            .map((e, i) => (
              <Text key={i} style={[s.logLine, { color: e.outcome === "sent" ? c.text : c.muted }]}>
                {new Date(e.at).toLocaleString()} · {TASK_LABELS[e.task] ?? e.task} ·{" "}
                {e.provider ? `${e.provider}/${e.model} · ${e.host}` : "nowhere"} · {e.outcome}
                {e.detail ? ` (${e.detail})` : ""}
              </Text>
            ))}
          <Pressable
            onPress={() => {
              clearAiLog();
              setLog([]);
            }}
            accessibilityRole="button"
          >
            <Text style={[s.label, { color: c.accent, marginTop: 8 }]}>Clear the log</Text>
          </Pressable>
        </View>
      ) : (
        <Text style={[s.hint, { color: c.faint }]}>Nothing sent yet.</Text>
      )}
      {element}
    </ScrollView>
  );
}

export function AiProviderScreen({ id }: { id: string }) {
  const c = usePalette();
  const [settings, update] = useAiSettings();
  const [origins, refreshKeys] = useKeyOrigins(settings.providers);
  const p = settings.providers.find((x) => x.id === id);
  const [key, setKey] = useState("");
  const [keyNote, setKeyNote] = useState("");
  // Listed for one address: a changed address hides them.
  const [listed, setListed] = useState<{ at: string; list: ModelInfo[] } | null>(null);
  const [test, setTest] = useState<{ busy: boolean; text: string; error: boolean }>({
    busy: false,
    text: "",
    error: false,
  });
  const { ask, element } = useDialogs();

  if (!p)
    return (
      <View style={[s.fill, { backgroundColor: c.bg }]}>
        <Stack.Screen options={{ title: "Provider" }} />
      </View>
    );
  if (isOnDevice(p)) return <OnDeviceProviderScreen provider={p} />;

  const set = (patch: Partial<PhoneProvider>) =>
    update((x) => ({
      ...x,
      providers: x.providers.map((q) => (q.id === id ? { ...q, ...patch } : q)),
    }));
  const endpoint = aiTransport.endpoint(endpointOf(p));
  const saved = origins.get(id);
  const fallback = settings.fallback.includes(id);
  const models = listed?.at === endpointOf(p) ? listed.list : null;

  const storeKey = async () => {
    setKeyNote("");
    try {
      await saveKey(id, endpointOf(p), key);
      setKey("");
      setKeyNote("Saved. It won't be shown again.");
      refreshKeys();
    } catch (e) {
      setKeyNote(message(e));
    }
  };

  const load = async () => {
    setTest({ busy: true, text: "", error: false });
    try {
      const list = await listModels(aiTransport, p);
      setListed({ at: endpointOf(p), list });
      setTest({
        busy: false,
        text: list.length
          ? `Connected: ${list.length} models.`
          : "Connected, but it listed no models.",
        error: false,
      });
    } catch (e) {
      setTest({ busy: false, text: message(e), error: true });
    }
  };

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentContainerStyle={s.body}
      keyboardShouldPersistTaps="handled"
    >
      <Stack.Screen options={{ title: p.name }} />
      <Field label="Name" value={p.name} onChange={(name) => set({ name })} />
      <Field
        label="Address"
        value={p.baseUrl}
        placeholder={defaultBase(p.kind) || "https://…/v1"}
        onChange={(baseUrl) => set({ baseUrl: baseUrl.trim() })}
        keyboard="url"
      />
      <Text style={[s.hint, { color: endpoint.problem ? c.danger : c.muted }]}>
        {endpoint.problem ||
          (endpoint.local
            ? "Requests stay on this phone (a server running here)."
            : `Requests go to ${endpoint.origin.replace(/^\w+:\/\//, "").replace(/:(443|80)$/, "")}, over the internet.`)}
      </Text>

      <Text style={[s.section, { color: c.muted }]}>API key</Text>
      <Text style={[s.hint, { color: c.muted }]}>
        {saved
          ? saved === endpoint.origin
            ? "A key is saved for this address."
            : `The saved key is for ${saved}. Save it again to use it here.`
          : needsKey(p)
            ? "No key saved. This provider needs one."
            : "No key saved. Add one only if your server asks for it."}
      </Text>
      {canSaveKeys ? (
        <View style={s.inline}>
          <TextInput
            value={key}
            onChangeText={setKey}
            placeholder="Paste a key"
            placeholderTextColor={c.faint}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            style={[
              s.input,
              s.fill,
              { color: c.text, borderColor: c.border, backgroundColor: c.surface },
            ]}
            accessibilityLabel="API key"
          />
          <Button label="Save key" onPress={() => void storeKey()} disabled={!key.trim()} />
        </View>
      ) : null}
      {saved ? (
        <Pressable
          onPress={() =>
            void deleteKey(id).then(() => {
              setKeyNote("Key removed.");
              refreshKeys();
            })
          }
          accessibilityRole="button"
        >
          <Text style={[s.label, { color: c.danger }]}>Remove the key</Text>
        </Pressable>
      ) : null}
      {keyNote ? <Text style={[s.hint, { color: c.muted }]}>{keyNote}</Text> : null}

      <Text style={[s.section, { color: c.muted }]}>Model</Text>
      <View style={s.inline}>
        <TextInput
          value={p.model}
          onChangeText={(model) => set({ model: model.trim() })}
          placeholder="Model id"
          placeholderTextColor={c.faint}
          autoCapitalize="none"
          autoCorrect={false}
          style={[
            s.input,
            s.fill,
            { color: c.text, borderColor: c.border, backgroundColor: c.surface },
          ]}
          accessibilityLabel="Model"
        />
        <Button label="Load models" onPress={() => void load()} disabled={test.busy} />
      </View>
      {test.busy ? <ActivityIndicator color={c.accent} /> : null}
      {test.text ? (
        <Text style={[s.hint, { color: test.error ? c.danger : c.muted }]}>{test.text}</Text>
      ) : null}
      {models?.length ? (
        <View style={[s.card, { backgroundColor: c.surface, borderColor: c.border, padding: 4 }]}>
          {models.slice(0, 60).map((m) => (
            <Pressable
              key={m.id}
              onPress={() => set({ model: m.id })}
              style={({ pressed }) => [s.model, pressed && { backgroundColor: c.raised }]}
              accessibilityRole="button"
            >
              <Text style={{ color: m.id === p.model ? c.accent : c.text, fontSize: 15 }}>
                {m.name}
              </Text>
              {m.name !== m.id ? (
                <Text style={{ color: c.faint, fontSize: 12 }}>{m.id}</Text>
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : null}

      <Text style={[s.section, { color: c.muted }]}>Use</Text>
      <Toggle label="Turned on" value={p.enabled} onChange={(enabled) => set({ enabled })} />
      <Toggle
        label="Use as a fallback"
        hint="Tried, in the order added, when the chosen provider fails. Each note's rules are checked again."
        value={fallback}
        onChange={(on) =>
          update((x) => ({
            ...x,
            fallback: on
              ? x.providers.map((q) => q.id).filter((q) => q === id || x.fallback.includes(q))
              : x.fallback.filter((f) => f !== id),
          }))
        }
      />
      <Pressable
        onPress={() =>
          ask({
            title: `Remove ${p.name}?`,
            message: "Its key is deleted from this phone too.",
            confirm: "Remove",
            destructive: true,
            noInput: true,
            onSubmit: async () => {
              await deleteKey(id);
              update((x) => removeProvider(x, id));
              router.back();
            },
          })
        }
        accessibilityRole="button"
        style={{ marginTop: 18 }}
      >
        <Text style={[s.label, { color: c.danger }]}>Remove this provider</Text>
      </Pressable>
      {element}
    </ScrollView>
  );
}

/** The phone's own model: no address or key, just whether it can run here. */
function OnDeviceProviderScreen({ provider: p }: { provider: PhoneProvider }) {
  const c = usePalette();
  const [settings, update] = useAiSettings();
  const [status, setStatus, refresh] = useOnDeviceStatus(settings.providers);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const { ask, element } = useDialogs();
  const id = p.id;
  const fallback = settings.fallback.includes(id);
  const set = (patch: Partial<PhoneProvider>) =>
    update((x) => ({
      ...x,
      providers: x.providers.map((q) => (q.id === id ? { ...q, ...patch } : q)),
    }));
  const platformModel = Platform.OS === "ios" ? "apple-foundation" : "gemini-nano";
  const engineName =
    Platform.OS === "ios" ? "Apple's on-device model (Apple Intelligence)" : "Gemini Nano";

  const download = async () => {
    if (!aiTransport.onDevice) return;
    setBusy(true);
    setNote("");
    try {
      setStatus(await aiTransport.onDevice.download());
    } catch (e) {
      setNote(message(e));
    } finally {
      setBusy(false);
    }
  };

  const ready = status?.state === "available";
  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={s.body}>
      <Stack.Screen options={{ title: p.name }} />
      <Text style={[s.hint, { color: c.muted }]}>
        Runs {engineName} on this phone. Notes never leave it, no key is needed and it works
        offline. Notes marked “AI: local models only” may use it. The model is loaded only while a
        request runs.
      </Text>

      <Text style={[s.section, { color: c.muted }]}>On this phone</Text>
      <View style={[s.card, { backgroundColor: c.surface, borderColor: c.border }]}>
        {!p.enabled ? (
          <Text style={[s.hint, { color: c.muted }]}>
            Turned off. Turn it on to check this phone.
          </Text>
        ) : status ? (
          <>
            <Text style={[s.label, { color: ready ? c.text : c.muted }]}>
              {ready ? "Ready" : status.state === "unavailable" ? "Not available" : "Not ready yet"}
            </Text>
            <Text style={[s.hint, { color: c.muted }]}>{statusLine(status)}</Text>
            {status.state === "unavailable" ? (
              <Text style={[s.hint, { color: c.muted }]}>
                The other providers still work. You can leave this turned on: it is skipped while
                the phone can&apos;t run it.
              </Text>
            ) : null}
          </>
        ) : (
          <ActivityIndicator color={c.accent} />
        )}
      </View>
      {p.enabled && status?.state === "downloadable" ? (
        <Button
          label={busy ? "Downloading…" : "Download the model"}
          onPress={() => void download()}
          disabled={busy || !aiTransport.onDevice}
        />
      ) : null}
      {busy ? (
        <Text style={[s.hint, { color: c.muted }]}>
          The phone downloads it once (it can be large); keep AXISNotes open.
        </Text>
      ) : null}
      {p.enabled ? (
        <Pressable onPress={refresh} accessibilityRole="button">
          <Text style={[s.label, { color: c.accent }]}>Check again</Text>
        </Pressable>
      ) : null}
      {note ? <Text style={[s.hint, { color: c.danger }]}>{note}</Text> : null}

      <Text style={[s.section, { color: c.muted }]}>Vault rules</Text>
      <Text style={[s.hint, { color: c.muted }]}>
        In a folder&apos;s allowed models (ai.models, set on the desktop) this is “{ON_DEVICE_ID}/
        {platformModel}”, or “{ON_DEVICE_ID}/*” for any phone&apos;s own model.
      </Text>
      {Platform.OS === "android" ? (
        <Text style={[s.hint, { color: c.faint }]}>
          Android runs it through Google&apos;s AICore and ML Kit, which may send Google usage
          statistics (not your notes).
        </Text>
      ) : null}

      <Text style={[s.section, { color: c.muted }]}>Use</Text>
      <Toggle label="Turned on" value={p.enabled} onChange={(enabled) => set({ enabled })} />
      <Toggle
        label="Use as a fallback"
        hint="Tried, in the order added, when the chosen provider fails. Each note's rules are checked again."
        value={fallback}
        onChange={(on) =>
          update((x) => ({
            ...x,
            fallback: on
              ? x.providers.map((q) => q.id).filter((q) => q === id || x.fallback.includes(q))
              : x.fallback.filter((f) => f !== id),
          }))
        }
      />
      <Pressable
        onPress={() =>
          ask({
            title: `Remove ${p.name}?`,
            message: "The model stays on the phone; AXISNotes just stops using it.",
            confirm: "Remove",
            destructive: true,
            noInput: true,
            onSubmit: async () => {
              update((x) => removeProvider(x, id));
              router.back();
            },
          })
        }
        accessibilityRole="button"
        style={{ marginTop: 18 }}
      >
        <Text style={[s.label, { color: c.danger }]}>Remove this provider</Text>
      </Pressable>
      {element}
    </ScrollView>
  );
}

function Row(props: { label: string; detail?: string; onPress: () => void; accent?: boolean }) {
  const c = usePalette();
  return (
    <Pressable
      onPress={props.onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        s.card,
        { backgroundColor: pressed ? c.raised : c.surface, borderColor: c.border },
      ]}
    >
      <Text style={[s.label, { color: props.accent ? c.accent : c.text }]}>{props.label}</Text>
      {props.detail ? <Text style={[s.hint, { color: c.muted }]}>{props.detail}</Text> : null}
    </Pressable>
  );
}

function Field(props: {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (v: string) => void;
  keyboard?: "url";
}) {
  const c = usePalette();
  const [text, setText] = useState(props.value);
  return (
    <View style={{ gap: 4 }}>
      <Text style={[s.section, { color: c.muted, marginTop: 4 }]}>{props.label}</Text>
      <TextInput
        value={text}
        onChangeText={setText}
        onEndEditing={() => props.onChange(text)}
        onBlur={() => props.onChange(text)}
        placeholder={props.placeholder}
        placeholderTextColor={c.faint}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={props.keyboard === "url" ? "url" : "default"}
        style={[s.input, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]}
        accessibilityLabel={props.label}
      />
    </View>
  );
}

function Toggle(props: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  const c = usePalette();
  return (
    <View style={[s.card, s.switchRow, { backgroundColor: c.surface, borderColor: c.border }]}>
      <View style={s.fill}>
        <Text style={[s.label, { color: c.text }]}>{props.label}</Text>
        {props.hint ? <Text style={[s.hint, { color: c.muted }]}>{props.hint}</Text> : null}
      </View>
      <Switch value={props.value} onValueChange={props.onChange} accessibilityLabel={props.label} />
    </View>
  );
}

export function Button(props: { label: string; onPress: () => void; disabled?: boolean }) {
  const c = usePalette();
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!props.disabled }}
      style={({ pressed }) => [
        s.button,
        { backgroundColor: c.accent, opacity: props.disabled ? 0.45 : pressed ? 0.8 : 1 },
      ]}
    >
      <Text style={{ color: c.accentText, fontWeight: "600", fontSize: 15 }}>{props.label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  body: { padding: 18, gap: 10, paddingBottom: 48 },
  fill: { flex: 1 },
  section: {
    fontSize: 13,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginTop: 12,
  },
  card: { borderWidth: 1, borderRadius: 10, padding: 14, gap: 4 },
  banner: { padding: 12, borderRadius: 8 },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  label: { fontSize: 16, fontWeight: "600" },
  hint: { fontSize: 14, lineHeight: 20 },
  logLine: { fontSize: 12, lineHeight: 18 },
  inline: { flexDirection: "row", alignItems: "center", gap: 8 },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  button: { borderRadius: 8, paddingHorizontal: 14, paddingVertical: 11 },
  model: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 6 },
});
