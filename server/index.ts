import express from "express";
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir as mkdirAsync, unlink, writeFile } from "node:fs/promises";
import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Database } from "@relate/relate";

type Entry = {
  id: string;
  title: string;
  body: string;
  entryDate: string;
  createdAt: string;
  updatedAt: string;
  sourceUrl?: string;
};
type EntryRow = {
  id: string;
  title: string;
  body: string;
  entryDate: string;
  createdAt: string;
  updatedAt: string;
  isDemo: boolean;
  sourceUrl?: string;
};
type DemoSample = {
  id: string;
  kind: "journal" | "source";
  title: string;
  body: string;
  daysAgo: number;
  topics: string[];
  mood: string;
  sourceUrl?: string;
};

const app = express();
const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST ?? "127.0.0.1";
const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const dataRoot = path.resolve(
  projectRoot,
  process.env.RELATE_DATA_ROOT ?? "data/users",
);
const accountsPath = path.resolve(
  projectRoot,
  process.env.STILLNOTE_ACCOUNTS_FILE ?? "data/accounts.json",
);
const sessionSecretPath = path.resolve(projectRoot, "data/session-secret");
const pagesBeingSaved = new Set<string>();
type Account = { createdAt?: string };
type DbConnection = ReturnType<Database["connect"]>;
type RequestContext = { username: string; connection: DbConnection };
const requestContext = new AsyncLocalStorage<RequestContext>();
const databases = new Map<
  string,
  { database: Database; connection: DbConnection }
>();
const loginAttempts = new Map<string, { count: number; since: number }>();
const eventClients = new Map<string, Set<express.Response>>();
const embeddingModelId = "onnx-community/all-MiniLM-L6-v2-ONNX";
const embeddingDimensions = 384;
const similarityThreshold = 0.6;
const embeddingRefreshes = new Set<string>();
type LocalEmbedder = (
  texts: string | string[],
  options?: { pooling?: "mean"; normalize?: boolean },
) => Promise<{ tolist(): unknown }>;
let embedderPromise: Promise<LocalEmbedder> | null = null;

function loadConfiguredAccounts() {
  try {
    return JSON.parse(readFileSync(accountsPath, "utf8")) as Record<
      string,
      Account
    >;
  } catch {
    return {};
  }
}

let sessionSecret = process.env.STILLNOTE_SESSION_SECRET ?? "";
if (!sessionSecret) {
  mkdirSync(path.dirname(sessionSecretPath), { recursive: true });
  try {
    sessionSecret = readFileSync(sessionSecretPath, "utf8").trim();
  } catch {
    sessionSecret = randomBytes(48).toString("hex");
    try {
      writeFileSync(sessionSecretPath, `${sessionSecret}\n`, {
        flag: "wx",
        mode: 0o600,
      });
    } catch {
      sessionSecret = readFileSync(sessionSecretPath, "utf8").trim();
    }
  }
}

const connection = new Proxy({} as DbConnection, {
  get(_target, property) {
    const active = requestContext.getStore()?.connection;
    if (!active)
      throw new Error(
        "Journal database access requires an authenticated user context.",
      );
    const value = Reflect.get(active, property, active) as unknown;
    return typeof value === "function" ? value.bind(active) : value;
  },
});

function connectionFor(username: string) {
  let current = databases.get(username);
  if (!current) {
    const userRoot = path.join(dataRoot, username);
    mkdirSync(userRoot, { recursive: true, mode: 0o700 });
    const database = Database.open(path.join(userRoot, "journal"));
    current = { database, connection: database.connect() };
    databases.set(username, current);
  }
  return current.connection;
}

function currentMediaPath() {
  const username = requestContext.getStore()?.username;
  if (!username)
    throw new Error("Media access requires an authenticated user context.");
  return path.join(dataRoot, username, "media");
}

function notifyJournalChanged() {
  const username = requestContext.getStore()?.username;
  if (!username) return;
  for (const client of eventClients.get(username) ?? [])
    client.write("event: journal-updated\ndata: {}\n\n");
}

function entryChunks(entry: { title: string; body: string }) {
  const words =
    `${entry.title.trim() ? `${entry.title.trim()}. ` : ""}${entry.body}`
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  if (words.length < 5) return [];
  const size = 130;
  const overlap = 22;
  const chunks: string[] = [];
  for (let start = 0; start < words.length; start += size - overlap) {
    chunks.push(words.slice(start, start + size).join(" "));
    if (start + size >= words.length) break;
  }
  return chunks;
}

async function getLocalEmbedder() {
  if (!embedderPromise) {
    embedderPromise = (async () => {
      const { env, pipeline } = await import("@huggingface/transformers");
      const cacheDir = path.join(projectRoot, "data", "models", "transformers");
      await mkdirAsync(cacheDir, { recursive: true, mode: 0o700 });
      env.cacheDir = cacheDir;
      return (await pipeline(
        "feature-extraction",
        embeddingModelId,
      )) as unknown as LocalEmbedder;
    })().catch((error) => {
      embedderPromise = null;
      throw error;
    });
  }
  return embedderPromise;
}

