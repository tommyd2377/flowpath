import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";
import { voiceDatabaseClient, type VoiceDatabaseClient } from "./voice-database";
import { z } from "zod";

import { HeadlineItemSchema } from "./atlas/contracts";
import { withinReportWindow } from "./atlas/server/report-dates";
import { resolveGenerationDatabaseConfig } from "./atlas/server/generation-cache";
import { getAtlasModel, getAtlasResponsesAdapter, resolveAtlasServerMode, type AtlasResponsesAdapter, type AtlasServerMode } from "./atlas/server/openai-client";
import { NewsSourceRepository, fetchNewsCandidates, type NewsCandidate } from "./atlas/server/newscatcher";
import { BRIEFING_CURATION_VERSION, curationFingerprint, RankingFailure, searchBriefing } from "./atlas/server/briefing-search";
export { stableStoryId } from "./atlas/server/briefing-search";
import { FIXTURE_HEADLINES, MAX_CURATED_STORIES, StoryCatalogResponseSchema, type CuratedStory, type StoryCatalogResponse } from "./story-contracts";

export { toStoryHeadline } from "./story-contracts";
export type { CuratedStory, StoryCatalogResponse } from "./story-contracts";

export const STORY_CACHE_TTL_MS = 5 * 60 * 1000;
export const STORY_REFRESH_COOLDOWN_MS = STORY_CACHE_TTL_MS;
export const STORY_RESEARCH_TIMEOUT_MS = 75_000;
export const STORY_HISTORY_LIMIT = 96;
// New searches have their own edition namespace; saved coverage remains
// available during a source migration without bypassing the shared cooldown.
const CATALOG_VERSION = `voice-stories-v8-national-global:${BRIEFING_CURATION_VERSION}`;
// Older editions mixed in municipal reporting. Only their explicitly global
// coverage can serve as a migration fallback; never reintroduce local cards.
const HISTORY_SCOPE = `(version LIKE ? OR ((version LIKE ? OR version LIKE ?)
  AND EXISTS (SELECT 1 FROM json_each(payload_json, '$.items') AS item
    WHERE json_extract(item.value, '$.scope') IN ('global', 'both'))))`;
const historyVersions = () => [`${CATALOG_VERSION}:%`, 'voice-stories-v7-newscatcher:%', 'voice-stories-v5-report-dates:%'];
export const SAVED_BRIEFING_MAX_AGE_MS = 72 * 60 * 60 * 1000;
function logRefreshFailure(stage: string, error: unknown) {
  // Never log raw SDK errors, provider text, feed data, credentials or database URLs.
  const failure = error instanceof RankingFailure ? error : undefined;
  const response = failure?.response;
  const provider = response?.error ?? error;
  const details = provider && typeof provider === "object" ? provider as Record<string, unknown> : {};
  const allowed = (value: unknown, options: string[]) => value == null ? undefined
    : typeof value === "string" && options.includes(value) ? value : "other";
  const name = error instanceof Error ? error.name : "";
  const issue = failure?.issue ?? (name.includes("Timeout") || name === "AbortError" || name === "APIUserAbortError" ? "timeout"
    : name === "APIConnectionError" ? "connection_failed"
    : error instanceof SyntaxError ? "invalid_json" : error instanceof z.ZodError ? "invalid_schema" : "request_failed");
  console.error("[story-catalog] live refresh failed", JSON.stringify({
    stage, issue,
    status: allowed(response?.status, ["completed", "incomplete", "failed", "cancelled", "in_progress", "queued"]),
    reason: allowed(response?.incomplete_details?.reason, ["max_output_tokens", "content_filter", "max_tool_calls"]),
    http: typeof details.status === "number" ? details.status : undefined,
    code: allowed(details.code, ["rate_limit_exceeded", "server_error", "invalid_api_key", "insufficient_quota",
      "model_not_found", "invalid_prompt", "invalid_json_schema", "context_length_exceeded", "analysis_misconfigured", "ECONNRESET", "ETIMEDOUT"]),
    outputTokens: response?.usage?.output_tokens,
    reasoningTokens: response?.usage?.output_tokens_details?.reasoning_tokens,
    skipped: failure?.skipped,
  }));
}

