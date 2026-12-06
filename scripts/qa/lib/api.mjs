/**
 * HTTP API client + deterministic QA fixture for Ponica.
 *
 * Contract source: docs/api-contract.md, packages/shared/src/schemas.ts. The client is
 * intentionally tiny (Node 22 fetch, manual cookie jar) so seeding has no extra deps.
 *
 * The seeded world is designed so the dashboard has real, contract-derived state:
 *   - batch "A" (Kangkung, started 20 days ago, planned next crop Sawi):
 *       zero-gap germination due 5 days ago → hero `dueNow`
 *       AB top-up overdue 13 days
 *   - batch "B" (Sawi, started 31 days ago): harvest overdue 1 day
 *   - batch "C" (Bayam, started 3 days ago): healthy, no task
 * Dates are derived from the shared scheduler contract, never hardcoded strings.
 */
import {
  QA_ACCOUNT,
  QA_CLAIMED_MEMBER,
  QA_MEMBER,
  sleep,
} from "./config.mjs";

export const DAY_MS = 86_400_000;
export const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;

export function startOfMytDay(ts) {
  return Math.floor((ts + MYT_OFFSET_MS) / DAY_MS) * DAY_MS - MYT_OFFSET_MS;
}

export function addMytDays(ts, days) {
  return startOfMytDay(ts) + days * DAY_MS;
}

export function mytDateKey(ts) {
  return new Date(ts + MYT_OFFSET_MS).toISOString().slice(0, 10);
}