function normalizeVector(vector: number[]) {
  const magnitude = Math.sqrt(
    vector.reduce((sum, value) => sum + value * value, 0),
  );
  return magnitude ? vector.map((value) => value / magnitude) : vector;
}

function cosine(a: number[], b: number[]) {
  return a.reduce((sum, value, index) => sum + value * b[index], 0);
}

async function embedEntries(
  entries: Array<{ id: string; title: string; body: string }>,
) {
  const embedder = await getLocalEmbedder();
  const chunksByEntry = entries.map((entry) => entryChunks(entry));
  const flattened = chunksByEntry.flat();
  const vectors: number[][] = [];
  for (let start = 0; start < flattened.length; start += 12) {
    const output = await embedder(flattened.slice(start, start + 12), {
      pooling: "mean",
      normalize: true,
    });
    const batch = output.tolist() as number[][];
    vectors.push(...batch);
  }
  let cursor = 0;
  const byEntry = new Map<string, number[]>();
  entries.forEach((entry, index) => {
    const count = chunksByEntry[index].length;
    if (!count) return;
    const entryVector = Array<number>(embeddingDimensions).fill(0);
    for (let chunk = 0; chunk < count; chunk++) {
      const vector = vectors[cursor++];
      vector.forEach((value, dimension) => {
        entryVector[dimension] += value / count;
      });
    }
    byEntry.set(entry.id, normalizeVector(entryVector));
  });
  return byEntry;
}

type SimilarityLink = { sourceId: string; targetId: string; score: number };

function findSimilarityLinks(
  entries: Array<{ id: string }>,
  vectors: Map<string, number[]>,
  rejectedPairs: Set<string>,
) {
  const candidates: SimilarityLink[] = [];
  const adjacent = new Map<string, SimilarityLink[]>();
  for (let left = 0; left < entries.length; left++) {
    const a = entries[left];
    const vectorA = vectors.get(a.id);
    if (!vectorA) continue;
    for (let right = left + 1; right < entries.length; right++) {
      const b = entries[right];
      const vectorB = vectors.get(b.id);
      if (!vectorB) continue;
      const sourceId = a.id < b.id ? a.id : b.id;
      const targetId = a.id < b.id ? b.id : a.id;
      const score = cosine(vectorA, vectorB);
      if (score < similarityThreshold) continue;
      const pairId = createHash("sha256")
        .update(`${sourceId}\n${targetId}`)
        .digest("hex");
      if (rejectedPairs.has(pairId)) continue;
      const link = { sourceId, targetId, score };
      candidates.push(link);
      for (const id of [sourceId, targetId]) {
        const links = adjacent.get(id) ?? [];
        links.push(link);
        adjacent.set(id, links);
      }
    }
  }
  const topByEntry = new Map<string, Set<string>>();
  for (const entry of entries) {
    const ranked = (adjacent.get(entry.id) ?? [])
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
    topByEntry.set(
      entry.id,
      new Set(
        ranked.map((link) =>
          link.sourceId === entry.id ? link.targetId : link.sourceId,
        ),
      ),
    );
  }
  return candidates.filter(
    (link) =>
      topByEntry.get(link.sourceId)?.has(link.targetId) &&
      topByEntry.get(link.targetId)?.has(link.sourceId),
  );
}

