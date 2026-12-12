import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

type Entry = {
  id: string;
  title: string;
  body: string;
  entryDate: string;
  createdAt: string;
  updatedAt: string;
  isDemo?: boolean;
  sourceUrl?: string;
  images?: Array<{ id: string; url: string; alt: string }>;
};
type GraphInsight = {
  topic?: string;
  mood?: string;
  entries: number;
  examples: string[];
};
type GraphData = {
  entries: Array<{
    id: string;
    title: string;
    entryDate: string;
    sourceUrl?: string;
  }>;
  topics: Array<{ entryId: string; name: string }>;
  moods: Array<{ entryId: string; name: string }>;
  similarities: Array<{
    sourceId: string;
    targetId: string;
    score: number;
    model: string;
    runId: string;
  }>;
  semanticClusters: Array<{
    id: string;
    label: string;
    entryIds: string[];
    runId: string;
    model: string;
  }>;
};

function normalizeGraphData(value: Partial<GraphData> | null | undefined): GraphData {
  return {
    entries: Array.isArray(value?.entries) ? value.entries : [],
    topics: Array.isArray(value?.topics) ? value.topics : [],
    moods: Array.isArray(value?.moods) ? value.moods : [],
    similarities: Array.isArray(value?.similarities) ? value.similarities : [],
    semanticClusters: Array.isArray(value?.semanticClusters)
      ? value.semanticClusters.map((cluster) => ({
          ...cluster,
          entryIds: Array.isArray(cluster.entryIds) ? cluster.entryIds : [],
        }))
      : [],
  };
}
type SpeechPipeline = (
  audio: Float32Array,
  options?: { sampling_rate?: number },
) => Promise<{ text: string }>;
type SpeechProgress = { status: string; progress?: number; file?: string };
type DictationState = "unconfigured" | "loading" | "ready" | "error";

const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

const prettyDate = (
  date: string,
  options: Intl.DateTimeFormatOptions = {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  },
) =>
  new Intl.DateTimeFormat(undefined, options).format(
    new Date(`${date}T12:00:00`),
  );

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(payload.error ?? "Something went wrong.");
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