export class ApiError extends Error {
  constructor(message, { status = 0, code = "NETWORK", body = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export class ApiClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.cookie = null;
    this.calls = [];
  }

  async request(method, pathName, body, { headers = {}, raw = false } = {}) {
    const url = `${this.baseUrl}${pathName}`;
    const requestHeaders = { accept: "application/json", ...headers };
    let payload;
    if (body !== undefined && !raw && !(body instanceof FormData)) {
      requestHeaders["content-type"] = "application/json";
      payload = JSON.stringify(body);
    } else {
      payload = body;
    }
    if (this.cookie) requestHeaders.cookie = this.cookie;

    const started = Date.now();
    let response;
    try {
      response = await fetch(url, {
        method,
        headers: requestHeaders,
        body: payload,
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      this.record(method, pathName, 0, Date.now() - started, null);
      throw new ApiError(`${method} ${pathName} network failure: ${error.message}`, {
        status: 0,
        code: "NETWORK",
      });
    }
    const setCookies =
      typeof response.headers.getSetCookie === "function"
        ? response.headers.getSetCookie()
        : [response.headers.get("set-cookie")].filter(Boolean);
    for (const setCookie of setCookies) {
      const match = /^([^=;]+=[^;]*)/.exec(setCookie);
      if (match) this.cookie = match[1];
    }

    const text = await response.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    this.record(method, pathName, response.status, Date.now() - started, json);
    if (!response.ok) {
      const code = json?.error?.code || `HTTP_${response.status}`;
      const message = json?.error?.message || `${method} ${pathName} → ${response.status}`;
      throw new ApiError(message, { status: response.status, code, body: json });
    }
    return { status: response.status, json, text };
  }

  record(method, pathName, status, ms, json) {
    this.calls.push({ method, path: pathName, status, ms, errorCode: json?.error?.code ?? null });
    if (this.calls.length > 200) this.calls.shift();
  }

  get(pathName) {
    return this.request("GET", pathName).then((r) => r.json);
  }
  post(pathName, body) {
    return this.request("POST", pathName, body).then((r) => r.json ?? null);
  }
  patch(pathName, body) {
    return this.request("PATCH", pathName, body).then((r) => r.json ?? null);
  }
  delete(pathName) {
    return this.request("DELETE", pathName).then((r) => r.json ?? null);
  }

  /* ---- typed helpers (contract §Auth/Systems/Batches/Settings) ---- */
  session() {
    return this.get("/api/auth/session");
  }
  signUp(input) {
    return this.post("/api/auth/sign-up", input);
  }
  signIn(input) {
    return this.post("/api/auth/sign-in", input);
  }
  identify(input) {
    return this.post("/api/auth/identify", input);
  }
  setPassword(input) {
    return this.post("/api/auth/set-password", input);
  }
  signOut() {
    return this.post("/api/auth/sign-out", {});
  }
  dashboard() {
    return this.get("/api/dashboard");
  }
  systems() {
    return this.get("/api/systems");
  }
  system(id) {
    return this.get(`/api/systems/${id}`);
  }
  createSystem(input) {
    return this.post("/api/systems", input);
  }
  crops() {
    return this.get("/api/crops");
  }
  createCrop(input) {
    return this.post("/api/crops", input);
  }
  batches(status = "all") {
    return this.get(`/api/batches?status=${encodeURIComponent(status)}`);
  }
  batch(id) {
    return this.get(`/api/batches/${id}`);
  }
  createBatch(input) {
    return this.post("/api/batches", input);
  }
  updateBatch(id, input) {
    return this.patch(`/api/batches/${id}`, input);
  }
  advanceStage(id, input) {
    return this.patch(`/api/batches/${id}/stage`, input);
  }
  abTopUp(id, input = {}) {
    return this.post(`/api/batches/${id}/ab-topup`, input);
  }
  addNote(id, note) {
    return this.post(`/api/batches/${id}/notes`, { note });
  }
  startNursery(id, input = {}) {
    return this.post(`/api/batches/${id}/start-nursery`, input);
  }
  logs(id) {
    return this.get(`/api/batches/${id}/logs`);
  }
  settings() {
    return this.get("/api/settings");
  }
  updateSettings(input) {
    return this.patch("/api/settings", input);
  }
  version() {
    return this.get("/api/version");
  }
  /* ---- owner-managed household members (invite-only model) ---- */
  users() {
    return this.get("/api/users");
  }
  addUser(input) {
    return this.post("/api/users", input);
  }
  /**
   * Owner-only removal. The API requires a literal `{confirm:"DELETE"}` JSON body; a bare
   * DELETE (no body / text/plain) is a 400 INVALID_INPUT and must not remove anything.
   */
  removeUser(id, body = { confirm: "DELETE" }) {
    return this.request("DELETE", `/api/users/${id}`, body).then((response) => response.json ?? null);
  }
}

const sleepFn = sleep;

/**
 * Authenticate against a possibly-fresh worker: create the owner account when the
 * instance has no users, otherwise sign in. Returns the client with a live cookie.
 */
export async function ensureOwner(client, { account = QA_ACCOUNT } = {}) {
  const session = await client.session();
  if (session.authenticated) return { mode: "session", session };
  if (session.hasUsers === false) {
    try {
      const auth = await client.signUp({
        email: account.email,
        password: account.password,
        name: account.name,
        locale: "ms",
      });
      return { mode: "sign-up", auth };
    } catch (error) {
      if (error.code !== "SIGNUPS_LOCKED" && error.code !== "EMAIL_TAKEN") throw error;
    }
  }
  const auth = await client.signIn({ email: account.email, password: account.password });
  return { mode: "sign-in", auth };
}

/* ------------------- household invite fixture helpers ------------------- */

/** Shareable claim link the owner UI shows once: `/masuk?email=…&invite=…`. */
export function inviteLinkFor(baseUrl, email, inviteToken) {
  const url = new URL("/masuk", baseUrl);
  url.searchParams.set("email", email);
  url.searchParams.set("invite", inviteToken);
  return url.toString();
}

/** `POST /api/users` must return the one-time claim material exactly once. */
export function assertInviteResponse(created, email) {
  if (!created || !created.user) {
    throw new Error(`POST /api/users did not return { user } for ${email}`);
  }
  if (typeof created.inviteToken !== "string" || created.inviteToken.length < 16) {
    throw new Error(
      `POST /api/users did not return a one-time inviteToken for ${email} (got ${typeof created.inviteToken})`,
    );
  }
  if (typeof created.inviteExpiresAt !== "number" || created.inviteExpiresAt <= Date.now()) {
    throw new Error(
      `POST /api/users returned an invalid inviteExpiresAt for ${email}: ${created.inviteExpiresAt}`,
    );
  }
  if (created.user.status !== "invited") {
    throw new Error(`provisioned member ${email} status=${created.user.status}, expected invited`);
  }
  return created;
}

async function findUserByEmail(client, email) {
  const listing = await client.users();
  return (listing.users || []).find((user) => user.email === email) || null;
}

/**
 * Ensure the audit's invited member exists. Returns the account plus the raw invite token
 * when this seed run created it — the server only ever returns the token once, so a kept
 * state dir can only provide the (retrievable) invited status for the audit state.
 */
async function ensureInvitedMember(client, { email, name }) {
  const existing = await findUserByEmail(client, email);
  if (existing && existing.status === "invited") {
    return {
      user: existing,
      inviteToken: null,
      inviteExpiresAt: null,
      created: false,
      tokenNote: "kept state: invite token is hash-only server-side and cannot be re-read",
    };
  }
  if (existing) {
    // Claimed by an earlier kept state: the audit needs an unclaimed account, so remove it
    // (the QA household is isolated and a member owns no garden rows) and re-invite.
    await client.removeUser(existing.id);
  }
  const created = assertInviteResponse(
    await client.addUser({ email, name }),
    email,
  );
  return {
    user: created.user,
    inviteToken: created.inviteToken,
    inviteExpiresAt: created.inviteExpiresAt,
    created: true,
    tokenNote: "one-time invite token captured",
  };
}

/**
 * Ensure a second fixture member is claimed end-to-end through the real contract:
 * provision with a token, claim via `POST /api/auth/set-password {email,password,inviteToken}`,
 * verify the new session and prove the token cannot be replayed.
 */
async function ensureClaimedMember(client, baseUrl, { email, name, password }) {
  const existing = await findUserByEmail(client, email);
  if (existing && existing.status === "active") {
    return { user: existing, claimedNow: false, replayStatus: null };
  }
  if (existing) await client.removeUser(existing.id);

  const created = assertInviteResponse(await client.addUser({ email, name }), email);
  const claimer = new ApiClient(baseUrl);
  const auth = await claimer.setPassword({ email, password, inviteToken: created.inviteToken });
  if (!auth?.user || auth.user.email !== email || auth.user.status !== "active") {
    throw new Error(`POST /api/auth/set-password did not activate the claimed member ${email}`);
  }
  if (!claimer.cookie || !claimer.cookie.includes("=")) {
    throw new Error(`POST /api/auth/set-password did not establish a session for ${email}`);
  }
  const claimedSession = await claimer.session();
  if (claimedSession.authenticated !== true || claimedSession.user?.id !== auth.user.id) {
    throw new Error(`claimed member ${email} session is not authenticated`);
  }

  // Single use: the same token must be rejected after the successful claim.
  let replayStatus = null;
  try {
    await new ApiClient(baseUrl).setPassword({
      email,
      password: `${password}-replay`,
      inviteToken: created.inviteToken,
    });
  } catch (error) {
    replayStatus = error.status ?? null;
  }
  if (replayStatus !== 404) {
    throw new Error(`replayed invite token for ${email} → ${replayStatus}, expected 404`);
  }

  const claimed = await findUserByEmail(client, email);
  if (!claimed || claimed.status !== "active") {
    throw new Error(`claimed member ${email} not listed as active by GET /api/users`);
  }
  return { user: claimed, claimedNow: true, replayStatus };
}

/**
 * Seed (or reuse) the household fixture and assert the new auth contract:
 * invite token returned once, `GET /api/users` never leaks it, identify is status-only.
 */
async function seedHouseholdMembers(client, baseUrl, step) {
  const invited = await ensureInvitedMember(client, QA_MEMBER);
  step(
    "member",
    `invited household member ready (${QA_MEMBER.email}, status=${invited.user.status}; ${invited.tokenNote})`,
    {
      memberId: invited.user.id,
      status: invited.user.status,
      isOwner: invited.user.isOwner,
      inviteTokenCaptured: Boolean(invited.inviteToken),
      inviteExpiresAt: invited.inviteExpiresAt,
      inviteLinkShape: invited.inviteToken
        ? inviteLinkFor(baseUrl, QA_MEMBER.email, "<redacted-token>")
        : null,
    },
  );

  const claimed = await ensureClaimedMember(client, baseUrl, QA_CLAIMED_MEMBER);
  step(
    "member-claim",
    claimed.claimedNow
      ? `${QA_CLAIMED_MEMBER.email} provisioned with a one-time token and claimed via POST /api/auth/set-password; token replay rejected (${claimed.replayStatus}) and the claimed session is authenticated`
      : `${QA_CLAIMED_MEMBER.email} is already claimed/active in kept QA state (invite contract re-proven by e2e)`,
    {
      claimedMemberId: claimed.user.id,
      status: claimed.user.status,
      claimedNow: claimed.claimedNow,
      replayStatus: claimed.replayStatus,
    },
  );

  // Identify is deliberately status-only (no display name) and GET /api/users must not
  // expose any invite material (the server stores only the hash).
  const identified = await client.identify({ email: QA_MEMBER.email });
  if (identified?.status !== "setup_required") {
    throw new Error(
      `POST /api/auth/identify(${QA_MEMBER.email}).status=${identified?.status}, expected setup_required`,
    );
  }
  if (Object.prototype.hasOwnProperty.call(identified, "name")) {
    throw new Error("POST /api/auth/identify still returns a display name (status-only contract)");
  }
  const listing = await client.users();
  const leaked = (listing.users || []).filter(
    (user) =>
      Object.prototype.hasOwnProperty.call(user, "inviteToken") ||
      Object.prototype.hasOwnProperty.call(user, "inviteTokenHash") ||
      Object.prototype.hasOwnProperty.call(user, "inviteExpiresAt"),
  );
  if (leaked.length > 0) {
    throw new Error(`GET /api/users leaks invite material for: ${leaked.map((user) => user.email).join(", ")}`);
  }
  step(
    "identify-contract",
    `POST /api/auth/identify returns status only (${QA_MEMBER.email} → setup_required, no display name); GET /api/users exposes no invite token material`,
    { status: identified.status, keys: Object.keys(identified) },
  );

  return {
    memberEmail: invited.user.email,
    memberId: invited.user.id,
    memberInviteToken: invited.inviteToken,
    memberInviteExpiresAt: invited.inviteExpiresAt,
    memberInviteCaptured: Boolean(invited.inviteToken),
    claimedMemberEmail: claimed.user.email,
    claimedMemberId: claimed.user.id,
  };
}

/**
 * Seed the QA world. Idempotent-ish: on a kept state dir it signs in and reuses the
 * first system when it already exists instead of failing the run.
 */
export async function seedQaFixture({ baseUrl, artifacts = null } = {}) {
  const client = new ApiClient(baseUrl);
  const steps = [];
  const step = (name, detail, evidence = null) => {
    steps.push({ name, status: "PASS", detail, evidence });
  };

  const auth = await ensureOwner(client);
  step("auth", `owner session ready (${auth.mode})`, {
    cookieSet: Boolean(client.cookie),
    email: QA_ACCOUNT.email,
  });

  const session = await client.session();
  if (!session.authenticated) throw new Error("seeded owner session is not authenticated");

  // Keep a deterministic language/theme baseline for the fixture; audits override per run.
  await client.updateSettings({ language: "ms", theme: "system" });

  const crops = await client.crops();
  const cropById = new Map((crops.crops || []).map((crop) => [crop.id, crop]));
  for (const id of ["kangkung", "sawi", "bayam"]) {
    if (!cropById.has(id)) {
      throw new Error(`preset crop "${id}" missing from GET /api/crops (got: ${[...cropById.keys()].join(", ")})`);
    }
  }

  let systems = (await client.systems()).systems || [];
  let system1 = systems.find((s) => s.name === "Sistem Balkoni QA");
  if (!system1) {
    const created = await client.createSystem({
      name: "Sistem Balkoni QA",
      method: "kratky",
      totalSlots: 6,
      defaultAbIntervalDays: 7,
    });
    system1 = created.system;
  }
  let system2 = systems.find((s) => s.name === "Sistem Semaian QA");
  if (!system2) {
    const created = await client.createSystem({
      name: "Sistem Semaian QA",
      method: "dwc",
      totalSlots: 4,
      defaultAbIntervalDays: 7,
    });
    system2 = created.system;
  }
  step("systems", `2 systems ready (${system1.name}, ${system2.name})`, {
    system1Id: system1.id,
    system2Id: system2.id,
  });

  const existing = (await client.batches("all")).batches || [];
  if (existing.length > 0) {
    const dashboard = await client.dashboard();
    step("batches", `reusing ${existing.length} existing batches from kept QA state`, {
      dashboard: summarizeDashboard(dashboard),
    });
    let household = {
      memberEmail: null,
      memberId: null,
      memberInviteToken: null,
      memberInviteExpiresAt: null,
      memberInviteCaptured: false,
      claimedMemberEmail: null,
      claimedMemberId: null,
    };
    try {
      household = await seedHouseholdMembers(client, baseUrl, step);
    } catch (error) {
      // Kept QA state may belong to a different account; the visual audit then skips the
      // anonymous auth-flow states. Contract breaks are still caught strictly on a clean run.
      household.error = error.message;
    }
    const fixture = {
      client,
      account: QA_ACCOUNT,
      system1Id: system1.id,
      system2Id: system2.id,
      batchAId: existing.find((b) => b.crop?.id === "kangkung")?.id ?? existing[0].id,
      batchBId: existing.find((b) => b.crop?.id === "sawi")?.id ?? existing[0].id,
      batchCId: existing.find((b) => b.crop?.id === "bayam")?.id ?? null,
      ...household,
      dashboard,
      steps,
      reused: true,
    };
    if (artifacts) artifacts.writeJson("fixture.json", { generatedAt: new Date().toISOString(), ...serializeFixture(fixture) });
    return fixture;
  }

  const now = Date.now();
  const today = startOfMytDay(now);

  // A: zero-gap due + AB overdue. Kangkung total 25 d, planned next crop Sawi lead 10 d.
  const batchARes = await client.createBatch({
    systemId: system1.id,
    cropId: "kangkung",
    nextCropId: "sawi",
    slotsUsed: 2,
    startedAt: addMytDays(today, -20),
    note: "Seed batch A for QA dashboard state",
  });
  const batchA = batchARes.batch;

  // B: harvest overdue by one day (Sawi total 30 d, started 31 days ago).
  const batchBRes = await client.createBatch({
    systemId: system1.id,
    cropId: "sawi",
    slotsUsed: 2,
    startedAt: addMytDays(today, -31),
  });
  const batchB = batchBRes.batch;

  // C: healthy active batch for the batch list / log timeline.
  const batchCRes = await client.createBatch({
    systemId: system1.id,
    cropId: "bayam",
    slotsUsed: 1,
    startedAt: addMytDays(today, -3),
  });
  const batchC = batchCRes.batch;

  await client.addNote(batchA.id, "Pemeriksaan QA: daun kelihatan segar.");
  step("batches", "3 batches + note created", {
    batchA: { id: batchA.id, nextGerminateAt: batchA.nextGerminateAt, nextAbDueAt: batchA.nextAbDueAt },
    batchB: { id: batchB.id, expectedHarvestAt: batchB.expectedHarvestAt },
    batchC: { id: batchC.id },
  });

  // Household fixture: one invited member for the claim UI state plus a token-claimed
  // member that proves provisioning → set-password → replay rejection over the real API.
  const household = await seedHouseholdMembers(client, baseUrl, step);

  const dashboard = await client.dashboard();
  const summary = summarizeDashboard(dashboard);
  step("dashboard", "dashboard fixture derived", summary);

  const fixture = {
    client,
    account: QA_ACCOUNT,
    system1Id: system1.id,
    system2Id: system2.id,
    batchAId: batchA.id,
    batchBId: batchB.id,
    batchCId: batchC.id,
    ...household,
    dashboard,
    steps,
    reused: false,
  };
  if (artifacts) {
    artifacts.writeJson("fixture.json", {
      generatedAt: new Date().toISOString(),
      account: { email: QA_ACCOUNT.email },
      ...serializeFixture(fixture),
    });
  }
  return fixture;
}

export function summarizeDashboard(dashboard) {
  return {
    now: dashboard.now,
    todayKey: dashboard.todayKey,
    systemCount: dashboard.systemCount,
    tasks: (dashboard.tasks || []).map((task) => ({
      kind: task.kind,
      state: task.state,
      daysDelta: task.daysDelta,
      crop: task.crop?.nameMs,
      system: task.systemName,
    })),
    zeroGap: (dashboard.zeroGap || []).map((item) => ({
      dueNow: item.dueNow,
      daysRemaining: item.daysRemaining,
      previousCrop: item.previousCrop?.nameMs,
      nextCrop: item.nextCrop?.nameMs,
      batchId: item.batchId,
    })),
    batches: (dashboard.batches || []).map((batch) => ({
      id: batch.id,
      crop: batch.crop?.id,
      stage: batch.stage,
      status: batch.status,
      slotsUsed: batch.slotsUsed,
      expectedHarvestAt: batch.expectedHarvestAt,
      nextGerminateAt: batch.nextGerminateAt,
      nextAbDueAt: batch.nextAbDueAt,
    })),
    recentLogs: (dashboard.recentLogs || []).length,
  };
}

function serializeFixture(fixture) {
  return {
    system1Id: fixture.system1Id,
    system2Id: fixture.system2Id,
    batchAId: fixture.batchAId,
    batchBId: fixture.batchBId,
    batchCId: fixture.batchCId,
    memberEmail: fixture.memberEmail,
    memberId: fixture.memberId,
    // The raw invite token is a bearer credential and is never written to artifacts; the
    // capture flag proves the owner-provisioning response carried it.
    memberInviteTokenCaptured: Boolean(fixture.memberInviteToken),
    memberInviteExpiresAt: fixture.memberInviteExpiresAt ?? null,
    claimedMemberEmail: fixture.claimedMemberEmail ?? null,
    claimedMemberId: fixture.claimedMemberId ?? null,
    reused: Boolean(fixture.reused),
    steps: fixture.steps,
    dashboard: summarizeDashboard(fixture.dashboard),
  };
}

/** Poll helper for UI-driven flows that must wait on the API reaching a state. */
export async function waitForApi(predicate, { timeoutMs = 10_000, intervalMs = 250, label = "api state" } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleepFn(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? ` (last error: ${lastError.message})` : ""}`);
}