// Keep complete groups intact and leave room for the active preview and research
// snapshot in the larger voice and exploration display frames.
const MAX_STORY_BYTES = 96 * 1024;
const MAX_STORIES_BYTES = 768 * 1024;
const TARGET_STORIES = MAX_CURATED_STORIES;
const STALE_WARNING = "Showing the last curated stories while a fresh selection is unavailable.";
type SavedCatalog = { catalog: StoryCatalogResponse; savedAt: number };
function normalizeSavedCatalog(catalog: StoryCatalogResponse, savedAt: number): StoryCatalogResponse {
  const reusedBriefing = catalog.reusedBriefing ?? catalog.warning === STALE_WARNING;
  const briefingUpdatedAt = catalog.briefingUpdatedAt ?? new Date(
    reusedBriefing || !catalog.curated ? Date.parse(catalog.fetchedAt) : savedAt,
  ).toISOString();
  return { ...catalog, briefingUpdatedAt, reusedBriefing };
}
function freshCatalog(saved: SavedCatalog | null, now: number) {
  // Match the cooldown set by finish(). fetchedAt measures the age of the feed
  // reporting and can precede a successful ranking by minutes or hours.
  if (!saved || !(saved.catalog.reusedBriefing ? withinSavedWindow : withinReportWindow)(saved.catalog.fetchedAt, now)) return null;
  return now - saved.savedAt < STORY_CACHE_TTL_MS
    ? { ...saved.catalog, nextRefreshAt: new Date(saved.savedAt + STORY_CACHE_TTL_MS).toISOString() }
    : null;
}

function currentStory(item: CuratedStory, at: number) {
  return withinReportWindow(item.publishedAt, at) && item.headlines.every(report => withinReportWindow(report.publishedAt, at));
}

