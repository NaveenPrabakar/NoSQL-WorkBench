import express from "express";
import { rateLimit } from "express-rate-limit";
import path from "node:path";
import crypto from "node:crypto";
import { studioService } from "../core/service";
import { exportFile, newUploadPath, registerUpload, startSweeper } from "../core/transfer";
import { configureOpLog } from "../core/oplog";
import { configureConnectionStore, passphraseBox } from "../core/connections";
import { configureQueryStore } from "../core/queries";
import { loadServerConfig } from "./config";
import { createAuthFailureRateLimiter } from "./auth-rate-limit";
import { fetchWithTimeout, ProviderTimeoutError } from "../core/provider-http";
import { WebSessionLock } from "../core/web-session-lock";
import { sanitizeUploadFilename, UploadAbortedError, UploadTooLargeError, writeUploadBody } from "../core/web-upload";

const config = loadServerConfig(process.env);
// Saved connections live in DATA_DIR. Keys are only stored (AES-256-GCM) when STUDIO_SECRET is set.
configureConnectionStore({ file: path.join(process.env.DATA_DIR ?? "./data", "connections.json"), box: passphraseBox(process.env.STUDIO_SECRET) });

configureOpLog(path.join(process.env.DATA_DIR ?? "./data", "operations.jsonl"));
configureQueryStore(path.join(process.env.DATA_DIR ?? "./data", "queries.json"));
startSweeper();
const app = express();
app.disable("x-powered-by");

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cache-Control", "no-store");
  next();
});

const configuredAuthToken = process.env.STUDIO_AUTH_TOKEN?.trim() ?? "";
const webSessionIdleMs = 30 * 60_000;
const webSessionCookie = "nosql-studio-session";
const webSessionLock = new WebSessionLock(webSessionIdleMs, async () => {
  const result = await studioService.closeConnection();
  if (!result.ok) throw new Error(`Could not close the expired web session connection: ${result.error}`);
});
const authMatches = (candidate: string): boolean => {
  if (!configuredAuthToken) return true;
  const supplied = Buffer.from(candidate);
  const expected = Buffer.from(configuredAuthToken);
  return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
};
const authFailureRateLimiter = createAuthFailureRateLimiter(config.authRateLimitMax, config.authRateLimitWindowMs);

app.use("/api", (req, res, next) => {
  const key = req.ip ?? "unknown";
  const candidate = String(req.headers["x-studio-auth"] ?? "");
  if (!authMatches(candidate)) {
    const retryAfter = authFailureRateLimiter.recordFailure(key);
    if (retryAfter !== undefined) {
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({ ok: false, error: "Too many authentication attempts. Try again later." });
      return;
    }
    res.status(401).json({ ok: false, error: "Authentication required" });
    return;
  }
  authFailureRateLimiter.reset(key);
  next();
});

app.use("/api", async (req, res, next) => {
  const cookie = (req.headers.cookie ?? "").split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${webSessionCookie}=`))?.slice(webSessionCookie.length + 1);
  const sessionId = cookie && /^[A-Za-z0-9_-]{43}$/.test(cookie)
    ? cookie
    : crypto.randomBytes(32).toString("base64url");
  try {
    if (!await webSessionLock.acquire(sessionId)) {
      res.status(409).json({ ok: false, error: "Another browser session is active. Web mode supports one active browser session at a time." });
      return;
    }
  } catch (error) {
    console.error("Could not expire the inactive web session", error instanceof Error ? error.message : error);
    res.status(503).json({ ok: false, error: "The previous web session could not be closed. Try again shortly." });
    return;
  }
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${webSessionCookie}=${sessionId}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(webSessionIdleMs / 1000)}${secure}`);
  res.once("finish", () => webSessionLock.release(sessionId));
  next();
});
const webSessionSweeper = setInterval(() => {
  webSessionLock.expireIfIdle().catch((error: unknown) => {
    console.error("Could not expire the inactive web session", error instanceof Error ? error.message : error);
  });
}, 60_000);
webSessionSweeper.unref();

const authCheckRateLimiter = rateLimit({
  windowMs: config.rateLimitWindowMs,
  limit: config.rateLimitMax,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { ok: false, error: "Too many authentication checks. Try again later." },
});
app.get("/api/auth/check", authCheckRateLimiter, (_req, res) => {
  res.json({ ok: true, authRequired: Boolean(configuredAuthToken) });
});