function connectedEntryGroups(links: SimilarityLink[]) {
  const neighbors = new Map<string, Set<string>>();
  for (const link of links) {
    neighbors.set(
      link.sourceId,
      (neighbors.get(link.sourceId) ?? new Set()).add(link.targetId),
    );
    neighbors.set(
      link.targetId,
      (neighbors.get(link.targetId) ?? new Set()).add(link.sourceId),
    );
  }
  const visited = new Set<string>();
  const groups: string[][] = [];
  for (const entryId of neighbors.keys()) {
    if (visited.has(entryId)) continue;
    const stack = [entryId];
    const members: string[] = [];
    visited.add(entryId);
    while (stack.length) {
      const current = stack.pop()!;
      members.push(current);
      for (const neighbor of neighbors.get(current) ?? []) {
        if (visited.has(neighbor)) continue;
        visited.add(neighbor);
        stack.push(neighbor);
      }
    }
    if (members.length > 1) groups.push(members.sort());
  }
  return groups.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

async function replaceSemanticClusters(
  links: SimilarityLink[],
  model: string,
  runId: string,
) {
  await connection.queryAsync(
    "MATCH (cluster:SemanticCluster) DETACH DELETE cluster",
  );
  const groups = connectedEntryGroups(links);
  const clusters: Array<{
    id: string;
    label: string;
    runId: string;
    model: string;
    size: number;
    createdAt: string;
  }> = [];
  const memberships: Array<{
    entryId: string;
    clusterId: string;
    runId: string;
  }> = [];
  for (const [index, entryIds] of groups.entries()) {
    const topicRows = (
      await connection.queryAsync(
        "MATCH (entry:JournalEntry)-[:ABOUT]->(topic:Topic) WHERE entry.id IN $entryIds RETURN topic.name AS name, count(entry) AS entries ORDER BY entries DESC, name",
        { entryIds },
      )
    ).rows as Array<{ name: string; entries: number }>;
    const dominantTopic = topicRows[0];
    const label =
      dominantTopic && dominantTopic.entries >= Math.ceil(entryIds.length / 2)
        ? dominantTopic.name
        : `Theme ${index + 1}`;
    const id = createHash("sha256")
      .update(entryIds.join("\n"))
      .digest("hex")
      .slice(0, 24);
    clusters.push({
      id,
      label,
      runId,
      model,
      size: entryIds.length,
      createdAt: new Date().toISOString(),
    });
    memberships.push(
      ...entryIds.map((entryId) => ({ entryId, clusterId: id, runId })),
    );
  }
  if (clusters.length)
    await connection.queryAsync(
      "UNWIND $clusters AS row CREATE (:SemanticCluster {id: row.id, label: row.label, runId: row.runId, model: row.model, size: row.size, createdAt: row.createdAt})",
      { clusters },
    );
  if (memberships.length)
    await connection.queryAsync(
      "UNWIND $memberships AS row MATCH (entry:JournalEntry {id: row.entryId}), (cluster:SemanticCluster {id: row.clusterId}) MERGE (entry)-[:MEMBER_OF {runId: row.runId}]->(cluster)",
      { memberships },
    );
  return groups.length;
}

function normalizeUsername(value: unknown) {
  if (typeof value !== "string") return "";
  const username = value.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(username) ? username : "";
}

function sessionCookie(value: string, maxAge: number) {
  const secure = process.env.COOKIE_SECURE === "1" ? "; Secure" : "";
  return `stillnote_session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function signSession(username: string) {
  const expiresAt = Date.now() + 8 * 60 * 60 * 1000;
  const payload = Buffer.from(`${username}\n${expiresAt}`).toString(
    "base64url",
  );
  const signature = createHmac("sha256", sessionSecret)
    .update(payload)
    .digest("hex");
  return { cookie: `${payload}.${signature}`, expiresAt };
}

function authenticatedUsername(request: express.Request) {
  const rawCookie = request.headers.cookie
    ?.split(";")
    .map((item) => item.trim())
    .find((item) => item.startsWith("stillnote_session="));
  const token = rawCookie?.slice("stillnote_session=".length);
  if (!token) return "";
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !/^[a-f0-9]{64}$/.test(signature)) return "";
  const expected = createHmac("sha256", sessionSecret).update(payload).digest();
  const received = Buffer.from(signature, "hex");
  if (
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  )
    return "";
  try {
    const [username, expiry] = Buffer.from(payload, "base64url")
      .toString()
      .split("\n");
    const normalized = normalizeUsername(username);
    const expiresAt = Number(expiry);
    if (
      !normalized ||
      !Object.hasOwn(loadConfiguredAccounts(), normalized) ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= Date.now()
    )
      return "";
    return normalized;
  } catch {
    return "";
  }
}

function requireUser(
  request: express.Request,
  response: express.Response,
  next: express.NextFunction,
) {
  const configuredAccounts = loadConfiguredAccounts();
  const cookieUsername = authenticatedUsername(request);
  const extensionUsername = normalizeUsername(request.get("x-stillnote-user"));
  const extensionAccount =
    extensionUsername && Object.hasOwn(configuredAccounts, extensionUsername)
      ? configuredAccounts[extensionUsername]
      : undefined;
  const username =
    cookieUsername ||
    (extensionAccount && !Object.hasOwn(extensionAccount, "passwordHash")
      ? extensionUsername
      : "");
  if (!username) {
    response.status(401).json({ error: "Sign in to access this journal." });
    return;
  }
  const context = { username, connection: connectionFor(username) };
  requestContext.run(context, next);
}

function normalizedPageUrl(value: string) {
  const parsedUrl = new URL(value);
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:")
    throw new Error("Unsupported page URL scheme.");
  parsedUrl.hash = "";
  return parsedUrl.href;
}

app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_request, response) => response.json({ ok: true }));

app.get("/api/auth/me", (request, response) => {
  response.json({
    username: authenticatedUsername(request) || null,
    setupRequired: Object.keys(loadConfiguredAccounts()).length === 0,
  });
});

app.post("/api/auth/login", (request, response) => {
  const username = normalizeUsername(request.body?.username);
  const configuredAccounts = loadConfiguredAccounts();
  const address = request.ip ?? "unknown";
  const now = Date.now();
  const attempts = loginAttempts.get(address);
  if (
    attempts &&
    now - attempts.since < 15 * 60 * 1000 &&
    attempts.count >= 10
  ) {
    response.status(429).json({
      error: "Too many sign-in attempts. Wait 15 minutes and try again.",
    });
    return;
  }
  const valid = Boolean(
    username && Object.hasOwn(configuredAccounts, username),
  );
  if (!valid) {
    if (!attempts || now - attempts.since >= 15 * 60 * 1000)
      loginAttempts.set(address, { count: 1, since: now });
    else
      loginAttempts.set(address, {
        count: attempts.count + 1,
        since: attempts.since,
      });
    response
      .status(401)
      .json({ error: "That journal username is not configured on the host." });
    return;
  }
  loginAttempts.delete(address);
  const session = signSession(username);
  response.setHeader("Set-Cookie", sessionCookie(session.cookie, 8 * 60 * 60));
  response.json({ username });
});

app.post("/api/auth/logout", (_request, response) => {
  response.setHeader("Set-Cookie", sessionCookie("", 0));
  response.status(204).end();
});

app.use("/api", requireUser);
app.use("/media", requireUser);

app.get("/api/events", (request, response) => {
  const username = requestContext.getStore()?.username;
  if (!username) {
    response.status(401).end();
    return;
  }
  response.status(200).set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
  response.flushHeaders();
  const clients = eventClients.get(username) ?? new Set<express.Response>();
  clients.add(response);
  eventClients.set(username, clients);
  const heartbeat = setInterval(
    () => response.write(": keep-alive\n\n"),
    25_000,
  );
  response.on("close", () => {
    clearInterval(heartbeat);
    clients.delete(response);
    if (clients.size === 0) eventClients.delete(username);
  });
});

app.get("/api/entries/lookup", (request, response) => {
  if (
    typeof request.query.sourceUrl !== "string" ||
    request.query.sourceUrl.length > 2048
  ) {
    response.status(400).json({ error: "A valid page URL is required." });
    return;
  }
  try {
    const sourceUrl = normalizedPageUrl(request.query.sourceUrl);
    const result = connection.query(
      "MATCH (entry:JournalEntry {sourceUrl: $sourceUrl}) RETURN entry.id AS id, entry.title AS title, entry.body AS body, entry.entryDate AS entryDate, entry.createdAt AS createdAt, entry.updatedAt AS updatedAt, entry.sourceUrl AS sourceUrl LIMIT 1",
      { sourceUrl },
    );
    response.json(
      result.rows.length
        ? { exists: true, entry: result.rows[0] }
        : { exists: false },
    );
  } catch {
    response
      .status(400)
      .json({ error: "A valid HTTP or HTTPS page URL is required." });
  }
});

app.get("/api/entries", (_request, response) => {
  try {
    const result = connection.query(
      "MATCH (entry:JournalEntry) RETURN entry.id AS id, entry.title AS title, entry.body AS body, entry.entryDate AS entryDate, entry.createdAt AS createdAt, entry.updatedAt AS updatedAt, entry.isDemo AS isDemo, entry.sourceUrl AS sourceUrl ORDER BY entry.entryDate DESC, entry.createdAt DESC",
    );
    const images = connection.query(
      "MATCH (entry:JournalEntry)-[:CONTAINS]->(image:ImageAsset) RETURN entry.id AS entryId, image.id AS id, image.fileName AS fileName, image.alt AS alt",
    ).rows as Array<{
      entryId: string;
      id: string;
      fileName: string;
      alt: string;
    }>;
    const imagesByEntry = new Map<string, typeof images>();
    for (const image of images)
      imagesByEntry.set(image.entryId, [
        ...(imagesByEntry.get(image.entryId) ?? []),
        image,
      ]);
    response.json(
      (result.rows as EntryRow[]).map((entry) => ({
        ...entry,
        images: (imagesByEntry.get(entry.id) ?? []).map(
          ({ id, fileName, alt }) => ({ id, url: `/media/${fileName}`, alt }),
        ),
      })),
    );
  } catch (error) {
    console.error("Could not read journal entries:", error);
    response
      .status(500)
      .json({ error: "Could not load your journal entries." });
  }
});

app.post(
  "/api/media",
  express.raw({
    type: ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"],
    limit: "8mb",
  }),
  async (request, response) => {
    const entryId = request.query.entryId;
    const mimeType = request.headers["content-type"] ?? "";
    const sourceUrl = request.headers["x-source-url"];
    const alt = request.headers["x-alt-text"];
    const extensions: Record<string, string> = {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
      "image/gif": "gif",
      "image/avif": "avif",
    };
    if (
      typeof entryId !== "string" ||
      !Buffer.isBuffer(request.body) ||
      !request.body.length ||
      !extensions[mimeType]
    ) {
      response
        .status(400)
        .json({ error: "A supported image and journal entry are required." });
      return;
    }
    let safeSourceUrl: string;
    try {
      const parsedUrl = new URL(String(sourceUrl ?? ""));
      if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:")
        throw new Error("Unsupported URL scheme.");
      safeSourceUrl = parsedUrl.href;
    } catch {
      response
        .status(400)
        .json({ error: "The image source must be an HTTP or HTTPS URL." });
      return;
    }
    try {
      const entryExists = connection.query(
        "MATCH (entry:JournalEntry {id: $entryId}) RETURN entry.id AS id LIMIT 1",
        { entryId },
      );
      if (!entryExists.rows.length) {
        response.status(404).json({
          error: "The journal entry for this image no longer exists.",
        });
        return;
      }
      const id = createHash("sha256").update(request.body).digest("hex");
      const fileName = `${id}.${extensions[mimeType]}`;
      const mediaPath = currentMediaPath();
      await mkdirAsync(mediaPath, { recursive: true, mode: 0o700 });
      await writeFile(path.join(mediaPath, fileName), request.body, {
        flag: "wx",
        mode: 0o600,
      }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      });
      await connection.queryAsync(
        "MERGE (image:ImageAsset {id: $id}) SET image.fileName = $fileName, image.sourceUrl = $sourceUrl, image.alt = $alt, image.mediaType = $mediaType, image.bytes = $bytes MERGE (entry:JournalEntry {id: $entryId}) MERGE (entry)-[:CONTAINS]->(image)",
        {
          id,
          fileName,
          sourceUrl: safeSourceUrl,
          alt: typeof alt === "string" ? alt.slice(0, 500) : "",
          mediaType: mimeType,
          bytes: request.body.length,
          entryId,
        },
      );
      notifyJournalChanged();
      response.status(201).json({ id, fileName, url: `/media/${fileName}` });
    } catch (error) {
      console.error("Could not save page image:", error);
      response.status(500).json({ error: "Could not save this image." });
    }
  },
);

app.get("/media/:fileName", (request, response) => {
  if (
    !/^[a-f0-9]{64}\.(jpg|png|webp|gif|avif)$/.test(request.params.fileName)
  ) {
    response.status(404).end();
    return;
  }
  response.sendFile(path.join(currentMediaPath(), request.params.fileName));
});

app.post("/api/demo/seed", async (_request, response) => {
  try {
    const samples = JSON.parse(
      readFileSync(path.join(projectRoot, "demo/entries.json"), "utf8"),
    ) as DemoSample[];
    await connection.queryAsync(
      "MATCH (entry:JournalEntry {isDemo: true}) DETACH DELETE entry",
    );
    for (const sample of samples) {
      const createdAt = new Date(
        Date.now() - sample.daysAgo * 86_400_000,
      ).toISOString();
      const entryDate = createdAt.slice(0, 10);
      await connection.queryAsync(
        "CREATE (entry:JournalEntry {id: $id, title: $title, body: $body, entryDate: $entryDate, createdAt: $createdAt, updatedAt: $createdAt, sourceUrl: $sourceUrl, isDemo: true, demoKind: $kind})",
        {
          id: sample.id,
          title: sample.title,
          body: sample.body,
          sourceUrl: sample.sourceUrl ?? "",
          kind: sample.kind,
          entryDate,
          createdAt,
        },
      );
      for (const topic of sample.topics) {
        await connection.queryAsync(
          "MERGE (topic:Topic {name: $topic}) WITH topic MATCH (entry:JournalEntry {id: $id}) MERGE (entry)-[:ABOUT]->(topic)",
          { topic, id: sample.id },
        );
      }
      await connection.queryAsync(
        "MERGE (mood:Mood {name: $mood}) WITH mood MATCH (entry:JournalEntry {id: $id}) MERGE (entry)-[:FELT]->(mood)",
        { mood: sample.mood, id: sample.id },
      );
    }
    const result = connection.query(
      "MATCH (entry:JournalEntry {isDemo: true}) RETURN count(entry) AS count",
    );
    notifyJournalChanged();
    response.json({ seeded: true, count: result.single().count });
  } catch (error) {
    console.error("Could not seed demo journal entries:", error);
    response.status(500).json({ error: "Could not create the demo entries." });
  }
});

app.get("/api/insights/topics", (_request, response) => {
  try {
    const result = connection.query(
      "MATCH (entry:JournalEntry)-[:ABOUT]->(topic:Topic) RETURN topic.name AS topic, count(entry) AS entries, collect(entry.title)[0..3] AS examples ORDER BY entries DESC, topic",
    );
    response.json(result.rows);
  } catch (error) {
    console.error("Could not query topic insights:", error);
    response.status(500).json({ error: "Could not query topic insights." });
  }
});

app.get("/api/graph", async (_request, response) => {
  try {
    const entries = (
      await connection.queryAsync(
        "MATCH (entry:JournalEntry) RETURN entry.id AS id, entry.title AS title, entry.entryDate AS entryDate, entry.sourceUrl AS sourceUrl ORDER BY entry.entryDate DESC",
      )
    ).rows;
    const topics = (
      await connection.queryAsync(
        "MATCH (entry:JournalEntry)-[:ABOUT]->(topic:Topic) RETURN entry.id AS entryId, topic.name AS name",
      )
    ).rows;
    const moods = (
      await connection.queryAsync(
        "MATCH (entry:JournalEntry)-[:FELT]->(mood:Mood) RETURN entry.id AS entryId, mood.name AS name",
      )
    ).rows;
    const similarities = (
      await connection.queryAsync(
        "MATCH (a:JournalEntry)-[link:SIMILAR_TO]->(b:JournalEntry) RETURN a.id AS sourceId, b.id AS targetId, link.score AS score, link.model AS model, link.runId AS runId",
      )
    ).rows;
    const semanticClusters = (
      await connection.queryAsync(
        "MATCH (cluster:SemanticCluster) OPTIONAL MATCH (entry:JournalEntry)-[:MEMBER_OF]->(cluster) RETURN cluster.id AS id, cluster.label AS label, collect(entry.id) AS entryIds, cluster.runId AS runId, cluster.model AS model ORDER BY cluster.label",
      )
    ).rows;
    response.json({ entries, topics, moods, similarities, semanticClusters });
  } catch (error) {
    console.error("Could not read journal graph:", error);
    response.status(500).json({ error: "Could not load your journal graph." });
  }
});

app.post("/api/graph/refresh", async (_request, response) => {
  const username = requestContext.getStore()?.username ?? "";
  if (embeddingRefreshes.has(username)) {
    response.status(409).json({ error: "A graph refresh is already running." });
    return;
  }
  embeddingRefreshes.add(username);
  try {
    const entries = (
      await connection.queryAsync(
        "MATCH (entry:JournalEntry) RETURN entry.id AS id, entry.title AS title, entry.body AS body ORDER BY entry.id",
      )
    ).rows as Array<{ id: string; title: string; body: string }>;
    const vectors = await embedEntries(entries);
    const rejectedRows = (
      await connection.queryAsync(
        "MATCH (feedback:SimilarityFeedback {decision: 'reject'}) RETURN feedback.pairId AS pairId",
      )
    ).rows as Array<{ pairId: string }>;
    const rejected = new Set(rejectedRows.map((row) => row.pairId));
    const links = findSimilarityLinks(entries, vectors, rejected);
    const runId = randomUUID();
    const now = new Date().toISOString();
    const vectorRows = [...vectors].map(([id, embedding]) => ({
      id,
      embedding,
      model: embeddingModelId,
      now,
    }));
    if (vectorRows.length)
      await connection.queryAsync(
        "UNWIND $rows AS row MATCH (entry:JournalEntry {id: row.id}) SET entry.embedding = row.embedding, entry.embeddingModel = row.model, entry.embeddedAt = row.now",
        { rows: vectorRows },
      );
    await connection.queryAsync(
      "MATCH (:JournalEntry)-[link:SIMILAR_TO]->(:JournalEntry) DELETE link",
    );
    if (links.length) {
      await connection.queryAsync(
        "UNWIND $links AS row MATCH (a:JournalEntry {id: row.sourceId}), (b:JournalEntry {id: row.targetId}) CREATE (a)-[:SIMILAR_TO {score: row.score, model: $model, runId: $runId, createdAt: $now}]->(b)",
        { links, model: embeddingModelId, runId, now },
      );
    }
    const clusters = await replaceSemanticClusters(
      links,
      embeddingModelId,
      runId,
    );
    notifyJournalChanged();
    response.json({
      model: embeddingModelId,
      entries: vectors.size,
      links: links.length,
      clusters,
      runId,
    });
  } catch (error) {
    console.error("Could not refresh the semantic graph:", error);
    response
      .status(500)
      .json({
        error:
          error instanceof Error
            ? error.message
            : "Could not refresh graph clusters.",
      });
  } finally {
    embeddingRefreshes.delete(username);
  }
});

app.post("/api/graph/feedback", async (request, response) => {
  const { sourceId, targetId, decision } = request.body as Record<
    string,
    unknown
  >;
  if (
    typeof sourceId !== "string" ||
    typeof targetId !== "string" ||
    sourceId === targetId ||
    decision !== "reject"
  ) {
    response
      .status(400)
      .json({
        error: "Choose two different entries and reject their suggested link.",
      });
    return;
  }
  try {
    const [left, right] = [sourceId, targetId].sort();
    const pairId = createHash("sha256")
      .update(`${left}\n${right}`)
      .digest("hex");
    const found = await connection.queryAsync(
      "MATCH (a:JournalEntry {id: $left}), (b:JournalEntry {id: $right}) RETURN count(a) + count(b) AS count",
      { left, right },
    );
    const foundCount = Number(found.single().count);
    if (foundCount !== 2) {
      response
        .status(404)
        .json({ error: "One of those entries no longer exists." });
      return;
    }
    await connection.queryAsync(
      "MERGE (feedback:SimilarityFeedback {pairId: $pairId}) SET feedback.sourceId = $left, feedback.targetId = $right, feedback.decision = 'reject', feedback.updatedAt = $now",
      { pairId, left, right, now: new Date().toISOString() },
    );
    await connection.queryAsync(
      "MATCH (a:JournalEntry {id: $left})-[link:SIMILAR_TO]->(b:JournalEntry {id: $right}) DELETE link",
      { left, right },
    );
    const rows = (
      await connection.queryAsync(
        "MATCH (a:JournalEntry)-[link:SIMILAR_TO]->(b:JournalEntry) RETURN a.id AS sourceId, b.id AS targetId, link.score AS score",
      )
    ).rows as SimilarityLink[];
    await replaceSemanticClusters(rows, embeddingModelId, randomUUID());
    notifyJournalChanged();
    response.status(204).end();
  } catch (error) {
    console.error("Could not save graph feedback:", error);
    response
      .status(500)
      .json({ error: "Could not remove that suggested link." });
  }
});

app.get("/api/insights/moods", (_request, response) => {
  try {
    const result = connection.query(
      "MATCH (entry:JournalEntry)-[:FELT]->(mood:Mood) RETURN mood.name AS mood, count(entry) AS entries, collect(entry.title)[0..3] AS examples ORDER BY entries DESC, mood",
    );
    response.json(result.rows);
  } catch (error) {
    console.error("Could not query mood insights:", error);
    response.status(500).json({ error: "Could not query mood insights." });
  }
});

app.post("/api/entries", async (request, response) => {
  const { title, body, entryDate, sourceUrl, topics, mood } =
    request.body as Partial<Entry> & { topics?: unknown; mood?: unknown };
  if (typeof body !== "string" || body.trim().length === 0) {
    response.status(400).json({ error: "Write a few words before saving." });
    return;
  }
  if (
    body.length > 50_000 ||
    (typeof title === "string" && title.length > 160)
  ) {
    response
      .status(400)
      .json({ error: "This entry is longer than the journal allows." });
    return;
  }
  const safeDate =
    typeof entryDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entryDate)
      ? entryDate
      : new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();
  let safeSourceUrl = "";
  if (typeof sourceUrl === "string" && sourceUrl.length <= 2048) {
    try {
      safeSourceUrl = normalizedPageUrl(sourceUrl);
    } catch {
      safeSourceUrl = "";
    }
  }
  const entry: Entry = {
    id: randomUUID(),
    title: typeof title === "string" ? title.trim() : "",
    body: body.trim(),
    entryDate: safeDate,
    createdAt: now,
    updatedAt: now,
    sourceUrl: safeSourceUrl,
  };
  const topicNames = Array.isArray(topics)
    ? [
        ...new Set(
          topics
            .filter((topic): topic is string => typeof topic === "string")
            .map((topic) => topic.trim())
            .filter(Boolean)
            .map((topic) => topic.slice(0, 60)),
        ),
      ].slice(0, 10)
    : [];
  const moodName = typeof mood === "string" ? mood.trim().slice(0, 60) : "";
  const saveKey = safeSourceUrl
    ? `${requestContext.getStore()?.username}:${safeSourceUrl}`
    : "";
  if (saveKey && pagesBeingSaved.has(saveKey)) {
    response.status(409).json({
      error:
        "This page is already being saved. Wait for the first save to finish.",
    });
    return;
  }
  if (saveKey) pagesBeingSaved.add(saveKey);

  try {
    if (safeSourceUrl) {
      const existing = connection.query(
        "MATCH (entry:JournalEntry {sourceUrl: $sourceUrl}) RETURN entry.id AS id, entry.title AS title, entry.body AS body, entry.entryDate AS entryDate, entry.createdAt AS createdAt, entry.updatedAt AS updatedAt, entry.sourceUrl AS sourceUrl LIMIT 1",
        { sourceUrl: safeSourceUrl },
      );
      if (existing.rows.length) {
        response.json({ ...existing.rows[0], alreadySaved: true });
        return;
      }
    }
    await connection.queryAsync(
      "CREATE (entry:JournalEntry {id: $id, title: $title, body: $body, entryDate: $entryDate, createdAt: $createdAt, updatedAt: $updatedAt, sourceUrl: $sourceUrl})",
      entry,
    );
    for (const topic of topicNames) {
      await connection.queryAsync(
        "MERGE (topic:Topic {name: $topic}) WITH topic MATCH (entry:JournalEntry {id: $id}) MERGE (entry)-[:ABOUT]->(topic)",
        { topic, id: entry.id },
      );
    }
    if (moodName) {
      await connection.queryAsync(
        "MERGE (mood:Mood {name: $mood}) WITH mood MATCH (entry:JournalEntry {id: $id}) MERGE (entry)-[:FELT]->(mood)",
        { mood: moodName, id: entry.id },
      );
    }
    notifyJournalChanged();
    response.status(201).json(entry);
  } catch (error) {
    console.error("Could not save journal entry:", error);
    response
      .status(500)
      .json({ error: "Could not save this entry. Please try again." });
  } finally {
    if (saveKey) pagesBeingSaved.delete(saveKey);
  }
});

app.put("/api/entries/:id", async (request, response) => {
  const { title, body, entryDate, topics, mood } =
    request.body as Partial<Entry> & { topics?: unknown; mood?: unknown };
  if (typeof body !== "string" || !body.trim()) {
    response.status(400).json({ error: "Write a few words before saving." });
    return;
  }
  if (
    body.length > 50_000 ||
    (typeof title === "string" && title.length > 160)
  ) {
    response
      .status(400)
      .json({ error: "This entry is longer than the journal allows." });
    return;
  }
  const safeDate =
    typeof entryDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entryDate)
      ? entryDate
      : new Date().toISOString().slice(0, 10);
  try {
    const existing = connection.query(
      "MATCH (entry:JournalEntry {id: $id}) RETURN entry.id AS id LIMIT 1",
      { id: request.params.id },
    );
    if (!existing.rows.length) {
      response.status(404).json({ error: "This entry no longer exists." });
      return;
    }
    const updatedAt = new Date().toISOString();
    await connection.queryAsync(
      "MATCH (entry:JournalEntry {id: $id}) SET entry.title = $title, entry.body = $body, entry.entryDate = $entryDate, entry.updatedAt = $updatedAt",
      {
        id: request.params.id,
        title: typeof title === "string" ? title.trim() : "",
        body: body.trim(),
        entryDate: safeDate,
        updatedAt,
      },
    );
    if (Array.isArray(topics)) {
      const topicNames = [
        ...new Set(
          topics
            .filter((topic): topic is string => typeof topic === "string")
            .map((topic) => topic.trim().slice(0, 60))
            .filter(Boolean),
        ),
      ].slice(0, 10);
      await connection.queryAsync(
        "MATCH (entry:JournalEntry {id: $id})-[relationship:ABOUT]->(:Topic) DELETE relationship",
        { id: request.params.id },
      );
      for (const topic of topicNames) {
        await connection.queryAsync(
          "MERGE (topic:Topic {name: $topic}) WITH topic MATCH (entry:JournalEntry {id: $id}) MERGE (entry)-[:ABOUT]->(topic)",
          { topic, id: request.params.id },
        );
      }
    }
    if (typeof mood === "string") {
      const moodName = mood.trim().slice(0, 60);
      await connection.queryAsync(
        "MATCH (entry:JournalEntry {id: $id})-[relationship:FELT]->(:Mood) DELETE relationship",
        { id: request.params.id },
      );
      if (moodName) {
        await connection.queryAsync(
          "MERGE (mood:Mood {name: $mood}) WITH mood MATCH (entry:JournalEntry {id: $id}) MERGE (entry)-[:FELT]->(mood)",
          { mood: moodName, id: request.params.id },
        );
      }
    }
    notifyJournalChanged();
    const updated = connection.query(
      "MATCH (entry:JournalEntry {id: $id}) RETURN entry.id AS id, entry.title AS title, entry.body AS body, entry.entryDate AS entryDate, entry.createdAt AS createdAt, entry.updatedAt AS updatedAt, entry.isDemo AS isDemo, entry.sourceUrl AS sourceUrl",
      { id: request.params.id },
    );
    response.json(updated.single());
  } catch (error) {
    console.error("Could not update journal entry:", error);
    response.status(500).json({ error: "Could not save your changes." });
  }
});

app.delete("/api/entries/:id", async (request, response) => {
  try {
    const images = connection.query(
      "MATCH (entry:JournalEntry {id: $id})-[:CONTAINS]->(image:ImageAsset) RETURN image.id AS id, image.fileName AS fileName",
      { id: request.params.id },
    ).rows as Array<{ id: string; fileName: string }>;
    await connection.queryAsync(
      "MATCH (entry:JournalEntry {id: $id}) DETACH DELETE entry",
      { id: request.params.id },
    );
    for (const image of images) {
      const stillUsed = connection.query(
        "MATCH (:JournalEntry)-[:CONTAINS]->(image:ImageAsset {id: $id}) RETURN image.id AS id LIMIT 1",
        { id: image.id },
      );
      if (stillUsed.rows.length) continue;
      await connection.queryAsync(
        "MATCH (image:ImageAsset {id: $id}) DETACH DELETE image",
        { id: image.id },
      );
      await unlink(path.join(currentMediaPath(), image.fileName)).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        },
      );
    }
    notifyJournalChanged();
    response.status(204).end();
  } catch (error) {
    console.error("Could not delete journal entry:", error);
    response.status(500).json({ error: "Could not delete this entry." });
  }
});

app.use(
  "/demo",
  express.static(path.join(projectRoot, "demo"), { index: "index.html" }),
);

if (process.env.NODE_ENV === "production") {
  const webRoot = path.join(projectRoot, "dist");
  app.use(express.static(webRoot));
  app.get("/{*path}", (_request, response) =>
    response.sendFile(path.join(webRoot, "index.html")),
  );
}

const server = app.listen(port, host, () => {
  console.log(`Stillnote is listening on ${host}:${port}`);
  console.log(`Per-user journal stores are under ${dataRoot}`);
});

const shutdown = () => {
  console.log("Stopping Stillnote…");
  for (const clients of eventClients.values())
    for (const client of clients) client.end();
  eventClients.clear();
  server.close(() => {
    for (const [username, { database }] of databases) {
      try {
        database.checkpoint();
        console.log(`Relate store checkpointed for ${username}.`);
      } catch (error) {
        console.error(
          `Could not checkpoint the Relate store for ${username}:`,
          error,
        );
      }
    }
  });
};

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