function Icon({
  name,
}: {
  name:
    | "leaf"
    | "search"
    | "plus"
    | "arrow"
    | "lock"
    | "trash"
    | "book"
    | "edit"
    | "mic"
    | "refresh";
}) {
  const paths = {
    leaf: (
      <>
        <path d="M20.5 3.5C12 3.5 5 6.7 5 13.2a5.3 5.3 0 0 0 5.3 5.3C16.8 18.5 20.5 11 20.5 3.5Z" />
        <path d="M3.5 21c2.8-5.3 6.2-8.5 11-11" />
      </>
    ),
    search: (
      <>
        <circle cx="10.8" cy="10.8" r="6.8" />
        <path d="m16 16 4.5 4.5" />
      </>
    ),
    plus: (
      <>
        <path d="M12 5v14M5 12h14" />
      </>
    ),
    arrow: (
      <>
        <path d="M5 12h14M13 6l6 6-6 6" />
      </>
    ),
    lock: (
      <>
        <rect x="5" y="10" width="14" height="11" rx="2" />
        <path d="M8 10V7a4 4 0 1 1 8 0v3M12 14v3" />
      </>
    ),
    trash: (
      <>
        <path d="M4 7h16M10 11v6M14 11v6M5.5 7l1 14h11l1-14M9 7V4h6v3" />
      </>
    ),
    book: (
      <>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22z" />
        <path d="M4 5.5v14A2.5 2.5 0 0 1 6.5 17H20" />
      </>
    ),
    edit: (
      <>
        <path d="m14 5 5 5M4 20l4.3-.9L19 8.4a2.1 2.1 0 0 0-3-3L5.3 16.1 4 20z" />
        <path d="M12 20h8" />
      </>
    ),
    mic: (
      <>
        <rect x="9" y="2.5" width="6" height="12" rx="3" />
        <path d="M5.5 11.5v1a6.5 6.5 0 0 0 13 0v-1M12 19v3M8.5 22h7" />
      </>
    ),
    refresh: (
      <>
        <path d="M20 7v5h-5" />
        <path d="M20 12a8 8 0 1 0 2.1 5.3M20 7l-3.1-3.1" />
      </>
    ),
  };
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

function JournalApp({
  username,
  onLogout,
}: {
  username: string;
  onLogout: () => void;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [topicInsights, setTopicInsights] = useState<GraphInsight[]>([]);
  const [moodInsights, setMoodInsights] = useState<GraphInsight[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [entryDate, setEntryDate] = useState(today());
  const [topics, setTopics] = useState("");
  const [mood, setMood] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<
    "loading" | "ready" | "saving" | "error"
  >("loading");
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [section, setSection] = useState<"journal" | "pages" | "graph">(
    "journal",
  );
  const [graph, setGraph] = useState<GraphData>({
    entries: [],
    topics: [],
    moods: [],
    similarities: [],
    semanticClusters: [],
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [editDate, setEditDate] = useState(today());
  const [editTopics, setEditTopics] = useState("");
  const [editMood, setEditMood] = useState("");
  const [listening, setListening] = useState(false);
  const [speechMessage, setSpeechMessage] = useState("");
  const [dictationModel, setDictationModel] = useState(
    () => localStorage.getItem("stillnote-dictation-model") ?? "",
  );
  const [modelInput, setModelInput] = useState(
    () => localStorage.getItem("stillnote-dictation-model") ?? "",
  );
  const [dictationState, setDictationState] = useState<DictationState>(() =>
    localStorage.getItem("stillnote-dictation-model")
      ? "loading"
      : "unconfigured",
  );
  const [modelProgress, setModelProgress] = useState("");
  const [showDictationSettings, setShowDictationSettings] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const pipelineRef = useRef<SpeechPipeline | null>(null);

  const loadSpeechModel = async (modelId: string) => {
    const safeModelId = modelId.trim();
    if (!safeModelId || !/^[\w.-]+\/[\w.-]+$/.test(safeModelId)) {
      setDictationState("error");
      setSpeechMessage(
        "Enter a Hugging Face model ID in the format owner/model-name.",
      );
      return;
    }
    pipelineRef.current = null;
    setDictationState("loading");
    setModelProgress("Preparing model…");
    setSpeechMessage("");
    try {
      const { pipeline } = await import("@huggingface/transformers");
      const speechPipeline = (await pipeline(
        "automatic-speech-recognition",
        safeModelId,
        {
          progress_callback: (progress: SpeechProgress) => {
            if (
              progress.status === "download" ||
              progress.status === "progress"
            ) {
              const percent =
                typeof progress.progress === "number"
                  ? ` ${Math.round(progress.progress)}%`
                  : "";
              setModelProgress(
                `Downloading ${progress.file ?? "model files"}${percent}`,
              );
            } else if (progress.status === "ready")
              setModelProgress("Finishing model setup…");
          },
        },
      )) as SpeechPipeline;
      pipelineRef.current = speechPipeline;
      setDictationModel(safeModelId);
      setModelInput(safeModelId);
      localStorage.setItem("stillnote-dictation-model", safeModelId);
      setDictationState("ready");
      setModelProgress("Model ready on this device.");
      setSpeechMessage("");
    } catch (error) {
      setDictationState("error");
      setModelProgress("");
      const details =
        error instanceof Error ? error.message : "Unknown model loading error.";
      setSpeechMessage(
        `Could not load “${safeModelId}”. Choose a public Transformers.js compatible ASR model with ONNX weights. ${details}`,
      );
    }
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      const [nextEntries, nextTopics, nextMoods, graphResponse] = await Promise.all(
        [
          request<Entry[]>("/api/entries"),
          request<GraphInsight[]>("/api/insights/topics"),
          request<GraphInsight[]>("/api/insights/moods"),
          request<Partial<GraphData>>("/api/graph"),
        ],
      );
      const nextGraph = normalizeGraphData(graphResponse);
      setEntries(nextEntries);
      setTopicInsights(nextTopics);
      setMoodInsights(nextMoods);
      setGraph(nextGraph);
      setStatus("ready");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not reach the local journal.",
      );
      setStatus("error");
    } finally {
      setRefreshing(false);
    }
  };

  const loadGraph = async () => {
    const graphResponse = await request<Partial<GraphData>>("/api/graph");
    const nextGraph = normalizeGraphData(graphResponse);
    setGraph(nextGraph);
    return nextGraph;
  };

  const refreshGraphClusters = async () => {
    await request<{ clusters: number; links: number }>("/api/graph/refresh", {
      method: "POST",
    });
    return loadGraph();
  };

  const rejectGraphLink = async (sourceId: string, targetId: string) => {
    await request<void>("/api/graph/feedback", {
      method: "POST",
      body: JSON.stringify({ sourceId, targetId, decision: "reject" }),
    });
    return loadGraph();
  };

  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    const events = new EventSource("/api/events");
    events.addEventListener("journal-updated", () => {
      void refresh();
    });
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      events.close();
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, []);
  useEffect(() => {
    const savedModel = localStorage.getItem("stillnote-dictation-model");
    if (savedModel) void loadSpeechModel(savedModel);
  }, []);
  useEffect(
    () => () => {
      recorderRef.current?.stream.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  const filteredEntries = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const sectionEntries = entries.filter((entry) =>
      section === "pages" ? Boolean(entry.sourceUrl) : !entry.sourceUrl,
    );
    if (!query) return sectionEntries;
    return sectionEntries.filter((entry) =>
      `${entry.title} ${entry.body} ${entry.sourceUrl ?? ""}`
        .toLocaleLowerCase()
        .includes(query),
    );
  }, [entries, search, section]);

  const wordCount = body.trim() ? body.trim().split(/\s+/).length : 0;
  const beginEdit = (entry: Entry) => {
    setSelectedId(entry.id);
    setEditingId(entry.id);
    setEditTitle(entry.title);
    setEditBody(entry.body);
    setEditDate(entry.entryDate);
    setEditTopics(
      graph.topics
        .filter((topic) => topic.entryId === entry.id)
        .map((topic) => topic.name)
        .join(", "),
    );
    setEditMood(
      graph.moods.find((mood) => mood.entryId === entry.id)?.name ?? "",
    );
  };
  const saveEdit = async (id: string) => {
    try {
      const updated = await request<Entry>(
        `/api/entries/${encodeURIComponent(id)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            title: editTitle,
            body: editBody,
            entryDate: editDate,
            topics: editTopics
              .split(",")
              .map((topic) => topic.trim())
              .filter(Boolean),
            mood: editMood,
          }),
        },
      );
      setEntries((current) =>
        current.map((entry) =>
          entry.id === id
            ? { ...entry, ...updated, images: entry.images }
            : entry,
        ),
      );
      void refresh();
      setEditingId(null);
      setMessage("Changes saved.");
      window.setTimeout(() => setMessage(""), 2500);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not save your changes.",
      );
    }
  };
  const startDictation = () => {
    if (listening) {
      recorderRef.current?.stop();
      return;
    }
    if (dictationState !== "ready" || !pipelineRef.current) {
      setSpeechMessage(
        "Choose and download a speech model before using dictation.",
      );
      return;
    }
    setSpeechMessage("");
    void navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        const recorder = new MediaRecorder(stream);
        recordedChunksRef.current = [];
        recorderRef.current = recorder;
        recorder.ondataavailable = (event) => {
          if (event.data.size) recordedChunksRef.current.push(event.data);
        };
        recorder.onerror = () => {
          stream.getTracks().forEach((track) => track.stop());
          setListening(false);
          setSpeechMessage(
            "Could not record audio. Check microphone permissions and try again.",
          );
        };
        recorder.onstop = () => {
          stream.getTracks().forEach((track) => track.stop());
          setListening(false);
          setSpeechMessage("Transcribing on this device…");
          void (async () => {
            try {
              const audioContext = new AudioContext({ sampleRate: 16_000 });
              const decoded = await audioContext.decodeAudioData(
                await new Blob(recordedChunksRef.current).arrayBuffer(),
              );
              const transcript = await pipelineRef.current?.(
                decoded.getChannelData(0),
                { sampling_rate: decoded.sampleRate },
              );
              await audioContext.close();
              if (!transcript?.text.trim()) {
                setSpeechMessage("No speech detected. Try again.");
                return;
              }
              setBody(
                (current) =>
                  `${current.trimEnd()}${current.trim() ? "\n" : ""}${transcript.text.trim()}`,
              );
              setSpeechMessage("Dictation added to your note.");
            } catch (error) {
              setSpeechMessage(
                error instanceof Error
                  ? `Transcription failed: ${error.message}`
                  : "Transcription failed. Try again.",
              );
            }
          })();
        };
        recorder.start();
        setListening(true);
        setSpeechMessage("Listening… Select the mic again when you’re done.");
      })
      .catch((error: unknown) => {
        const denied =
          error instanceof DOMException && error.name === "NotAllowedError";
        setSpeechMessage(
          denied
            ? "Microphone access is blocked. Allow it in your browser site settings."
            : "No microphone is available. Check your audio input and try again.",
        );
      });
  };
  const saveEntry = async () => {
    if (!body.trim()) {
      setMessage("Start with a few words, then save your entry.");
      return;
    }
    setStatus("saving");
    setMessage("");
    try {
      const saved = await request<Entry>("/api/entries", {
        method: "POST",
        body: JSON.stringify({
          title,
          body,
          entryDate,
          topics: topics
            .split(",")
            .map((topic) => topic.trim())
            .filter(Boolean),
          mood,
        }),
      });
      setEntries((current) =>
        [saved, ...current].sort(
          (a, b) =>
            b.entryDate.localeCompare(a.entryDate) ||
            b.createdAt.localeCompare(a.createdAt),
        ),
      );
      void refresh();
      setSelectedId(saved.id);
      setTitle("");
      setBody("");
      setEntryDate(today());
      setTopics("");
      setMood("");
      setStatus("ready");
      setMessage("Saved on this device.");
      window.setTimeout(() => setMessage(""), 3000);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not save your entry.",
      );
      setStatus("error");
    }
  };

  const deleteEntry = async (id: string) => {
    if (!window.confirm("Delete this journal entry? This cannot be undone."))
      return;
    try {
      await request<void>(`/api/entries/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      setEntries((current) => current.filter((entry) => entry.id !== id));
      if (selectedId === id) setSelectedId(null);
      if (editingId === id) setEditingId(null);
      void refresh();
      setMessage("Entry deleted.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not delete this entry.",
      );
    }
  };

  const startNew = () => {
    setSection("journal");
    setSelectedId(null);
    setEditingId(null);
    setTitle("");
    setBody("");
    setEntryDate(today());
    setTopics("");
    setMood("");
    setMessage("");
    setSpeechMessage("");
    document.getElementById("entry-title")?.focus();
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          className="brand"
          href="#"
          aria-label="Stillnote home"
          onClick={(event) => {
            event.preventDefault();
            startNew();
          }}
        >
          <span className="brand-mark">
            <Icon name="leaf" />
          </span>
          <span>stillnote</span>
        </a>
        <div className="sidebar-caption">YOUR SPACE</div>
        <button
          className={`nav-item ${section === "journal" ? "active" : ""}`}
          onClick={startNew}
        >
          <Icon name="book" />
          <span>My journal</span>
          <span className="nav-count">
            {entries.filter((entry) => !entry.sourceUrl).length}
          </span>
        </button>
        <button
          className={`nav-item ${section === "pages" ? "active" : ""}`}
          onClick={() => {
            setSection("pages");
            setSearch("");
            setSelectedId(null);
          }}
        >
          <span aria-hidden="true">↗</span>
          <span>Saved pages</span>
          <span className="nav-count">
            {entries.filter((entry) => Boolean(entry.sourceUrl)).length}
          </span>
        </button>
        <button
          className={`nav-item ${section === "graph" ? "active" : ""}`}
          onClick={() => {
            setSection("graph");
            setSelectedId(null);
          }}
        >
          <span aria-hidden="true">◉</span>
          <span>Graph view</span>
        </button>
        <a
          className="nav-item demo-link"
          href="/demo/"
          target="_blank"
          rel="noreferrer"
        >
          <span aria-hidden="true">✳</span>
          <span>Agentic AI demo</span>
          <span className="nav-count">NEW</span>
        </a>
        <div className="sidebar-bottom">
          <div className="privacy-card">
            <span className="privacy-icon">
              <Icon name="lock" />
            </span>
            <div>
              <strong>Just for you</strong>
              <p>Your words stay on this device.</p>
            </div>
          </div>
          <div className="sidebar-foot">A little space to reflect.</div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            Your space <span>/</span>{" "}
            <strong>
              {section === "pages"
                ? "Saved pages"
                : section === "graph"
                  ? "Graph view"
                  : "Journal"}
            </strong>
          </div>
          <div className="account-controls">
            <span className="local-indicator">
              <span className="local-dot" /> {username} · stored locally
            </span>
            {section !== "graph" && (
              <button
                className="refresh-button"
                onClick={() => void refresh()}
                disabled={refreshing}
                title="Read the latest journal data"
                aria-label="Refresh journal data"
              >
                <Icon name="refresh" />
                <span>{refreshing ? "Refreshing…" : "Refresh"}</span>
              </button>
            )}
            <button className="logout-button" onClick={onLogout}>
              Sign out
            </button>
          </div>
        </header>
        <GraphView
          active={section === "graph"}
          data={graph}
          username={username}
          onRefresh={refreshGraphClusters}
          onRejectLink={rejectGraphLink}
          onOpen={(id) => {
            setSection("journal");
            setSelectedId(id);
          }}
        />
        {section !== "graph" && (
          <div
            className={`workspace ${section === "pages" ? "library-mode" : ""}`}
          >
            {section === "journal" && (
              <section className="writing-column">
                <div className="page-heading">
                  <div className="eyebrow">A MOMENT FOR YOURSELF</div>
                  <h1>
                    Make room
                    <br />
                    <em>for today.</em>
                  </h1>
                  <p className="intro">
                    A quiet place to gather your thoughts, one day at a time.
                  </p>
                </div>
                <div className="composer">
                  <div className="composer-top">
                    <span className="today-label">TODAY'S PAGE</span>
                    <input
                      aria-label="Entry date"
                      type="date"
                      value={entryDate}
                      onChange={(event) => setEntryDate(event.target.value)}
                    />
                  </div>
                  <input
                    id="entry-title"
                    className="title-input"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="Give this moment a title…"
                    maxLength={160}
                  />
                  <div className="dictation-field">
                    <textarea
                      value={body}
                      onChange={(event) => setBody(event.target.value)}
                      placeholder="What’s on your mind? Start anywhere…"
                      rows={8}
                      maxLength={50000}
                    />
                    <button
                      type="button"
                      className={`dictation-button ${listening ? "listening" : ""}`}
                      onClick={startDictation}
                      disabled={dictationState !== "ready" && !listening}
                      aria-label={
                        listening
                          ? "Stop dictation"
                          : dictationState === "ready"
                            ? "Start local dictation"
                            : "Dictation unavailable until a model is installed"
                      }
                      aria-pressed={listening}
                      title={
                        listening
                          ? "Stop and transcribe"
                          : dictationState === "ready"
                            ? "Dictate on this device"
                            : "Download a speech model to enable dictation"
                      }
                    >
                      <Icon name="mic" />
                    </button>
                  </div>
                  <span
                    className="dictation-status"
                    role="status"
                    aria-live="polite"
                  >
                    {speechMessage}
                  </span>
                  <button
                    type="button"
                    className="dictation-setup-link"
                    onClick={() =>
                      setShowDictationSettings((visible) => !visible)
                    }
                  >
                    {dictationModel
                      ? `Voice model: ${dictationModel} · Manage`
                      : "Set up voice dictation"}
                  </button>
                  {showDictationSettings && (
                    <div className="dictation-setup">
                      <div className="dictation-setup-heading">
                        <strong>Local speech model</strong>
                        <span>
                          Downloads from Hugging Face and runs in this browser.
                        </span>
                      </div>
                      <label htmlFor="dictation-model-id">
                        Hugging Face model ID
                      </label>
                      <div className="dictation-model-row">
                        <input
                          id="dictation-model-id"
                          value={modelInput}
                          onChange={(event) =>
                            setModelInput(event.target.value)
                          }
                          placeholder="owner/model-name"
                          autoComplete="off"
                        />
                        <button
                          type="button"
                          onClick={() => void loadSpeechModel(modelInput)}
                          disabled={
                            dictationState === "loading" || !modelInput.trim()
                          }
                        >
                          {dictationState === "loading"
                            ? "Loading…"
                            : dictationModel
                              ? "Download & use"
                              : "Download model"}
                        </button>
                      </div>
                      <p>
                        Use a public automatic speech recognition model with
                        Transformers.js compatible ONNX weights. Model files are
                        stored in this browser’s cache; recordings are processed
                        locally.
                      </p>
                      {modelProgress && (
                        <span
                          className="dictation-model-progress"
                          role="status"
                        >
                          {modelProgress}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="graph-inputs">
                    <input
                      aria-label="Topics"
                      value={topics}
                      onChange={(event) => setTopics(event.target.value)}
                      placeholder="Topics (comma separated, optional)"
                    />
                    <input
                      aria-label="Mood"
                      value={mood}
                      onChange={(event) => setMood(event.target.value)}
                      placeholder="Mood (optional)"
                      maxLength={60}
                    />
                  </div>
                  <div className="composer-footer">
                    <span className="word-count">
                      {wordCount} {wordCount === 1 ? "word" : "words"}
                    </span>
                    <div className="save-actions">
                      <span
                        className={`feedback ${message ? "visible" : ""}`}
                        role="status"
                      >
                        {message}
                      </span>
                      <button
                        className="save-button"
                        onClick={saveEntry}
                        disabled={status === "saving"}
                      >
                        {status === "saving" ? "Saving…" : "Save entry"}
                        <Icon name="arrow" />
                      </button>
                    </div>
                  </div>
                </div>
                <div className="gentle-note">
                  <span className="note-sparkle">✳</span> You don’t have to have
                  it all figured out to begin.
                </div>
              </section>
            )}

            <aside className="entries-column">
              <div className="entries-heading">
                <div>
                  <div className="eyebrow">
                    {section === "pages"
                      ? "FROM YOUR BROWSER"
                      : "YOUR STORY, SO FAR"}
                  </div>
                  <h2>
                    {section === "pages" ? "Saved pages" : "Past entries"}
                    <span className="entry-total">
                      {
                        entries.filter((entry) =>
                          section === "pages"
                            ? Boolean(entry.sourceUrl)
                            : !entry.sourceUrl,
                        ).length
                      }
                    </span>
                  </h2>
                </div>
                {section === "journal" && (
                  <button
                    className="new-button"
                    onClick={startNew}
                    aria-label="Start a new entry"
                  >
                    <Icon name="plus" />
                  </button>
                )}
              </div>
              <label className="search-box">
                <Icon name="search" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={
                    section === "pages"
                      ? "Find a saved page…"
                      : "Find a thought…"
                  }
                  aria-label={
                    section === "pages"
                      ? "Search saved pages"
                      : "Search entries"
                  }
                />
                <kbd>⌘ K</kbd>
              </label>
              {section === "journal" &&
                (topicInsights.length > 0 || moodInsights.length > 0) && (
                  <section
                    className="graph-insights"
                    aria-label="Graph insights"
                  >
                    <div className="eyebrow">CONNECTED CONTEXT</div>
                    <div className="insight-groups">
                      <div>
                        <h3>Topics</h3>
                        {topicInsights.slice(0, 3).map((item) => (
                          <div className="insight-row" key={item.topic}>
                            <span>{item.topic}</span>
                            <span>{item.entries}</span>
                          </div>
                        ))}
                      </div>
                      <div>
                        <h3>Moods</h3>
                        {moodInsights.slice(0, 3).map((item) => (
                          <div className="insight-row" key={item.mood}>
                            <span>{item.mood}</span>
                            <span>{item.entries}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </section>
                )}
              <div className="entries-list">
                {status === "loading" && (
                  <div className="list-message">Opening your journal…</div>
                )}
                {status === "error" && (
                  <div className="list-message error-message">
                    {message}
                    <button onClick={() => void refresh()}>Try again</button>
                  </div>
                )}
                {status !== "loading" &&
                  status !== "error" &&
                  filteredEntries.length === 0 && (
                    <div className="empty-state">
                      <div className="empty-illustration">
                        <span className="sun-dot" />
                        <span className="hill hill-back" />
                        <span className="hill hill-front" />
                        <span className="tiny-flower">✳</span>
                      </div>
                      <h3>
                        {search
                          ? "Nothing found just yet."
                          : section === "pages"
                            ? "No saved pages yet."
                            : "Your pages start here."}
                      </h3>
                      <p>
                        {search
                          ? "Try another word or phrase."
                          : section === "pages"
                            ? "Use the Stillnote browser extension on a web page to save its text and selected images here."
                            : "Every entry is a small way of showing up for yourself."}
                      </p>
                      {!search && section === "journal" && (
                        <button className="text-action" onClick={startNew}>
                          Write your first entry <Icon name="arrow" />
                        </button>
                      )}
                    </div>
                  )}
                {filteredEntries.map((entry) => (
                  <article
                    className={`entry-card ${entry.sourceUrl ? "browser-entry" : ""} ${selectedId === entry.id ? "selected" : ""}`}
                    key={entry.id}
                    onClick={() => {
                      if (editingId && editingId !== entry.id)
                        setEditingId(null);
                      setSelectedId(entry.id);
                    }}
                  >
                    <div className="entry-meta">
                      <span>
                        {entry.sourceUrl
                          ? entry.isDemo
                            ? "DEMO SOURCE NOTE · "
                            : "SAVED FROM BROWSER · "
                          : ""}
                        {prettyDate(entry.entryDate, {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                        {entry.isDemo && (
                          <span
                            style={{
                              marginLeft: 7,
                              color: "#9c895c",
                              fontSize: 8,
                              fontWeight: 700,
                              letterSpacing: ".8px",
                            }}
                          >
                            DEMO
                          </span>
                        )}
                      </span>
                      <div className="entry-actions">
                        {selectedId === entry.id && editingId !== entry.id && (
                          <button
                            className="edit-entry"
                            aria-label={`Edit ${entry.title || "journal entry"}`}
                            title="Edit entry"
                            onClick={(event) => {
                              event.stopPropagation();
                              beginEdit(entry);
                            }}
                          >
                            <Icon name="edit" />
                            <span>Edit</span>
                          </button>
                        )}
                        <button
                          className="delete-entry"
                          aria-label={`Delete ${entry.title || "journal entry"}`}
                          title="Delete entry"
                          onClick={(event) => {
                            event.stopPropagation();
                            void deleteEntry(entry.id);
                          }}
                        >
                          <Icon name="trash" />
                        </button>
                      </div>
                    </div>
                    {editingId === entry.id ? (
                      <div
                        className="entry-editor"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <input
                          className="entry-edit-title"
                          value={editTitle}
                          onChange={(event) => setEditTitle(event.target.value)}
                          maxLength={160}
                          aria-label="Edit title"
                        />
                        <input
                          className="entry-edit-date"
                          type="date"
                          value={editDate}
                          onChange={(event) => setEditDate(event.target.value)}
                          aria-label="Edit date"
                        />
                        <input
                          value={editTopics}
                          onChange={(event) =>
                            setEditTopics(event.target.value)
                          }
                          maxLength={600}
                          placeholder="Topics (comma separated)"
                          aria-label="Edit connected topics"
                        />
                        <input
                          value={editMood}
                          onChange={(event) => setEditMood(event.target.value)}
                          maxLength={60}
                          placeholder="Mood"
                          aria-label="Edit connected mood"
                        />
                        <textarea
                          value={editBody}
                          onChange={(event) => setEditBody(event.target.value)}
                          rows={8}
                          maxLength={50000}
                          aria-label="Edit entry text"
                        />
                        <div className="entry-edit-actions">
                          <button
                            onClick={() => void saveEdit(entry.id)}
                            disabled={!editBody.trim()}
                          >
                            Save changes
                          </button>
                          <button onClick={() => setEditingId(null)}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <h3>
                          {entry.title ||
                            prettyDate(entry.entryDate, {
                              weekday: "long",
                              month: "long",
                              day: "numeric",
                            })}
                        </h3>
                        <p>{entry.body}</p>
                        {entry.sourceUrl && (
                          <a
                            href={entry.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(event) => event.stopPropagation()}
                            style={{
                              display: "inline-block",
                              marginTop: 9,
                              color: "#718a70",
                              fontSize: 10,
                              textDecoration: "none",
                            }}
                          >
                            Open saved page ↗
                          </a>
                        )}
                        {entry.images && entry.images.length > 0 && (
                          <div
                            aria-label="Saved page images"
                            style={{
                              display: "flex",
                              flexWrap: "wrap",
                              gap: 7,
                              marginTop: 10,
                            }}
                          >
                            {entry.images.map((image) => (
                              <a
                                key={image.id}
                                href={image.url}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(event) => event.stopPropagation()}
                                title={image.alt || "Open saved image"}
                              >
                                <img
                                  src={image.url}
                                  alt={image.alt || "Saved page image"}
                                  loading="lazy"
                                  style={{
                                    display: "block",
                                    width: 76,
                                    height: 58,
                                    objectFit: "cover",
                                    borderRadius: 5,
                                  }}
                                />
                              </a>
                            ))}
                          </div>
                        )}
                        {section === "journal" && (
                          <div className="entry-read">
                            Read entry <Icon name="arrow" />
                          </div>
                        )}
                      </>
                    )}
                  </article>
                ))}
              </div>
              <div className="entries-foot">
                <Icon name="lock" /> Your journal is private and stored on this
                device.
              </div>
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}

type GraphNode = {
  id: string;
  label: string;
  type: "entry" | "topic" | "mood" | "cluster";
  degree: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  fixed?: boolean;
};
type GraphEdge = {
  source: string;
  target: string;
  kind: "topic" | "mood" | "similarity" | "membership";
  score?: number;
};

function GraphView({
  data,
  onOpen,
  active,
  username,
  onRefresh,
  onRejectLink,
}: {
  data: GraphData;
  onOpen: (id: string) => void;
  active: boolean;
  username: string;
  onRefresh: () => Promise<GraphData>;
  onRejectLink: (sourceId: string, targetId: string) => Promise<GraphData>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const surfaceRef = useRef<HTMLElement>(null);
  const renderRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<{ nodes: GraphNode[]; edges: GraphEdge[] }>({
    nodes: [],
    edges: [],
  });
  const wakeRef = useRef<() => void>(() => {});
  const displayState = useRef({
    query: "",
    kind: "all" as "all" | "entry" | "topic" | "mood",
    selected: null as string | null,
    hovered: null as string | null,
    cluster: null as string | null,
    visibleClusters: new Set<string>(),
  });
  const camera = useRef({ x: 0, y: 0, zoom: 1 });
  const drag = useRef<{
    kind: "node" | "pan";
    id?: string;
    sx: number;
    sy: number;
    moved: boolean;
  } | null>(null);
  const pointer = useRef({ x: -1000, y: -1000 });
  const frame = useRef(0);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | "entry" | "topic" | "mood">("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [clusterFocus, setClusterFocus] = useState<string | null>(null);
  const clusterPreferenceKey = `stillnote-visible-clusters:${username}`;
  const [visibleClusterIds, setVisibleClusterIds] = useState<string[] | null>(
    () => {
      try {
        const saved: unknown = JSON.parse(
          localStorage.getItem(clusterPreferenceKey) ?? "null",
        );
        return Array.isArray(saved) &&
          saved.every((item) => typeof item === "string")
          ? saved
          : null;
      } catch {
        return null;
      }
    },
  );
  const [zoomLabel, setZoomLabel] = useState(100);
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    localStorage.getItem("stillnote-graph-theme") === "dark" ? "dark" : "light",
  );
  const [fullscreen, setFullscreen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [graphMessage, setGraphMessage] = useState("");
  const topics = useMemo(
    () => [...new Set(data.topics.map((item) => item.name))].sort(),
    [data.topics],
  );
  const moods = useMemo(
    () => [...new Set(data.moods.map((item) => item.name))].sort(),
    [data.moods],
  );
  const nodes = useMemo(() => {
    const byId = new Map<string, GraphNode>();
    const add = (node: Omit<GraphNode, "degree" | "x" | "y" | "vx" | "vy">) => {
      const hash = [...node.id].reduce(
        (value, char) => (value * 31 + char.charCodeAt(0)) >>> 0,
        7,
      );
      const angle = (hash % 6283) / 1000;
      const radius = 70 + (hash % 140);
      byId.set(node.id, {
        ...node,
        degree: 0,
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
      });
    };
    data.entries.forEach((entry) =>
      add({
        id: entry.id,
        label:
          entry.title ||
          prettyDate(entry.entryDate, { month: "short", day: "numeric" }),
        type: "entry",
      }),
    );
    topics.forEach((name) =>
      add({ id: `topic:${name}`, label: name, type: "topic" }),
    );
    moods.forEach((name) =>
      add({ id: `mood:${name}`, label: name, type: "mood" }),
    );
    data.semanticClusters.forEach((cluster) =>
      add({
        id: `cluster:${cluster.id}`,
        label: cluster.label,
        type: "cluster",
      }),
    );
    const edges = [
      ...data.topics.map((item) => ({
        kind: "topic" as const,
        source: item.entryId,
        target: `topic:${item.name}`,
      })),
      ...data.moods.map((item) => ({
        kind: "mood" as const,
        source: item.entryId,
        target: `mood:${item.name}`,
      })),
      ...data.similarities.map((item) => ({
        kind: "similarity" as const,
        source: item.sourceId,
        target: item.targetId,
        score: item.score,
      })),
      ...data.semanticClusters.flatMap((cluster) =>
        cluster.entryIds.map((entryId) => ({
          kind: "membership" as const,
          source: entryId,
          target: `cluster:${cluster.id}`,
        })),
      ),
    ];
    edges.forEach(({ source, target }) => {
      const a = byId.get(source);
      const b = byId.get(target);
      if (a && b) {
        a.degree++;
        b.degree++;
      }
    });
    return { nodes: [...byId.values()], edges };
  }, [
    data.entries,
    data.topics,
    data.moods,
    data.similarities,
    data.semanticClusters,
    topics,
    moods,
  ]);
  const clusters = useMemo(() => {
    const topicCounts = new Map<string, number>();
    const topicsByEntry = new Map<string, string[]>();
    data.topics.forEach(({ entryId, name }) => {
      topicCounts.set(name, (topicCounts.get(name) ?? 0) + 1);
      topicsByEntry.set(entryId, [...(topicsByEntry.get(entryId) ?? []), name]);
    });
    const entriesByTopic = new Map<string, string[]>();
    topicsByEntry.forEach((names, entryId) => {
      const primary = [...names].sort(
        (a, b) =>
          (topicCounts.get(b) ?? 0) - (topicCounts.get(a) ?? 0) ||
          a.localeCompare(b),
      )[0];
      if (primary)
        entriesByTopic.set(primary, [
          ...(entriesByTopic.get(primary) ?? []),
          entryId,
        ]);
    });
    const colors = [
      "#7d9d78",
      "#c19c57",
      "#9582b8",
      "#6e9a9d",
      "#c47e68",
      "#8e9b65",
    ];
    const topicClusters = [...entriesByTopic.entries()]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(([name, entryIds], index) => {
        const topicId = `topic:${name}`;
        return {
          id: topicId,
          label: name,
          topicId,
          entryIds,
          memberIds: new Set([topicId, ...entryIds]),
          color: colors[index % colors.length],
        };
      });
    const semanticColors = [
      "#58a99c",
      "#cf8d70",
      "#7b9cc9",
      "#b886b7",
      "#96a755",
      "#d2a74c",
    ];
    const semantic = data.semanticClusters.map((cluster, index) => {
      const clusterId = `cluster:${cluster.id}`;
      return {
        id: clusterId,
        label: cluster.label,
        topicId: clusterId,
        entryIds: cluster.entryIds,
        memberIds: new Set([clusterId, ...cluster.entryIds]),
        color: semanticColors[index % semanticColors.length],
      };
    });
    return [...topicClusters, ...semantic];
  }, [data.topics, data.semanticClusters]);
  const defaultVisibleClusters = clusters
    .slice(0, 4)
    .map((cluster) => cluster.id);
  const visibleClusterSet = new Set(
    visibleClusterIds ?? defaultVisibleClusters,
  );
  useEffect(() => {
    if (visibleClusterIds === null && clusters.length)
      setVisibleClusterIds(clusters.slice(0, 4).map((cluster) => cluster.id));
  }, [clusters, visibleClusterIds]);
  useEffect(() => {
    if (visibleClusterIds !== null)
      localStorage.setItem(
        clusterPreferenceKey,
        JSON.stringify(visibleClusterIds),
      );
  }, [clusterPreferenceKey, visibleClusterIds]);
  graphRef.current = nodes;
  displayState.current = {
    query,
    kind,
    selected,
    hovered,
    cluster: clusterFocus,
    visibleClusters: visibleClusterSet,
  };
  const nodeCount = nodes.nodes.length;
  const selectedNode = nodes.nodes.find(
    (node) => node.id === (selected ?? hovered),
  );
  const byId = useMemo(
    () => new Map(nodes.nodes.map((node) => [node.id, node])),
    [nodes],
  );
  const related = selectedNode
    ? nodes.edges
        .filter(
          (edge) =>
            edge.source === selectedNode.id || edge.target === selectedNode.id,
        )
        .map(
          (edge) =>
            byId.get(
              edge.source === selectedNode.id ? edge.target : edge.source,
            )?.label,
        )
        .filter((value): value is string => Boolean(value))
    : [];

  useEffect(() => {
    localStorage.setItem("stillnote-graph-theme", theme);
    const canvas = canvasRef.current;
    const surface = renderRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !surface || !context) return;
    let width = 0;
    let height = 0;
    let running = true;
    let redraw = () => {};
    const resize = () => {
      const rect = surface.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (camera.current.x === 0 && camera.current.y === 0) {
        camera.current.x = width / 2;
        camera.current.y = height / 2;
      }
    };
    const observer = new ResizeObserver(() => {
      resize();
      redraw();
    });
    observer.observe(surface);
    resize();
    const palette =
      theme === "dark"
        ? {
            bg: "#101712",
            grid: "rgba(204,222,204,.07)",
            edge: "rgba(165,190,169,.25)",
            text: "#aebdaf",
            muted: "#66766b",
            entry: "#b8d5b1",
            topic: "#e4bd76",
            mood: "#b7a3df",
            cluster: "#70c6b5",
            halo: "rgba(131,171,126,.08)",
            select: "#f4f3df",
          }
        : {
            bg: "#f8faf6",
            grid: "rgba(86,112,86,.10)",
            edge: "rgba(101,132,103,.25)",
            text: "#435447",
            muted: "#8a978b",
            entry: "#5d8664",
            topic: "#b18a48",
            mood: "#8873ad",
            cluster: "#318f80",
            halo: "rgba(93,134,100,.07)",
            select: "#283c2b",
          };
    const tick = () => {
      const { nodes: items, edges } = graphRef.current;
      const cam = camera.current;
      const {
        query: currentQuery,
        kind: currentKind,
        selected: currentSelected,
        hovered: currentHovered,
        cluster: currentCluster,
      } = displayState.current;
      const q = currentQuery.trim().toLocaleLowerCase();
      const matches = new Set(
        items
          .filter((node) => node.label.toLocaleLowerCase().includes(q))
          .map((node) => node.id),
      );
      const relatedMatches = new Set(matches);
      if (q)
        edges.forEach((edge) => {
          if (matches.has(edge.source)) relatedMatches.add(edge.target);
          if (matches.has(edge.target)) relatedMatches.add(edge.source);
        });
      const visible = (node: GraphNode) =>
        (currentKind === "all" || node.type === currentKind) &&
        (!q || relatedMatches.has(node.id));
      const activeCluster = clusters.find(
        (cluster) => cluster.id === currentCluster,
      );
      const currentVisibleClusters = displayState.current.visibleClusters;
      // A local spatial grid keeps repulsion near-linear for larger journals.
      const cellSize = 135;
      const buckets = new Map<string, GraphNode[]>();
      items.forEach((node) => {
        const key = `${Math.floor(node.x / cellSize)},${Math.floor(node.y / cellSize)}`;
        const bucket = buckets.get(key);
        if (bucket) bucket.push(node);
        else buckets.set(key, [node]);
      });
      items.forEach((node) => {
        if (node.fixed) return;
        const gx = Math.floor(node.x / cellSize),
          gy = Math.floor(node.y / cellSize);
        for (let ox = -1; ox <= 1; ox++)
          for (let oy = -1; oy <= 1; oy++)
            for (const other of buckets.get(`${gx + ox},${gy + oy}`) ?? []) {
              if (other === node || other.id < node.id) continue;
              const dx = node.x - other.x,
                dy = node.y - other.y;
              const d2 = dx * dx + dy * dy + 0.01;
              if (d2 < 135 * 135) {
                const force = 4100 / d2;
                const inverse = 1 / Math.sqrt(d2);
                node.vx += dx * inverse * force;
                node.vy += dy * inverse * force;
                other.vx -= dx * inverse * force;
                other.vy -= dy * inverse * force;
              }
            }
      });
      edges.forEach((edge) => {
        const a = byId.get(edge.source),
          b = byId.get(edge.target);
        if (!a || !b) return;
        const dx = b.x - a.x,
          dy = b.y - a.y,
          distance = Math.sqrt(dx * dx + dy * dy) || 1;
        const force = (distance - 105) * 0.012;
        if (!a.fixed) {
          a.vx += (dx / distance) * force;
          a.vy += (dy / distance) * force;
        }
        if (!b.fixed) {
          b.vx -= (dx / distance) * force;
          b.vy -= (dy / distance) * force;
        }
      });
      context.clearRect(0, 0, width, height);
      context.fillStyle = palette.bg;
      context.fillRect(0, 0, width, height);
      context.save();
      context.beginPath();
      context.rect(0, 0, width, height);
      context.clip();
      context.translate(cam.x, cam.y);
      context.scale(cam.zoom, cam.zoom);
      const left = -cam.x / cam.zoom,
        top = -cam.y / cam.zoom;
      context.fillStyle = palette.grid;
      const gridStep = 36;
      for (
        let x = Math.floor(left / gridStep) * gridStep;
        x < left + width / cam.zoom + gridStep;
        x += gridStep
      )
        for (
          let y = Math.floor(top / gridStep) * gridStep;
          y < top + height / cam.zoom + gridStep;
          y += gridStep
        ) {
          context.beginPath();
          context.arc(x, y, 1 / cam.zoom, 0, Math.PI * 2);
          context.fill();
        }
      clusters.forEach((cluster) => {
        if (!currentVisibleClusters.has(cluster.id)) return;
        const members = [...cluster.memberIds]
          .map((id) => byId.get(id))
          .filter((node): node is GraphNode => Boolean(node));
        if (!members.length) return;
        const cx =
          members.reduce((sum, node) => sum + node.x, 0) / members.length;
        const cy =
          members.reduce((sum, node) => sum + node.y, 0) / members.length;
        const radius = Math.max(
          72,
          ...members.map((node) => Math.hypot(node.x - cx, node.y - cy) + 42),
        );
        const focused = currentCluster === cluster.id;
        const muted = currentCluster && !focused;
        context.globalAlpha = muted ? 0.035 : focused ? 0.22 : 0.09;
        const gradient = context.createRadialGradient(
          cx,
          cy,
          radius * 0.15,
          cx,
          cy,
          radius,
        );
        gradient.addColorStop(0, cluster.color);
        gradient.addColorStop(1, `${cluster.color}00`);
        context.fillStyle = gradient;
        context.beginPath();
        context.arc(cx, cy, radius, 0, Math.PI * 2);
        context.fill();
        context.globalAlpha = muted ? 0.1 : focused ? 0.78 : 0.28;
        context.strokeStyle = cluster.color;
        context.lineWidth = (focused ? 1.7 : 1) / cam.zoom;
        context.setLineDash([5 / cam.zoom, 6 / cam.zoom]);
        context.beginPath();
        context.arc(cx, cy, radius, 0, Math.PI * 2);
        context.stroke();
        context.setLineDash([]);
        context.globalAlpha = muted ? 0.12 : focused ? 1 : 0.7;
        context.font = `600 ${10 / cam.zoom}px system-ui, sans-serif`;
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.fillStyle = cluster.color;
        context.fillText(
          `${cluster.label.toLocaleUpperCase()}  ·  ${cluster.entryIds.length}`,
          cx,
          cy - radius + 16 / cam.zoom,
        );
      });
      context.globalAlpha = 1;
      edges.forEach((edge) => {
        const a = byId.get(edge.source),
          b = byId.get(edge.target);
        if (!a || !b || !visible(a) || !visible(b)) return;
        const focused =
          currentSelected === a.id ||
          currentSelected === b.id ||
          currentHovered === a.id ||
          currentHovered === b.id;
        context.strokeStyle =
          edge.kind === "similarity"
            ? theme === "dark"
              ? "rgba(102,207,187,.68)"
              : "rgba(43,142,125,.65)"
            : focused
              ? palette.text
              : palette.edge;
        context.lineWidth =
          (focused ? 1.8 : edge.kind === "similarity" ? 1.35 : 1) / cam.zoom;
        context.setLineDash(
          edge.kind === "membership" ? [2 / cam.zoom, 4 / cam.zoom] : [],
        );
        const outsideCluster =
          currentCluster &&
          !activeCluster?.memberIds.has(a.id) &&
          !activeCluster?.memberIds.has(b.id);
        context.globalAlpha = outsideCluster
          ? 0.08
          : q && !matches.has(a.id) && !matches.has(b.id)
            ? 0.22
            : focused
              ? 0.95
              : 1;
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.stroke();
        context.setLineDash([]);
      });
      context.globalAlpha = 1;
      items.forEach((node) => {
        if (!visible(node)) return;
        const focus = currentSelected === node.id || currentHovered === node.id;
        const faded =
          (q && !matches.has(node.id)) ||
          Boolean(currentCluster && !activeCluster?.memberIds.has(node.id));
        const radius =
          (node.type === "topic" || node.type === "cluster"
            ? 5.5
            : node.type === "mood"
              ? 4.5
              : 3.8) +
          Math.min(node.degree, 8) * 0.55;
        const color =
          node.type === "topic"
            ? palette.topic
            : node.type === "mood"
              ? palette.mood
              : node.type === "cluster"
                ? palette.cluster
                : palette.entry;
        context.globalAlpha = faded ? 0.25 : 1;
        if (node.degree > 2 || focus) {
          context.fillStyle =
            node.type === "topic"
              ? theme === "dark"
                ? "rgba(228,189,118,.12)"
                : "rgba(177,138,72,.10)"
              : palette.halo;
          context.beginPath();
          context.arc(
            node.x,
            node.y,
            radius * (focus ? 3.5 : 2.8),
            0,
            Math.PI * 2,
          );
          context.fill();
        }
        context.fillStyle = color;
        context.beginPath();
        context.arc(node.x, node.y, radius, 0, Math.PI * 2);
        context.fill();
        if (focus) {
          context.strokeStyle = palette.select;
          context.lineWidth = 1.5 / cam.zoom;
          context.beginPath();
          context.arc(node.x, node.y, radius + 4 / cam.zoom, 0, Math.PI * 2);
          context.stroke();
        }
        if (
          cam.zoom > 0.7 ||
          focus ||
          node.type !== "entry" ||
          (q && matches.has(node.id))
        ) {
          context.font = `${focus ? "600 " : ""}${(focus ? 12 : 10) / cam.zoom}px system-ui, sans-serif`;
          context.textAlign = node.type === "topic" ? "right" : "left";
          context.textBaseline = "middle";
          context.fillStyle = focus ? palette.text : palette.muted;
          const label =
            node.label.length > 32 ? `${node.label.slice(0, 30)}…` : node.label;
          context.fillText(
            label,
            node.x + (node.type === "topic" ? -radius - 9 : radius + 9),
            node.y,
          );
        }
        if (!node.fixed) {
          node.vx += -node.x * 0.0008;
          node.vy += -node.y * 0.0008;
          node.vx *= 0.78;
          node.vy *= 0.78;
          node.x += Math.max(-7, Math.min(7, node.vx));
          node.y += Math.max(-7, Math.min(7, node.vy));
        }
      });
      context.restore();
      const moving = items.some(
        (node) => !node.fixed && Math.abs(node.vx) + Math.abs(node.vy) > 0.3,
      );
      if (running && moving) frame.current = requestAnimationFrame(tick);
    };
    const animate = () => {
      if (running) {
        cancelAnimationFrame(frame.current);
        frame.current = requestAnimationFrame(tick);
      }
    };
    redraw = animate;
    wakeRef.current = animate;
    frame.current = requestAnimationFrame(tick);
    const onMove = () => animate();
    window.addEventListener("resize", onMove);
    return () => {
      running = false;
      cancelAnimationFrame(frame.current);
      observer.disconnect();
      window.removeEventListener("resize", onMove);
    };
  }, [nodes, byId, theme, clusters]);
  useEffect(() => {
    wakeRef.current();
  }, [query, kind, selected, hovered, clusterFocus, visibleClusterIds]);

  useEffect(() => {
    const listener = () =>
      setFullscreen(document.fullscreenElement === surfaceRef.current);
    document.addEventListener("fullscreenchange", listener);
    return () => document.removeEventListener("fullscreenchange", listener);
  }, []);
  const point = (event: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (event.clientX - rect.left - camera.current.x) / camera.current.zoom,
      y: (event.clientY - rect.top - camera.current.y) / camera.current.zoom,
    };
  };
  const nodeAt = (x: number, y: number) =>
    [...graphRef.current.nodes]
      .reverse()
      .find(
        (node) => Math.hypot(node.x - x, node.y - y) < 16 / camera.current.zoom,
      );
  const pointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const p = point(event),
      node = nodeAt(p.x, p.y);
    drag.current = {
      kind: node ? "node" : "pan",
      id: node?.id,
      sx: event.clientX,
      sy: event.clientY,
      moved: false,
    };
    if (node) {
      node.fixed = true;
      setSelected(node.id);
      setClusterFocus(
        clusters.find((cluster) => cluster.memberIds.has(node.id))?.id ?? null,
      );
    }
    wakeRef.current();
  };
  const pointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const p = point(event),
      active = drag.current;
    pointer.current = p;
    if (active) {
      if (Math.hypot(event.clientX - active.sx, event.clientY - active.sy) > 3)
        active.moved = true;
      if (active.kind === "node" && active.id) {
        const node = byId.get(active.id);
        if (node) {
          node.x = p.x;
          node.y = p.y;
          node.vx = 0;
          node.vy = 0;
        }
      } else {
        camera.current.x += event.movementX;
        camera.current.y += event.movementY;
      }
    }
    const hit = nodeAt(p.x, p.y);
    setHovered(hit?.id ?? null);
    event.currentTarget.style.cursor =
      active?.kind === "node" ? "grabbing" : hit ? "grab" : "grab";
    wakeRef.current();
  };
  const pointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const active = drag.current;
    if (active?.kind === "node" && active.id) {
      const node = byId.get(active.id);
      if (node) node.fixed = active.moved;
    }
    drag.current = null;
    event.currentTarget.style.cursor = "grab";
    wakeRef.current();
  };
  const wheel = (event: React.WheelEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect(),
      cam = camera.current;
    const x = event.clientX - rect.left,
      y = event.clientY - rect.top;
    const next = Math.max(
      0.25,
      Math.min(3.2, cam.zoom * Math.exp(-event.deltaY * 0.001)),
    );
    cam.x = x - ((x - cam.x) * next) / cam.zoom;
    cam.y = y - ((y - cam.y) * next) / cam.zoom;
    cam.zoom = next;
    setZoomLabel(Math.round(next * 100));
    wakeRef.current();
  };
  const zoomBy = (factor: number) => {
    camera.current.zoom = Math.max(
      0.25,
      Math.min(3.2, camera.current.zoom * factor),
    );
    setZoomLabel(Math.round(camera.current.zoom * 100));
    wakeRef.current();
  };
  const toggleCluster = (id: string, checked: boolean) => {
    setVisibleClusterIds((current) => {
      const next = new Set(current ?? defaultVisibleClusters);
      if (checked) next.add(id);
      else next.delete(id);
      return [...next];
    });
    if (!checked && clusterFocus === id) {
      setClusterFocus(null);
      setSelected(null);
    }
  };
  const reset = () => {
    camera.current = { x: 0, y: 0, zoom: 1 };
    setZoomLabel(100);
    graphRef.current.nodes.forEach((node) => {
      node.fixed = false;
      node.x *= 0.55;
      node.y *= 0.55;
      node.vx += (Math.random() - 0.5) * 3;
      node.vy += (Math.random() - 0.5) * 3;
    });
    wakeRef.current();
  };
  const refreshClusters = async () => {
    setRefreshing(true);
    setGraphMessage("");
    try {
      const updated = await onRefresh();
      const newIds = updated.semanticClusters.map(
        (cluster) => `cluster:${cluster.id}`,
      );
      setVisibleClusterIds((current) => [
        ...new Set([...(current ?? defaultVisibleClusters), ...newIds]),
      ]);
      setGraphMessage(
        `Found ${updated.semanticClusters.length} clusters and ${updated.similarities.length} links.`,
      );
    } catch (error) {
      setGraphMessage(
        error instanceof Error ? error.message : "Could not refresh clusters.",
      );
    } finally {
      setRefreshing(false);
    }
  };
  const toggleFullscreen = async () => {
    if (!surfaceRef.current) return;
    if (document.fullscreenElement) await document.exitFullscreen();
    else await surfaceRef.current.requestFullscreen();
  };
  const connectionCount = nodes.edges.length;
  return (
    <section
      ref={surfaceRef}
      className={`graph-page graph-${theme} ${active ? "graph-active" : "graph-inactive"}`}
      aria-hidden={!active}
      inert={!active}
    >
      <header className="graph-title">
        <div>
          <div className="eyebrow">YOUR STORY, CONNECTED</div>
          <h1>Explore your graph</h1>
          <p>
            Drag to explore · scroll to zoom · select a node to reveal its
            connections.
          </p>
        </div>
        <div className="graph-count">
          <strong>{nodeCount}</strong>
          <span>nodes</span>
          <i /> <strong>{connectionCount}</strong>
          <span>connections</span>
        </div>
      </header>
      <div className="graph-toolbar">
        <label className="graph-search">
          <Icon name="search" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a topic, mood, or entry…"
            aria-label="Search graph"
          />
          {query && (
            <button onClick={() => setQuery("")} aria-label="Clear search">
              ×
            </button>
          )}
        </label>
        <div className="graph-controls">
          <div className="graph-filters" aria-label="Filter graph nodes">
            {(["all", "entry", "topic", "mood"] as const).map((value) => (
              <button
                key={value}
                className={kind === value ? "active" : ""}
                onClick={() => setKind(value)}
              >
                {
                  {
                    all: "All nodes",
                    entry: "Entries",
                    topic: "Topics",
                    mood: "Moods",
                  }[value]
                }
              </button>
            ))}
          </div>
          <button
            className="graph-tool-button cluster-refresh"
            onClick={() => void refreshClusters()}
            disabled={refreshing}
            title="Recompute local embeddings, links, and clusters"
          >
            <Icon name="refresh" />
            <span>{refreshing ? "Rebuilding…" : "Rebuild graph"}</span>
          </button>
          <button
            className="graph-tool-button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} graph theme`}
          >
            {theme === "dark" ? "☼" : "◐"}
            <span>{theme === "dark" ? "Light" : "Dark"}</span>
          </button>
          <button
            className="graph-tool-button"
            onClick={reset}
            title="Reset graph view"
          >
            ↺<span>Reset</span>
          </button>
          <button
            className="graph-tool-button graph-maximize"
            onClick={() => void toggleFullscreen()}
            title={fullscreen ? "Exit fullscreen" : "Maximize graph"}
          >
            {fullscreen ? "⊡" : "⛶"}
            <span>{fullscreen ? "Exit" : "Expand"}</span>
          </button>
        </div>
      </div>
      <div className="graph-workspace">
        <div className="graph-surface" ref={renderRef}>
          <canvas
            ref={canvasRef}
            className="graph-renderer"
            onPointerDown={pointerDown}
            onPointerMove={pointerMove}
            onPointerUp={pointerUp}
            onPointerCancel={pointerUp}
            onDoubleClick={(event) => {
              const p = point(event);
              const node = nodeAt(p.x, p.y);
              if (node?.type === "entry") onOpen(node.id);
            }}
            onWheel={wheel}
            aria-label="Interactive journal graph. Drag nodes or empty space to explore, scroll to zoom."
          />
          {nodeCount === 0 && (
            <div className="graph-empty">
              <span className="graph-empty-icon">✳</span>
              <strong>Your graph begins with a connection.</strong>
              <span>Add a topic or mood to an entry to see it here.</span>
            </div>
          )}
          {query &&
            nodeCount > 0 &&
            !nodes.nodes.some((node) =>
              node.label
                .toLocaleLowerCase()
                .includes(query.trim().toLocaleLowerCase()),
            ) && (
              <div className="graph-empty graph-no-results">
                No matching nodes. Try another search.
              </div>
            )}
          <div className="graph-zoom-controls">
            <button onClick={() => zoomBy(1.2)} aria-label="Zoom in">
              +
            </button>
            <button onClick={() => zoomBy(1 / 1.2)} aria-label="Zoom out">
              −
            </button>
            <span>{zoomLabel}%</span>
          </div>
          <div className="graph-hud">
            <span>
              <i className="entry-dot" /> Entry
            </span>
            <span>
              <i className="topic-dot" /> Topic
            </span>
            <span>
              <i className="mood-dot" /> Mood
            </span>
            <span>
              <i className="similarity-dot" /> Similarity
            </span>
          </div>
        </div>
        <aside className="graph-inspector">
          {selectedNode ? (
            <>
              <div className={`graph-detail-type ${selectedNode.type}`}>
                {selectedNode.type}
              </div>
              <h2>{selectedNode.label}</h2>
              <p>
                {selectedNode.degree}{" "}
                {selectedNode.degree === 1 ? "connection" : "connections"}
              </p>
              <div className="graph-related">
                {related.map((label, index) => (
                  <span key={`${label}-${index}`}>{label}</span>
                ))}
              </div>
              {selectedNode.type === "entry" &&
                data.similarities
                  .filter(
                    (link) =>
                      link.sourceId === selectedNode.id ||
                      link.targetId === selectedNode.id,
                  )
                  .map((link) => {
                    const otherId =
                      link.sourceId === selectedNode.id
                        ? link.targetId
                        : link.sourceId;
                    const other = data.entries.find(
                      (entry) => entry.id === otherId,
                    );
                    return (
                      <div
                        className="graph-feedback-link"
                        key={`${link.sourceId}-${link.targetId}`}
                      >
                        <span>
                          Similar to {other?.title || "Untitled entry"} ·{" "}
                          {Math.round(link.score * 100)}%
                        </span>
                        <button
                          onClick={async () => {
                            try {
                              await onRejectLink(link.sourceId, link.targetId);
                              setGraphMessage("Suggested link removed.");
                            } catch (error) {
                              setGraphMessage(
                                error instanceof Error
                                  ? error.message
                                  : "Could not remove link.",
                              );
                            }
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    );
                  })}
              {selectedNode.type === "entry" && (
                <button
                  className="graph-open"
                  onClick={() => onOpen(selectedNode.id)}
                >
                  Open entry <span>↗</span>
                </button>
              )}
            </>
          ) : (
            <>
              <div className="graph-detail-mark">◌</div>
              <h2>Graph overview</h2>
              <p>
                Entries gather around their strongest shared topic. Other links
                remain visible across the graph.
              </p>
              <div className="graph-stats">
                <div>
                  <strong>{data.entries.length}</strong>
                  <span>entries</span>
                </div>
                <div>
                  <strong>{topics.length}</strong>
                  <span>topics</span>
                </div>
                <div>
                  <strong>{moods.length}</strong>
                  <span>moods</span>
                </div>
              </div>
            </>
          )}
          <div className="graph-cluster-heading">
            <div>
              <span className="graph-detail-type">CLUSTERS</span>
              <p>Tick to show a cluster · click focus to explore</p>
            </div>
            {clusterFocus && (
              <button
                onClick={() => {
                  setClusterFocus(null);
                  setSelected(null);
                }}
              >
                Show all
              </button>
            )}
          </div>
          {graphMessage && (
            <p className="graph-status" role="status">
              {graphMessage}
            </p>
          )}
          <div className="graph-cluster-list">
            {clusters.map((cluster) => (
              <div
                key={cluster.id}
                className={`graph-cluster-item ${clusterFocus === cluster.id ? "active" : ""}`}
              >
                <label>
                  <input
                    type="checkbox"
                    checked={visibleClusterSet.has(cluster.id)}
                    onChange={(event) =>
                      toggleCluster(cluster.id, event.target.checked)
                    }
                    aria-label={`Show ${cluster.label} cluster`}
                  />
                  <i style={{ backgroundColor: cluster.color }} />
                  <span className="graph-cluster-copy">
                    <strong>{cluster.label}</strong>
                    <small>
                      {cluster.entryIds.length}{" "}
                      {cluster.entryIds.length === 1 ? "entry" : "entries"}
                    </small>
                  </span>
                  <b>{cluster.entryIds.length}</b>
                </label>
                <button
                  className="cluster-focus-button"
                  onClick={() => {
                    setVisibleClusterIds((current) => [
                      ...new Set([
                        ...(current ?? defaultVisibleClusters),
                        cluster.id,
                      ]),
                    ]);
                    setClusterFocus(cluster.id);
                    setSelected(cluster.topicId);
                  }}
                  aria-label={`Focus ${cluster.label} cluster`}
                  title={`Focus ${cluster.label}`}
                >
                  ↗
                </button>
              </div>
            ))}
            {clusters.length === 0 && (
              <p className="graph-no-clusters">
                Add topics to entries to form clusters.
              </p>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}

export default function App() {
  const [username, setUsername] = useState<string | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [loginName, setLoginName] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);

  useEffect(() => {
    let active = true;
    request<{ username: string | null; setupRequired: boolean }>("/api/auth/me")
      .then((session) => {
        if (active) {
          setUsername(session.username);
          setSetupRequired(session.setupRequired);
        }
      })
      .catch(() => {
        if (active)
          setLoginError(
            "Could not reach Stillnote. Check that the host computer is running.",
          );
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoggingIn(true);
    setLoginError("");
    try {
      const session = await request<{ username: string }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: loginName }),
      });
      setUsername(session.username);
      setSetupRequired(false);
    } catch (error) {
      setLoginError(
        error instanceof Error ? error.message : "Could not sign in.",
      );
    } finally {
      setLoggingIn(false);
    }
  };

  const logout = async () => {
    try {
      await request<void>("/api/auth/logout", { method: "POST" });
    } finally {
      setUsername(null);
      setLoginName("");
    }
  };

  if (checkingSession)
    return (
      <main className="login-screen">
        <div className="login-card">
          <span className="brand-mark">
            <Icon name="leaf" />
          </span>
          <p>Opening Stillnote…</p>
        </div>
      </main>
    );
  if (username)
    return (
      <JournalApp
        key={username}
        username={username}
        onLogout={() => void logout()}
      />
    );
  return (
    <main className="login-screen">
      <form className="login-card" onSubmit={login}>
        <span className="brand-mark">
          <Icon name="leaf" />
        </span>
        <div className="eyebrow">YOUR LOCAL JOURNAL</div>
        <h1>Open a journal</h1>
        <p>
          Choose your journal account. Usernames are lowercase and have no
          spaces.
        </p>
        <label>
          Username
          <input
            value={loginName}
            onChange={(event) => setLoginName(event.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="username"
            placeholder="user1"
            required
          />
        </label>
        {loginError && (
          <div className="login-error" role="alert">
            {loginError}
          </div>
        )}
        <button className="save-button" type="submit" disabled={loggingIn}>
          {loggingIn ? "Signing in…" : "Sign in"}
          <Icon name="arrow" />
        </button>
        <small>
          {setupRequired
            ? "No accounts yet. On the host, create user1 with: npm run user:add -- user1"
            : "On this first setup, only create user1. Without passwords, anybody on the Wi-Fi can access each enabled account."}
        </small>
      </form>
    </main>
  );
}