type RateBucket = { count: number; resetAt: number };
const rateBuckets = new Map<string, RateBucket>();
app.use("/api", (req, res, next) => {
  if (req.method !== "POST") return next();
  const now = Date.now();
  const windowMs = config.rateLimitWindowMs;
  const limit = config.rateLimitMax;
  for (const [bucketKey, stale] of rateBuckets) {
    if (now >= stale.resetAt) rateBuckets.delete(bucketKey);
  }
  const key = req.ip ?? "unknown";
  const bucket = rateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
  } else if (bucket.count >= limit) {
    res.setHeader("Retry-After", String(Math.ceil((bucket.resetAt - now) / 1000)));
    res.status(429).json({ ok: false, error: "Too many requests" });
    return;
  } else {
    bucket.count += 1;
  }
  next();
});

app.use(express.json({ limit: "5mb" }));

const route = (
  handler: (req: express.Request, res: express.Response) => Promise<unknown> | unknown,
): express.RequestHandler => (req, res, next) => {
  Promise.resolve(handler(req, res)).catch(next);
};

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
const isChatMessage = (message: unknown): message is ChatMessage => {
  if (!message || typeof message !== "object") return false;
  const candidate = message as { role?: unknown; content?: unknown };
  return (candidate.role === "system" || candidate.role === "user" || candidate.role === "assistant") &&
    typeof candidate.content === "string";
};
app.get("/api/ai/config", route((_req, res) => res.json({
  openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
  gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
})));
app.post("/api/ai/chat", route(async (req, res) => {
  const { provider, model, messages } = req.body ?? {};
  if ((provider !== "openai" && provider !== "gemini") || typeof model !== "string" ||
      !model.trim() || !Array.isArray(messages) || !messages.every(isChatMessage)) {
    res.status(400).json({ error: { message: "A provider, model, and valid chat messages are required." } });
    return;
  }
  if (!messages.some((message) => message.role === "user")) {
    res.status(400).json({ error: { message: "At least one user message is required." } });
    return;
  }
  const apiKey = provider === "openai" ? process.env.OPENAI_API_KEY?.trim() : process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    res.status(503).json({ error: { message: `${provider === "openai" ? "OpenAI" : "Gemini"} API key is not configured on the server.` } });
    return;
  }
  try {
    if (provider === "openai") {
      const response = await fetchWithTimeout("OpenAI", "https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: model.trim(), messages }),
      }, config.aiProviderTimeoutMs);
      const data: unknown = await response.json();
      res.status(response.status).json(data);
      return;
    }

    const systemInstruction = messages.filter((message) => message.role === "system").map((message) => message.content).join("\n\n");
    const contents = messages
      .filter((message) => message.role !== "system")
      .map((message) => ({
        role: message.role === "assistant" ? "model" : "user",
        parts: [{ text: message.content }],
      }));
    while (contents[0]?.role === "model") contents.shift();
    const response = await fetchWithTimeout("Gemini", `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.trim())}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
        contents,
      }),
    }, config.aiProviderTimeoutMs);
    const data = await response.json() as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
      error?: { message?: string };
    };
    if (!response.ok) {
      res.status(response.status).json({ error: { message: data.error?.message ?? `Gemini request failed (HTTP ${response.status}).` } });
      return;
    }
    const answer = data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("");
    if (!answer?.trim()) {
      res.status(502).json({ error: { message: "Gemini returned no answer." } });
      return;
    }
    res.json({ choices: [{ message: { content: answer } }] });
  } catch (error) {
    const providerName = provider === "openai" ? "OpenAI" : "Gemini";
    if (error instanceof ProviderTimeoutError) {
      res.status(504).json({ error: { message: `${providerName} request timed out.` } });
      return;
    }
    res.status(502).json({ error: { message: `${providerName} is temporarily unavailable.` } });
  }
}));

app.post("/api/connection/test", route(async (req, res) => res.json(await studioService.testConnection(req.body))));
app.post("/api/connection/open", route(async (req, res) => res.json(await studioService.openConnection(req.body))));
app.post("/api/connection/close", route(async (_req, res) => res.json(await studioService.closeConnection())));
app.post("/api/table/describe", route(async (req, res) => res.json(await studioService.describeTable(req.body?.name))));
app.post("/api/table/recovery-status", route(async (req, res) => res.json(await studioService.getRecoveryStatus(req.body?.table))));
app.post("/api/table/backups", route(async (req, res) => res.json(await studioService.listBackups(req.body?.table))));
app.post("/api/table/pitr", route(async (req, res) => res.json(await studioService.updatePointInTimeRecovery(req.body?.table, req.body?.enabled))));
app.post("/api/table/backup-create", route(async (req, res) => res.json(await studioService.createBackup(req.body?.table, req.body?.backupName))));
app.post("/api/table/backup-delete", route(async (req, res) => res.json(await studioService.deleteBackup(req.body?.table, req.body?.backupArn))));
app.post("/api/table/backup-restore", route(async (req, res) => res.json(await studioService.restoreBackup(req.body?.table, req.body?.backupArn, req.body?.targetTable))));
app.post("/api/table/pitr-restore", route(async (req, res) => res.json(await studioService.restorePointInTime(req.body?.table, req.body?.targetTable, req.body?.restoreDateTime))));
app.post("/api/mongo/indexes", route(async (req, res) => res.json(await studioService.mongoIndexes(req.body?.collection))));
app.post("/api/mongo/create-index", route(async (req, res) => res.json(await studioService.mongoCreateIndex(req.body?.collection, req.body?.spec))));
app.post("/api/mongo/drop-index", route(async (req, res) => res.json(await studioService.mongoDropIndex(req.body?.collection, req.body?.name, req.body?.confirmName))));
app.post("/api/mongo/aggregate", route(async (req, res) => res.json(await studioService.mongoAggregate(req.body))));
app.post("/api/mongo/cancel-aggregate", route(async (req, res) => res.json(await studioService.mongoCancelAggregate(req.body?.requestId))));
app.post("/api/mongo/document", route(async (req, res) => res.json(await studioService.mongoGetDocument(req.body?.collection, req.body?.id))));
app.post("/api/mongo/change-document", route(async (req, res) => res.json(await studioService.mongoChangeDocument(req.body))));
app.post("/api/mongo/find", route(async (req, res) => res.json(await studioService.mongoFind(req.body))));
app.post("/api/mongo/close-cursor", route(async (req, res) => res.json(await studioService.mongoCloseCursor(req.body?.token))));
app.post("/api/mongo/catalog", route(async (req, res) => res.json(await studioService.mongoCatalog(req.body?.database))));
app.post("/api/cassandra/keyspaces", route(async (_req, res) => res.json(await studioService.cassandraKeyspaces())));
app.post("/api/cassandra/tables", route(async (req, res) => res.json(await studioService.cassandraTables(req.body?.keyspace))));
app.post("/api/cassandra/describe-table", route(async (req, res) => res.json(await studioService.cassandraDescribeTable(req.body?.keyspace, req.body?.table))));
app.post("/api/cassandra/query", route(async (req, res) => res.json(await studioService.cassandraSelect(req.body))));
app.post("/api/redis/scan", route(async (req, res) => res.json(await studioService.redisScan(req.body))));
app.post("/api/redis/catalog", route(async (_req, res) => res.json(await studioService.redisCatalog())));
app.post("/api/redis/edit-snapshot", route(async (req, res) => res.json(await studioService.redisEditSnapshot(req.body))));
app.post("/api/redis/inspect-stream", route(async (req, res) => res.json(await studioService.redisInspectStream(req.body))));
app.post("/api/redis/stream-pending", route(async (req, res) => res.json(await studioService.redisStreamPending(req.body))));
app.post("/api/redis/set-expiration", route(async (req, res) => res.json(await studioService.redisSetExpiration(req.body?.key, req.body?.expiration))));
app.post("/api/redis/change-key", route(async (req, res) => res.json(await studioService.redisChangeKey(req.body))));
app.post("/api/redis/read-value", route(async (req, res) => res.json(await studioService.redisReadValue(req.body))));
app.post("/api/redis/describe", route(async (req, res) => res.json(await studioService.redisDescribe(req.body))));
app.post("/api/redis/select-database", route(async (req, res) => res.json(await studioService.redisSelectDatabase(req.body?.database))));
app.post("/api/table/list", route(async (_req, res) => res.json(await studioService.listTables())));
app.post("/api/items/query", route(async (req, res) => res.json(await studioService.queryItems(req.body))));
app.post("/api/items/search-vectors", route(async (req, res) => res.json(await studioService.searchVectors(req.body))));
app.post("/api/ai/embeddings", route(async (req, res) => res.json(await studioService.createEmbedding(req.body))));
app.post("/api/items/put", route(async (req, res) => res.json(await studioService.putItem(req.body?.table, req.body?.item))));
app.post("/api/items/delete", route(async (req, res) => res.json(await studioService.deleteItem(req.body?.table, req.body?.key))));
app.post("/api/ops/list", route(async (req, res) => res.json(await studioService.listOperations(req.body?.limit))));
app.post("/api/ops/restore", route(async (req, res) => res.json(await studioService.restoreOperation(req.body?.id))));
app.post("/api/ops/clear", route(async (_req, res) => res.json(await studioService.clearOperations())));
app.post("/api/table/create", route(async (req, res) => res.json(await studioService.createTable(req.body))));
app.post("/api/table/alter", route(async (req, res) => res.json(await studioService.alterTable(req.body?.table, req.body?.change))));
app.post("/api/table/delete", route(async (req, res) => res.json(await studioService.deleteTable(req.body?.table, req.body?.confirmName))));
app.post("/api/stmt/execute", route(async (req, res) => res.json(await studioService.executeStatement(req.body))));
app.post("/api/export/start", route(async (req, res) => res.json(await studioService.startExport(req.body))));
app.post("/api/job/status", route(async (req, res) => res.json(await studioService.jobStatus(req.body?.id))));
app.post("/api/job/cancel", route(async (req, res) => res.json(await studioService.cancelJob(req.body?.id))));
app.post("/api/import/preview", route(async (req, res) => res.json(await studioService.previewImport(req.body?.uploadId, req.body?.table))));
app.post("/api/import/start", route(async (req, res) => res.json(await studioService.startImport(req.body?.uploadId, req.body?.table))));

// The browser streams the raw file body here; it is written straight to a temp file (never held in memory).
app.post("/api/import/upload", route((req, res) => {
  const name = sanitizeUploadFilename(req.headers["x-file-name"]);
  const { uploadId, path: file } = newUploadPath();
  const maxMb = config.maxUploadMb;
  return writeUploadBody(req, file, maxMb * 1048576)
    .then((size) => {
      if (!res.destroyed) res.json({ ok: true, data: registerUpload(uploadId, file, name, size, true) });
    })
    .catch((error: unknown) => {
      if (error instanceof UploadTooLargeError) {
        if (!res.destroyed) res.status(413).json({ ok: false, error: `File is larger than ${maxMb} MB` });
        return;
      }
      if (error instanceof UploadAbortedError || req.aborted) {
        if (!res.destroyed && !res.headersSent) res.status(400).json({ ok: false, error: "Upload was interrupted before it completed." });
        return;
      }
      console.error("Web import upload failed", error instanceof Error ? error.message : error);
      if (!res.destroyed && !res.headersSent) res.status(500).json({ ok: false, error: "Could not save uploaded file." });
    });
}));
app.get("/api/export/:id/download", route((req, res) => {
  try { const f = exportFile(req.params.id); res.download(f.path, f.fileName); } catch (e) { res.status(404).send((e as Error).message); }
}));
app.post("/api/connections/list", route(async (_req, res) => res.json(await studioService.listConnections())));
app.post("/api/connections/save", route(async (req, res) => res.json(await studioService.saveConnection(req.body))));
app.post("/api/connections/duplicate", route(async (req, res) => res.json(await studioService.duplicateConnection(req.body?.id, req.body?.newId, req.body?.name))));
app.post("/api/connections/delete", route(async (req, res) => res.json(await studioService.deleteConnection(req.body?.id))));
app.post("/api/queries/list", route(async (_req, res) => res.json(await studioService.listQueries())));
app.post("/api/queries/save", route(async (req, res) => res.json(await studioService.saveQuery(req.body))));
app.post("/api/queries/delete", route(async (req, res) => res.json(await studioService.deleteQuery(req.body?.id))));
app.get("/healthz", (_req, res) => res.send("ok"));

app.use(express.static(process.env.STATIC_DIR ?? path.join(__dirname, "../dist")));
app.use("/api", (_req, res) => res.status(404).json({ ok: false, error: "API route not found" }));
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (res.headersSent) {
    _next(error);
    return;
  }
  if (error instanceof SyntaxError) {
    res.status(400).json({ ok: false, error: "Invalid JSON request body" });
    return;
  }
  console.error("Unhandled request error", error instanceof Error ? error.stack : error);
  res.status(500).json({ ok: false, error: "Internal server error" });
});

const host = process.env.HOST ?? "127.0.0.1";
app.listen(config.port, host, () => console.log(`NoSQL Studio → http://${host}:${config.port}`));