// Count distinct, validated stories, never raw feed rows. Preserve editorial
// importance throughout the 24-hour window, including multi-report lead stories.
function briefingItems(ranked: CuratedStory[], at: number, cache?: { previous: CuratedStory[] }) {
  const selected: CuratedStory[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  function add(story: CuratedStory) {
    const keys = [story.id, story.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(),
      ...story.contextSources.map(source => source.url), ...story.headlines.map(report => report.googleNewsUrl)];
    if (keys.some(key => seen.has(key))) return;
    const size = Buffer.byteLength(JSON.stringify(story));
    if (size > MAX_STORY_BYTES || bytes + size > MAX_STORIES_BYTES) return;
    bytes += size;
    keys.forEach(key => seen.add(key));
    selected.push(story);
  }
  for (const [pool, limit] of [[ranked, MAX_CURATED_STORIES], [cache?.previous ?? [], TARGET_STORIES]] as const) {
    for (const story of pool) {
      if (selected.length >= limit) break;
      if (!currentStory(story, at)) continue;
      add(story);
    }
  }
  return selected;
}

function withinSavedWindow(value: unknown, at: number): value is string {
  if (typeof value !== "string" || !z.string().datetime({ offset: true }).safeParse(value).success) return false;
  const age = at - Date.parse(value);
  return age >= 0 && age < SAVED_BRIEFING_MAX_AGE_MS;
}

function savedEdition(catalog: StoryCatalogResponse | null, at: number): StoryCatalogResponse | null {
  if (!catalog?.curated || catalog.complete === false || !withinSavedWindow(catalog.briefingUpdatedAt ?? catalog.fetchedAt, at)) return null;
  const items = catalog.items.filter(item => withinSavedWindow(item.publishedAt, at)
    && item.headlines.every(report => withinSavedWindow(report.publishedAt, at)));
  return items.length ? { ...catalog, items, reusedBriefing: true, stale: true, warning: STALE_WARNING } : null;
}

function fixtureCatalog(now: number): StoryCatalogResponse {
  return {
    ok: true, fetchedAt: new Date(now).toISOString(), stale: false, curated: true, complete: true,
    warning: "Fixture stories: no live feed or AI curation was used.",
    items: FIXTURE_HEADLINES.map((headline, index) => ({
      ...headline, summary: headline.title.replace("Fixture: ", ""),
      whyItMatters: "A fixture story for testing voice exploration without paid API calls.",
      scope: index === 2 ? "global" : "us", headlines: [{ ...headline }], contextSources: [],
    })),
  };
}

function unavailable(now: number): StoryCatalogResponse {
  return {
    ok: true, items: [], fetchedAt: new Date(now).toISOString(), stale: true, complete: true,
    curated: false, warning: "The briefing is temporarily unavailable. Please try again in a few minutes.",
  };
}

const MIGRATION = `
CREATE TABLE IF NOT EXISTS voice_story_catalogs (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS voice_story_catalogs_created ON voice_story_catalogs(created_at);
CREATE TABLE IF NOT EXISTS voice_story_refresh_guard (
  singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
  owner_token TEXT NOT NULL,
  lease_expires_at INTEGER NOT NULL,
  next_allowed_at INTEGER NOT NULL
);`;

export class StoryCatalogRepository {
  private ready: Promise<void> | null = null;
  readonly newsSources: NewsSourceRepository;
  constructor(private readonly client: VoiceDatabaseClient) { this.newsSources = new NewsSourceRepository(client); }
  private initialize() { return this.ready ??= this.client.executeMultiple(MIGRATION).catch(error => { this.ready = null; throw error; }); }
  close() { this.client.close(); }

  async latest(version: string) {
    await this.initialize();
    const result = await this.client.execute({ sql: `SELECT created_at, payload_json FROM voice_story_catalogs
      WHERE version = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`, args: [version] });
    const row = result.rows[0];
    const catalog = this.parse(row?.payload_json);
    const savedAt = Number(row?.created_at);
    return catalog ? { catalog: normalizeSavedCatalog(catalog, savedAt), savedAt } : null;
  }

  async lastSuccessful() {
    await this.initialize();
    const result = await this.client.execute({
      sql: `SELECT version, created_at, payload_json FROM voice_story_catalogs
        WHERE ${HISTORY_SCOPE}
          AND json_extract(payload_json, '$.curated') = 1
          AND COALESCE(json_extract(payload_json, '$.reusedBriefing'), 0) = 0
          AND json_array_length(payload_json, '$.items') > 0
        ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      args: historyVersions(),
    });
    const row = result.rows[0];
    const catalog = this.parse(row?.payload_json);
    if (!catalog) return null;
    const eligible = String(row.version).startsWith(`${CATALOG_VERSION}:`)
      ? catalog : { ...catalog, items: catalog.items.filter(story => story.scope === 'global' || story.scope === 'both') };
    return normalizeSavedCatalog(eligible, Number(row.created_at));
  }

  async refreshState(version: string, owner?: string) {
    await this.initialize();
    // Pin subsequent reads to the original owner's completed catalog.
    const result = await this.client.execute({
      sql: `SELECT guard.owner_token, guard.lease_expires_at, guard.next_allowed_at,
        catalog.payload_json AS final_payload, catalog.created_at AS final_created_at
        FROM voice_story_refresh_guard AS guard
        LEFT JOIN voice_story_catalogs AS catalog
          ON catalog.id = 'catalog:' || COALESCE(?, guard.owner_token) AND catalog.version = ?
        WHERE guard.singleton = 1`,
      args: [owner ?? null, version],
    });
    const row = result.rows[0];
    if (!row) return null;
    const final = this.parse(row.final_payload);
    return { owner: String(row.owner_token), leaseExpiresAt: Number(row.lease_expires_at), nextAllowedAt: Number(row.next_allowed_at), final: final ? normalizeSavedCatalog(final, Number(row.final_created_at)) : null };
  }

  private parse(value: unknown): StoryCatalogResponse | null {
    if (typeof value !== "string") return null;
    try {
      const result = StoryCatalogResponseSchema.safeParse(JSON.parse(value));
      return result.success ? result.data : null;
    } catch { return null; }
  }

  async findStory(id: string) {
    await this.initialize();
    // Retain saved-story navigation across the source migration.
    const result = await this.client.execute({
      sql: `SELECT payload_json FROM voice_story_catalogs WHERE (version LIKE ? OR version LIKE ? OR version LIKE ?) AND instr(payload_json, ?) > 0
        ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      args: [...historyVersions(), JSON.stringify(id)],
    });
    for (const row of result.rows) {
      const story = this.parse(row.payload_json)?.items.find(item => item.id === id);
      if (story) return story;
    }
    return null;
  }

  async claim(owner: string, now: number) {
    await this.initialize();
    // The unversioned singleton survives HMR, model changes, process restarts and parallel requests.
    const result = await this.client.execute({
      sql: `INSERT INTO voice_story_refresh_guard(singleton, owner_token, lease_expires_at, next_allowed_at) VALUES(1, ?, ?, ?)
        ON CONFLICT(singleton) DO UPDATE SET owner_token = excluded.owner_token, lease_expires_at = excluded.lease_expires_at, next_allowed_at = excluded.next_allowed_at
        WHERE voice_story_refresh_guard.lease_expires_at <= ? AND voice_story_refresh_guard.next_allowed_at <= ?`,
      args: [owner, now + STORY_RESEARCH_TIMEOUT_MS + 30_000, now + STORY_REFRESH_COOLDOWN_MS, now, now],
    });
    return result.rowsAffected === 1;
  }

  async finish(owner: string, now: number, version: string, catalog?: StoryCatalogResponse) {
    await this.initialize();
    const statements = [];
    if (catalog) statements.push({
      sql: "INSERT INTO voice_story_catalogs(id, version, created_at, payload_json) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM voice_story_refresh_guard WHERE singleton = 1 AND owner_token = ?)",
      args: [`catalog:${owner}`, version, now, JSON.stringify(catalog), owner],
    });
    statements.push({
      sql: "UPDATE voice_story_refresh_guard SET owner_token = '', lease_expires_at = 0, next_allowed_at = MAX(next_allowed_at, ?) WHERE singleton = 1 AND owner_token = ?",
      args: [now + STORY_REFRESH_COOLDOWN_MS, owner],
    });
    statements.push({ sql: `DELETE FROM voice_story_catalogs WHERE id NOT IN
      (SELECT id FROM voice_story_catalogs ORDER BY created_at DESC, rowid DESC LIMIT ?)
      AND id NOT IN (SELECT id FROM voice_story_catalogs
        WHERE ${HISTORY_SCOPE} AND json_extract(payload_json, '$.curated') = 1
          AND COALESCE(json_extract(payload_json, '$.reusedBriefing'), 0) = 0
          AND json_array_length(payload_json, '$.items') > 0
        ORDER BY created_at DESC, rowid DESC LIMIT 1)`, args: [STORY_HISTORY_LIMIT, ...historyVersions()] });
    await this.client.batch(statements, "write");
  }
}

export function createStoryCatalogService(options: {
  repository: StoryCatalogRepository | (() => StoryCatalogRepository);
  adapter?: AtlasResponsesAdapter;
  candidates?: (signal: AbortSignal) => Promise<{ reports: NewsCandidate[]; fetchedAt: number; partial: boolean }>;
  mode?: () => AtlasServerMode;
  model?: string;
  now?: () => number;
  wait?: (milliseconds: number) => Promise<void>;
}) {
  const now = options.now ?? Date.now;
  const wait = options.wait ?? (milliseconds => new Promise<void>(resolve => setTimeout(resolve, milliseconds)));
  const repository = () => typeof options.repository === "function" ? options.repository() : options.repository;
  type Refresh = { promise: Promise<StoryCatalogResponse>; latest: StoryCatalogResponse | null; observers: Set<(catalog: StoryCatalogResponse) => void> };
  let inFlight: Refresh | null = null;
  let fixture: SavedCatalog | null = null;

  async function joinRefresh(store: StoryCatalogRepository, version: string) {
    let state = await store.refreshState(version);
    if (!state?.owner || state.leaseExpiresAt <= now()) {
      // The owner may have finished between our failed claim and this read.
      return freshCatalog(await store.latest(version), now());
    }
    const owner = state.owner;
    // Include the owner's feed loading before its shared research deadline.
    let budget = Math.min(STORY_RESEARCH_TIMEOUT_MS + 15_000, state.leaseExpiresAt - now());
    const deadline = Date.now() + budget;
    for (;;) {
      if (state.final) return state.final;
      if (state.owner !== owner || state.leaseExpiresAt <= now() || budget <= 0 || Date.now() >= deadline) break;
      const delay = Math.min(1000, budget, state.leaseExpiresAt - now(), deadline - Date.now());
      await wait(delay);
      budget -= delay;
      const next = await store.refreshState(version, owner);
      if (!next) break;
      state = next;
    }
    return null;
  }

  async function curate(store: StoryCatalogRepository, model: string, signal: AbortSignal) {
    const started = Date.now();
    const source = await (options.candidates ? options.candidates(signal) : fetchNewsCandidates({ repository: store.newsSources, signal, now, timeout: STORY_RESEARCH_TIMEOUT_MS - 15000 }));
    const fingerprint = curationFingerprint(source.reports, model);
    const cachedCuration = await store.newsSources.curation(fingerprint);
    if (cachedCuration && cachedCuration.stories.every(story => currentStory(story, now()))) return cachedCuration;
    const curated = await searchBriefing({ adapter: options.adapter ?? getAtlasResponsesAdapter(), model, reports: source.reports, now, signal, timeout: Math.max(1, STORY_RESEARCH_TIMEOUT_MS - (Date.now() - started)) });
    const saved = { ...curated, preparedAt: now(), sourceFetchedAt: source.fetchedAt, skipped: curated.skipped || source.partial };
    await store.newsSources.saveCuration(fingerprint, saved);
    return saved;
  }

  async function refresh(): Promise<StoryCatalogResponse> {
    let mode: AtlasServerMode | null = null;
    try { mode = (options.mode ?? resolveAtlasServerMode)(); } catch { /* Saved stories remain available. */ }
    if (mode === "fixture") {
      const fresh = freshCatalog(fixture, now());
      if (fresh) return fresh;
      const completedAt = now();
      const catalog = { ...fixtureCatalog(completedAt), briefingUpdatedAt: new Date(completedAt).toISOString(), reusedBriefing: false, nextRefreshAt: new Date(completedAt + STORY_CACHE_TTL_MS).toISOString() };
      fixture = { catalog, savedAt: completedAt };
      return catalog;
    }
    return refreshLive(mode).then(currentEdition);
  }

  async function refreshLive(mode: AtlasServerMode | null): Promise<StoryCatalogResponse> {
    let cached: StoryCatalogResponse | null = null;
    let store: StoryCatalogRepository | null = null;
    let model = "";
    try { model = options.model ?? getAtlasModel(); } catch { mode = null; }
    const version = `${CATALOG_VERSION}:${model}`;
    const owner = randomUUID();
    let claimed = false;
    try {
      store = repository();
      const saved = await store.latest(version);
      cached = saved?.catalog?.curated && saved.catalog.items.length ? saved.catalog : await store.lastSuccessful();
      const fresh = freshCatalog(saved, now());
      if (fresh?.items.length) return fresh;
      claimed = await store.claim(owner, now());
    } catch {
      // Without a durable guard, do not dispatch a paid request. Avoid logging
      // database errors, which can contain connection details.
      console.error("[story-catalog] shared catalog storage unavailable");
      store = null;
    }
    let stage = "join";
    try {
      if (!claimed && store && mode) {
        const joined = await joinRefresh(store, version);
        if (joined && (joined.items.length || !cached)) return joined;
        const state = await store.refreshState(version);
        if (cached && state && !state.owner && state.nextAllowedAt > now()) {
          // A refresh just before midnight still owns the cooldown.
          const nextRefreshAt = new Date(state.nextAllowedAt).toISOString();
          return { ...(savedEdition(cached, now()) ?? unavailable(now())), nextRefreshAt };
        }
      }
      if (!claimed || !store || !mode) throw new Error("The briefing is unavailable.");
      stage = "search";
      const signal = AbortSignal.timeout(STORY_RESEARCH_TIMEOUT_MS);
      const curated = await curate(store, model, signal);
      stage = "catalog";
      const completedAt = now();
      const previous = cached?.curated && cached.complete !== false && withinReportWindow(cached.fetchedAt, completedAt) ? cached.items : [];
      if (!curated.stories.some(story => currentStory(story, completedAt))) {
        throw new Error("No current reporting is available.");
      }
      const selection = briefingItems(curated.stories, completedAt, { previous });
      const catalog = StoryCatalogResponseSchema.parse({ ok: true, items: selection, fetchedAt: new Date(curated.sourceFetchedAt).toISOString(), briefingUpdatedAt: new Date(curated.preparedAt).toISOString(), reusedBriefing: false, nextRefreshAt: new Date(completedAt + STORY_CACHE_TTL_MS).toISOString(), stale: false, curated: true, complete: true, warning: curated.skipped ? "Some story groups could not be included in this selection." : null });
      stage = "save";
      await store.finish(owner, completedAt, version, catalog);
      return catalog;
    } catch (error) {
      logRefreshFailure(stage, error);
      const completedAt = now();
      // Only a complete, previously approved edition can survive an outage.
      // Never convert raw third-party text into a fallback catalog.
      let fallback = savedEdition(cached, completedAt) ?? unavailable(completedAt);
      if (claimed && store) {
        try {
          fallback = { ...fallback, nextRefreshAt: new Date(completedAt + STORY_REFRESH_COOLDOWN_MS).toISOString() };
          await store.finish(owner, completedAt, version, fallback);
        } catch { /* Reservation retains its durable cooldown even if persistence fails. */ }
      }
      return fallback;
    }
  }

  // Fresh editions use the 24-hour report window. Explicitly saved outage
  // editions retain their original dates for at most 72 hours.
  function currentEdition(catalog: StoryCatalogResponse) {
    if (!catalog.curated) return catalog;
    const at = now();
    if (catalog.reusedBriefing && catalog.stale) return savedEdition(catalog, at) ?? { ...unavailable(at), nextRefreshAt: catalog.nextRefreshAt };
    const items = withinReportWindow(catalog.fetchedAt, at) ? briefingItems(catalog.items, at) : [];
    if (items.length) return { ...catalog, items };
    return savedEdition(catalog, at) ?? { ...unavailable(at), nextRefreshAt: catalog.nextRefreshAt };
  }

  async function getStories(signal?: AbortSignal, onUpdate?: (catalog: StoryCatalogResponse) => void) {
    signal?.throwIfAborted();
    if (!inFlight) {
      const refreshState: Refresh = { promise: null as unknown as Promise<StoryCatalogResponse>, latest: null, observers: new Set() };
      const publish = (catalog: StoryCatalogResponse) => {
        refreshState.latest = catalog;
        for (const observer of refreshState.observers) {
          try { observer(catalog); } catch { /* An observer cannot interrupt shared catalog work. */ }
        }
      };
      refreshState.promise = refresh().then(catalog => { publish(catalog); return catalog; }).finally(() => { if (inFlight === refreshState) inFlight = null; });
      inFlight = refreshState;
    }
    // A disconnected page must not cancel a catalog refresh shared with other visitors.
    const shared = inFlight;
    if (onUpdate) {
      shared.observers.add(onUpdate);
      if (shared.latest) {
        try { onUpdate(shared.latest); } catch { /* Observer errors belong to the subscriber. */ }
      }
    }
    let onAbort: (() => void) | undefined;
    try {
      if (!signal) return await shared.promise;
      return await Promise.race([shared.promise, new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) onAbort();
      })]);
    } finally {
      if (onUpdate) shared.observers.delete(onUpdate);
      if (onAbort) signal?.removeEventListener("abort", onAbort);
    }
  }

  async function getStoryById(id: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (!HeadlineItemSchema.shape.id.safeParse(id).success) return null;
    try {
      if ((options.mode ?? resolveAtlasServerMode)() === "fixture") return fixtureCatalog(now()).items.find(item => item.id === id) ?? null;
    } catch { /* A saved story remains available even when new analysis is disabled. */ }
    try {
      const saved = await repository().findStory(id);
      signal?.throwIfAborted();
      if (saved && withinSavedWindow(saved.publishedAt, now()) && saved.headlines.every(report => withinSavedWindow(report.publishedAt, now()))) return saved;
    } catch { signal?.throwIfAborted(); }
    return null;
  }
  return { getStories, getStoryById };
}

let catalogRepository: StoryCatalogRepository | null = null;
function getRepository() {
  if (!catalogRepository) {
    const config = resolveGenerationDatabaseConfig();
    if (config.local) mkdirSync(path.resolve(process.cwd(), "data"), { recursive: true });
    catalogRepository = new StoryCatalogRepository(voiceDatabaseClient(createClient({ url: config.url, authToken: config.authToken, timeout: 5000 }), !config.local));
  }
  return catalogRepository;
}
// Next can load this module separately for the browser stream and realtime
// routes. Share their completed catalog refresh within this server process.
const catalogGlobal = globalThis as typeof globalThis & { flowpathStoryCatalogV9?: ReturnType<typeof createStoryCatalogService> };
const storyCatalog = catalogGlobal.flowpathStoryCatalogV9 ??= createStoryCatalogService({ repository: getRepository });
export const getVoiceStories = (signal?: AbortSignal, onUpdate?: (catalog: StoryCatalogResponse) => void) => storyCatalog.getStories(signal, onUpdate);
export const getVoiceStoryById = (id: string, signal?: AbortSignal) => storyCatalog.getStoryById(id, signal);
