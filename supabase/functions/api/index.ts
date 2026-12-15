import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const makeAnon = () =>
  createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

const ROLES = [
  "dasher",
  "dasher+",
  "dash-supporter",
  "dt-moderator",
  "dashteam",
] as const;

const FORBIDDEN_USERNAMES = new Set([
  "user",
  "unknown",
  "dashteam",
  "jumpteam",
  "admin",
  "system",
  "__proto__",
  "upload-avatar",
  "avatars",
  "set-description",
  "set-gradient",
  "set-avatar-frame",
  "set-recommended-project",
  "add-link",
  "update-link",
  "remove-link",
]);

const AVATAR_FRAMES = [
  { id: "blocks" },
  { id: "dashy" },
  { id: "thorny-core" },
  { id: "costume-editor", author: { id: 323, username: "CHIPY" } },
  { id: "googly-eyes", author: { id: 489, username: "Fenicf0x" } },
  { id: "card", author: { id: 419, username: "Raythemint4" } },
  { id: "christmas", author: { id: 323, username: "CHIPY" } },
];

const roleIdx = (r: string | null | undefined) =>
  Math.max(0, ROLES.indexOf((r || "dasher") as (typeof ROLES)[number]));

const isStaff = (u: any) =>
  Boolean(u && (u.is_owner || roleIdx(u.role) >= roleIdx("dt-moderator")));

const isAdmin = (u: any) =>
  Boolean(u && (u.is_owner || roleIdx(u.role) >= roleIdx("dashteam")));

const canManageTarget = (actor: any, target: any) => {
  if (!actor || !target) return false;
  if (target.is_owner) return false;
  if (actor.is_owner) return true;
  if (String(actor.id) === String(target.id)) return false;
  return roleIdx(actor.role) > roleIdx(target.role);
};

const isValidUsername = (u: string) =>
  /^(?!\d+$)[a-zA-Z0-9-_]+$/.test(u) && u.length >= 3 && u.length <= 20;

const isValidEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

const isPosIntStr = (s: string) => /^[1-9]\d*$/.test(s);

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin");
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type, x-refresh-token",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Vary": "Origin",
  };
}

function jsonRes(
  req: Request,
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(req),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function redirectRes(req: Request, location: string, cache = "public, max-age=60") {
  return new Response(null, {
    status: 302,
    headers: {
      ...corsHeaders(req),
      Location: location,
      "Cache-Control": cache,
    },
  });
}

function storagePublicUrl(bucket: string, path: string, v?: string | number) {
  const base = `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${path}`;
  return v ? `${base}?v=${encodeURIComponent(String(v))}` : base;
}

function getClientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "unknown";
}

async function readJson(req: Request): Promise<any> {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

function parseLimitOffset(url: URL, defLimit = 40, maxLimit = 100) {
  let limit = parseInt(url.searchParams.get("limit") || "", 10);
  let offset = parseInt(url.searchParams.get("offset") || "", 10);
  limit = Number.isNaN(limit) ? defLimit : Math.min(Math.max(1, limit), maxLimit);
  offset = Number.isNaN(offset) ? 0 : Math.max(0, offset);
  return { limit, offset };
}

async function getSettings() {
  const { data } = await admin.from("site_settings").select("*").eq("id", 1).maybeSingle();
  return data || {
    comments_enabled: true,
    registrations_enabled: true,
    announcement_text: "",
    announcement_link: "",
    announcement_type: "info",
    maintenance_mode: false,
  };
}

async function logAdmin(
  actor: any,
  action: string,
  targetType?: string,
  targetId?: string | number | null,
  targetName?: string | null,
  details: Record<string, unknown> = {},
) {
  try {
    await admin.from("admin_logs").insert({
      admin_id: actor?.id ?? null,
      admin_username: actor?.username ?? "system",
      action,
      target_type: targetType ?? null,
      target_id: targetId != null ? String(targetId) : null,
      target_name: targetName ?? null,
      details,
    });
  } catch {
    // ignore log failure
  }
}

async function pushMessage(userId: number, payload: Record<string, unknown>) {
  try {
    await admin.from("messages").insert({
      user_id: userId,
      payload: { ...payload, date: payload.date || new Date().toISOString() },
    });
    const { data: u } = await admin
      .from("profiles")
      .select("unread_messages")
      .eq("id", userId)
      .maybeSingle();
    await admin
      .from("profiles")
      .update({ unread_messages: (u?.unread_messages || 0) + 1 })
      .eq("id", userId);
  } catch {
    // ignore
  }
}

async function pushAction(userId: number, payload: Record<string, unknown>) {
  try {
    await admin.from("user_actions").insert({
      user_id: userId,
      payload: { ...payload, date: payload.date || new Date().toISOString() },
    });
  } catch {
    // ignore
  }
}

async function getUserStats(userId: number) {
  const [p, f1, f2, s] = await Promise.all([
    admin.from("projects").select("id", { count: "exact", head: true }).eq("author_id", userId).eq("is_hidden", false),
    admin.from("follows").select("follower_id", { count: "exact", head: true }).eq("following_id", userId),
    admin.from("follows").select("following_id", { count: "exact", head: true }).eq("follower_id", userId),
    admin.from("studios").select("id", { count: "exact", head: true }).eq("owner_id", userId),
  ]);
  return {
    projects: p.count || 0,
    followers: f1.count || 0,
    following: f2.count || 0,
    studios: s.count || 0,
  };
}

async function formatUser(u: any, withStats = true) {
  if (!u) {
    return {
      id: null,
      username: "Unknown",
      role: "dasher",
      isOwner: false,
      profile: {
        avatarId: 0,
        avatarFrame: null,
        scratchUsername: null,
        gradient: null,
        description: "",
        recommendedProject: { id: null, name: "Unknown", thumbnailId: 0 },
        links: [],
        achievements: [],
        stats: { projects: 0, followers: 0, following: 0, studios: 0 },
        unreadMessages: 0,
      },
      joinedAt: null,
      lastActive: null,
    };
  }
  const stats = withStats
    ? await getUserStats(u.id)
    : { projects: 0, followers: 0, following: 0, studios: 0 };
  let rec = { id: null as number | null, name: "Unknown", thumbnailId: 0 };
  if (u.recommended_project_id) {
    const { data: rp } = await admin
      .from("projects")
      .select("id, name, has_thumbnail")
      .eq("id", u.recommended_project_id)
      .maybeSingle();
    if (rp) rec = { id: rp.id, name: rp.name, thumbnailId: rp.id };
  }
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    isOwner: Boolean(u.is_owner),
    banned: Boolean(u.banned),
    profile: {
      avatarId: u.id,
      avatarFrame: u.avatar_frame || null,
      scratchUsername: u.scratch_username || null,
      gradient: u.gradient || null,
      description: u.description || "",
      recommendedProject: rec,
      links: Array.isArray(u.links) ? u.links : [],
      achievements: Array.isArray(u.achievements) ? u.achievements : [],
      stats,
      unreadMessages: u.unread_messages || 0,
    },
    joinedAt: u.joined_at,
    lastActive: u.last_active,
  };
}

async function formatSessionUser(u: any) {
  const base = await formatUser(u, true);
  const { data: fires } = await admin
    .from("project_fires")
    .select("project_id")
    .eq("user_id", u.id);
  return {
    ...base,
    email: u.email || null,
    isOwner: Boolean(u.is_owner),
    muted: Boolean(u.muted),
    firedProjects: (fires || []).map((f: any) => f.project_id),
    subscription: u.subscription || { status: "none", startDate: null, endDate: null },
  };
}

function formatAuthorMini(author: any) {
  return {
    id: author?.id ?? null,
    username: author?.username ?? "Unknown",
    role: author?.role ?? "dasher",
    isOwner: Boolean(author?.is_owner),
    profile: {
      avatarId: author?.id ?? 0,
      avatarFrame: author?.avatar_frame || null,
    },
    joinedAt: author?.joined_at ?? null,
    lastActive: author?.last_active ?? null,
  };
}

async function getStudiosCountMap(projectIds: number[]) {
  const map = new Map<number, number>();
  if (!projectIds.length) return map;
  const { data } = await admin
    .from("studio_projects")
    .select("project_id")
    .in("project_id", projectIds);
  for (const r of data || []) {
    map.set(r.project_id, (map.get(r.project_id) || 0) + 1);
  }
  return map;
}

async function formatProjectsList(rows: any[], extraFeaturedMap?: Map<number, string>) {
  if (!rows.length) return [];
  const authorIds = [...new Set(rows.map((r) => r.author_id).filter(Boolean))];
  const { data: authors } = await admin
    .from("profiles")
    .select("id, username, role, is_owner, avatar_frame, joined_at, last_active")
    .in("id", authorIds);
  const aMap = new Map((authors || []).map((a: any) => [a.id, a]));
  const sMap = await getStudiosCountMap(rows.map((r) => r.id));
  return rows.map((p) => {
    const out: any = {
      id: p.id,
      name: p.name || "Untitled",
      description: p.description || "",
      thumbnailId: p.id,
      stats: {
        views: p.views || 0,
        fires: p.fires || 0,
        forks: p.forks || 0,
        studios: sMap.get(p.id) || 0,
      },
      author: formatAuthorMini(aMap.get(p.author_id)),
      fileSize: Number(p.file_size || 0),
      uploadedAt: p.uploaded_at,
      updatedAt: p.updated_at,
      parentId: p.parent_id || null,
    };
    if (extraFeaturedMap && extraFeaturedMap.has(p.id)) {
      out.featuredAt = extraFeaturedMap.get(p.id);
    }
    return out;
  });
}

async function formatStudiosList(rows: any[], extraFeaturedMap?: Map<number, string>) {
  if (!rows.length) return [];
  const ownerIds = [...new Set(rows.map((r) => r.owner_id).filter(Boolean))];
  const { data: owners } = await admin.from("profiles").select("*").in("id", ownerIds);
  const oMap = new Map<number, any>();
  for (const o of owners || []) oMap.set(o.id, await formatUser(o, false));
  const ids = rows.map((r) => r.id);
  const [spRes, cRes] = await Promise.all([
    admin.from("studio_projects").select("studio_id").in("studio_id", ids),
    admin.from("comments").select("target_id").eq("scope", "studios").in("target_id", ids),
  ]);
  const pCnt = new Map<number, number>();
  for (const r of spRes.data || []) pCnt.set(r.studio_id, (pCnt.get(r.studio_id) || 0) + 1);
  const cCnt = new Map<number, number>();
  for (const r of cRes.data || []) cCnt.set(r.target_id, (cCnt.get(r.target_id) || 0) + 1);
  return rows.map((s) => {
    const out: any = {
      id: s.id,
      owner: oMap.get(s.owner_id) || { id: s.owner_id, username: "Unknown", role: "dasher", profile: { avatarId: 0 } },
      name: s.name || "Untitled Studio",
      description: s.description || "",
      allowProjects: Boolean(s.allow_projects),
      projectsCount: pCnt.get(s.id) || 0,
      commentsCount: cCnt.get(s.id) || 0,
      thumbnailId: s.id,
      createdAt: s.created_at,
      updatedAt: s.updated_at,
    };
    if (extraFeaturedMap && extraFeaturedMap.has(s.id)) {
      out.featuredAt = extraFeaturedMap.get(s.id);
    }
    return out;
  });
}

async function findProfileByTarget(target: string) {
  const t = decodeURIComponent(target).trim();
  if (!t) return null;
  if (isPosIntStr(t)) {
    const { data } = await admin.from("profiles").select("*").eq("id", Number(t)).maybeSingle();
    return data;
  }
  if (t.includes("@")) {
    const { data } = await admin.from("profiles").select("*").ilike("email", t).maybeSingle();
    return data;
  }
  const { data } = await admin.from("profiles").select("*").eq("username_lower", t.toLowerCase()).maybeSingle();
  return data;
}

async function checkBanExpiry(profile: any) {
  if (profile?.banned && profile.ban_until) {
    if (new Date(profile.ban_until).getTime() <= Date.now()) {
      await admin
        .from("profiles")
        .update({ banned: false, ban_reason: null, ban_until: null })
        .eq("id", profile.id);
      profile.banned = false;
      profile.ban_reason = null;
      profile.ban_until = null;
    }
  }
  return profile;
}

async function getAuthUser(req: Request): Promise<{ profile: any | null; errorStatus?: number; errorMsg?: string }> {
  const authHeader = req.headers.get("authorization") || "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return { profile: null };
  }
  const token = authHeader.slice(7).trim();
  if (!token || token === SUPABASE_ANON_KEY) return { profile: null };
  try {
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data?.user) return { profile: null, errorStatus: 401, errorMsg: "Invalid session" };
    const { data: prof } = await admin
      .from("profiles")
      .select("*")
      .eq("auth_id", data.user.id)
      .maybeSingle();
    if (!prof) return { profile: null, errorStatus: 401, errorMsg: "Profile not found" };
    await checkBanExpiry(prof);
    if (prof.banned && !prof.is_owner) {
      return {
        profile: prof,
        errorStatus: 403,
        errorMsg: prof.ban_reason ? `Account banned: ${prof.ban_reason}` : "Account banned",
      };
    }
    return { profile: prof };
  } catch {
    return { profile: null, errorStatus: 401, errorMsg: "Invalid session" };
  }
}

async function requireAuth(req: Request) {
  const res = await getAuthUser(req);
  if (res.errorStatus === 403) {
    return { err: jsonRes(req, { ok: false, error: res.errorMsg, banned: true }, 403) };
  }
  if (!res.profile) {
    return { err: jsonRes(req, { ok: false, error: "Unauthorized" }, 401) };
  }
  return { user: res.profile };
}

async function requireStaff(req: Request) {
  const r = await requireAuth(req);
  if ("err" in r) return r;
  if (!isStaff(r.user)) {
    return { err: jsonRes(req, { ok: false, error: "Only JumpBlocks Team can do this" }, 403) };
  }
  return { user: r.user };
}

async function handleReq(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }

  const url = new URL(req.url);
  let path = url.pathname.replace(/^(\/functions\/v1)?\/api(?=\/|$)/, "");
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  if (!path) path = "/";
  const rawMethod = req.method.toUpperCase();
  const method = rawMethod === "HEAD" ? "GET" : rawMethod;
  const ip = getClientIp(req);

  try {
    // Public health & site settings
    if (method === "GET" && path === "/") {
      return jsonRes(req, { ok: true, name: "JumpBlocks API", backend: "supabase", version: "1.0.0" });
    }
    if (method === "GET" && path === "/site/settings") {
      const s = await getSettings();
      return jsonRes(req, {
        ok: true,
        settings: {
          commentsEnabled: s.comments_enabled,
          registrationsEnabled: s.registrations_enabled,
          announcementText: s.announcement_text || "",
          announcementLink: s.announcement_link || "",
          announcementType: s.announcement_type || "info",
          maintenanceMode: Boolean(s.maintenance_mode),
        },
      });
    }

    // Check IP ban (skip for GET / and GET /site/settings and GET /session so owner can recover)
    if (ip !== "unknown" && !path.startsWith("/users/avatars/") && !path.startsWith("/projects/thumbnails/") && !path.startsWith("/studios/thumbnails/")) {
      const { data: ipBan } = await admin.from("banned_ips").select("ip, reason").eq("ip", ip).maybeSingle();
      if (ipBan) {
        const authCheck = await getAuthUser(req);
        if (!authCheck.profile?.is_owner) {
          return jsonRes(req, { ok: false, error: "IP address banned" }, 403);
        }
      }
    }

    // ==================== AUTH ====================
    if (method === "POST" && path === "/auth/register") {
      const settings = await getSettings();
      if (!settings.registrations_enabled) {
        return jsonRes(req, { ok: false, error: "Registrations are currently disabled" }, 403);
      }
      const body = await readJson(req);
      const email = String(body.email || "").trim().toLowerCase();
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      if (!isValidEmail(email)) return jsonRes(req, { ok: false, error: "Invalid email address" }, 400);
      if (!isValidUsername(username) || FORBIDDEN_USERNAMES.has(username.toLowerCase())) {
        return jsonRes(req, { ok: false, error: "Invalid username (3-20 latin chars, digits, - or _)" }, 400);
      }
      if (password.length < 8 || password.length > 100) {
        return jsonRes(req, { ok: false, error: "Password must be 8-100 characters long" }, 400);
      }
      const { data: existingU } = await admin.from("profiles").select("id").eq("username_lower", username.toLowerCase()).maybeSingle();
      if (existingU) return jsonRes(req, { ok: false, error: "Username already taken" }, 400);
      const { data: existingE } = await admin.from("profiles").select("id").ilike("email", email).maybeSingle();
      if (existingE) return jsonRes(req, { ok: false, error: "Email already in use" }, 400);

      const { data: created, error: cErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { username },
      });
      if (cErr || !created?.user) {
        return jsonRes(req, { ok: false, error: cErr?.message || "Failed to create account" }, 400);
      }
      const { data: profile, error: pErr } = await admin
        .from("profiles")
        .insert({
          auth_id: created.user.id,
          username,
          email,
          role: "dasher+",
          last_ip: ip,
        })
        .select("*")
        .single();
      if (pErr || !profile) {
        await admin.auth.admin.deleteUser(created.user.id).catch(() => {});
        return jsonRes(req, { ok: false, error: pErr?.message || "Failed to save profile" }, 500);
      }
      const anon = makeAnon();
      const { data: signIn } = await anon.auth.signInWithPassword({ email, password });
      return jsonRes(req, {
        ok: true,
        access_token: signIn?.session?.access_token || null,
        refresh_token: signIn?.session?.refresh_token || null,
        user: await formatSessionUser(profile),
      });
    }

    if (method === "POST" && path === "/auth/login") {
      const body = await readJson(req);
      const target = String(body.userId || body.email || body.username || "").trim();
      const password = String(body.password || "");
      if (!target || !password) {
        return jsonRes(req, { ok: false, error: "Target and password are required" }, 400);
      }
      const profile = await findProfileByTarget(target);
      if (!profile || !profile.email) {
        return jsonRes(req, { ok: false, error: "Invalid email/username or password" }, 401);
      }
      await checkBanExpiry(profile);
      if (profile.banned && !profile.is_owner) {
        return jsonRes(req, {
          ok: false,
          error: profile.ban_reason ? `Account banned: ${profile.ban_reason}` : "Account banned",
        }, 403);
      }
      const anon = makeAnon();
      const { data: signIn, error: sErr } = await anon.auth.signInWithPassword({
        email: profile.email,
        password,
      });
      if (sErr || !signIn?.session) {
        return jsonRes(req, { ok: false, error: "Invalid email/username or password" }, 401);
      }
      await admin
        .from("profiles")
        .update({ last_active: new Date().toISOString(), last_ip: ip })
        .eq("id", profile.id);
      return jsonRes(req, {
        ok: true,
        access_token: signIn.session.access_token,
        refresh_token: signIn.session.refresh_token,
        user: await formatSessionUser(profile),
      });
    }

    if (method === "POST" && path === "/auth/refresh") {
      const body = await readJson(req);
      const refresh_token = body.refresh_token || req.headers.get("x-refresh-token") || "";
      if (!refresh_token) return jsonRes(req, { ok: false, error: "Unauthorized" }, 401);
      const anon = makeAnon();
      const { data, error } = await anon.auth.refreshSession({ refresh_token });
      if (error || !data?.session || !data?.user) {
        return jsonRes(req, { ok: false, error: "Invalid refresh token" }, 401);
      }
      const { data: prof } = await admin.from("profiles").select("*").eq("auth_id", data.user.id).maybeSingle();
      if (!prof || (prof.banned && !prof.is_owner)) {
        return jsonRes(req, { ok: false, error: "Invalid session" }, 401);
      }
      return jsonRes(req, {
        ok: true,
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      });
    }

    if (method === "GET" && path === "/session") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      return jsonRes(req, { ok: true, user: await formatSessionUser(auth.user) });
    }

    if ((method === "GET" || method === "POST") && path === "/auth/logout") {
      return jsonRes(req, { ok: true, message: "Logged out" });
    }

    if (method === "POST" && path === "/auth/change-password") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      const body = await readJson(req);
      const cur = String(body.currentPassword || body.oldPassword || "");
      const next = String(body.newPassword || body.password || "");
      if (next.length < 8 || next.length > 100) {
        return jsonRes(req, { ok: false, error: "Password must be 8-100 characters long" }, 400);
      }
      const { error: chk } = await makeAnon().auth.signInWithPassword({ email: auth.user.email, password: cur });
      if (chk) return jsonRes(req, { ok: false, error: "Current password is incorrect" }, 401);
      const { error } = await admin.auth.admin.updateUserById(auth.user.auth_id, { password: next });
      if (error) return jsonRes(req, { ok: false, error: error.message }, 500);
      return jsonRes(req, { ok: true });
    }

    if (method === "POST" && path === "/auth/change-email") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      const body = await readJson(req);
      const nextEmail = String(body.newEmail || body.email || "").trim().toLowerCase();
      const cur = String(body.password || body.currentPassword || "");
      if (!isValidEmail(nextEmail)) return jsonRes(req, { ok: false, error: "Invalid email" }, 400);
      const { error: chk } = await makeAnon().auth.signInWithPassword({ email: auth.user.email, password: cur });
      if (chk) return jsonRes(req, { ok: false, error: "Current password is incorrect" }, 401);
      const { error } = await admin.auth.admin.updateUserById(auth.user.auth_id, { email: nextEmail, email_confirm: true });
      if (error) return jsonRes(req, { ok: false, error: error.message }, 400);
      await admin.from("profiles").update({ email: nextEmail }).eq("id", auth.user.id);
      return jsonRes(req, { ok: true, email: nextEmail });
    }

    if (method === "POST" && path === "/auth/delete-account") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      if (auth.user.is_owner) {
        return jsonRes(req, { ok: false, error: "Owner account cannot be self-deleted here" }, 400);
      }
      const body = await readJson(req);
      const cur = String(body.password || "");
      const { error: chk } = await makeAnon().auth.signInWithPassword({ email: auth.user.email, password: cur });
      if (chk) return jsonRes(req, { ok: false, error: "Password is incorrect" }, 401);
      await admin.auth.admin.deleteUser(auth.user.auth_id);
      await admin.from("profiles").delete().eq("id", auth.user.id);
      return jsonRes(req, { ok: true, message: "Goodbye :(" });
    }

    if (method === "POST" && path === "/auth/reset-password") {
      return jsonRes(req, { ok: false, error: "Please contact a JumpBlocks admin to reset your password" }, 400);
    }

    if (method === "GET" && path === "/session/messages") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      const { limit, offset } = parseLimitOffset(url, 40, 50);
      const { data } = await admin
        .from("messages")
        .select("payload, created_at")
        .eq("user_id", auth.user.id)
        .order("id", { ascending: false })
        .range(offset, offset + limit - 1);
      return jsonRes(req, { ok: true, messages: (data || []).map((m: any) => m.payload) });
    }

    if (method === "POST" && path === "/session/messages/mark-all-as-read") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      await Promise.all([
        admin.from("messages").update({ is_read: true }).eq("user_id", auth.user.id),
        admin.from("profiles").update({ unread_messages: 0 }).eq("id", auth.user.id),
      ]);
      return jsonRes(req, { ok: true, unreadMessages: 0 });
    }

    if (method === "GET" && path === "/session/activity") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      const { limit, offset } = parseLimitOffset(url, 40, 50);
      const { data: fol } = await admin
        .from("follows")
        .select("following_id")
        .eq("follower_id", auth.user.id);
      const ids = (fol || []).map((f: any) => f.following_id);
      if (!ids.length) return jsonRes(req, { ok: true, activity: [] });
      const { data: acts } = await admin
        .from("user_actions")
        .select("user_id, payload, created_at")
        .in("user_id", ids)
        .order("id", { ascending: false })
        .range(offset, offset + limit - 1);
      const { data: authors } = await admin
        .from("profiles")
        .select("id, username, avatar_frame")
        .in("id", ids);
      const aMap = new Map((authors || []).map((a: any) => [a.id, a]));
      const activity = (acts || []).map((a: any) => {
        const au = aMap.get(a.user_id);
        return {
          ...a.payload,
          author: {
            id: au?.id || a.user_id,
            username: au?.username || "Unknown",
            profile: { avatarId: au?.id || 0, avatarFrame: au?.avatar_frame || null },
          },
        };
      });
      return jsonRes(req, { ok: true, activity });
    }

    // ==================== AVATAR FRAMES ====================
    if (method === "GET" && path === "/avatar-frames") {
      const { limit, offset } = parseLimitOffset(url, 40, 40);
      return jsonRes(req, {
        ok: true,
        total: AVATAR_FRAMES.length,
        avatarFrames: AVATAR_FRAMES.slice(offset, offset + limit),
      });
    }
    const mFrame = path.match(/^\/avatar-frames\/([^/]+)$/);
    if (method === "GET" && mFrame) {
      const fid = decodeURIComponent(mFrame[1]);
      if (!AVATAR_FRAMES.find((f) => f.id === fid)) {
        return jsonRes(req, { ok: false, error: "Avatar frame not found" }, 404);
      }
      return redirectRes(req, storagePublicUrl("avatar-frames", `${fid}.svg`), "public, max-age=3600");
    }

    // ==================== USERS ====================
    const mAvatar = path.match(/^\/users\/avatars\/([^/]+)$/);
    if (method === "GET" && mAvatar) {
      const aid = mAvatar[1];
      if (isPosIntStr(aid)) {
        const { data: u } = await admin
          .from("profiles")
          .select("has_avatar, last_active")
          .eq("id", Number(aid))
          .maybeSingle();
        if (u?.has_avatar) {
          return redirectRes(req, storagePublicUrl("avatars", `${aid}.png`, new Date(u.last_active || Date.now()).getTime()));
        }
      }
      return redirectRes(req, storagePublicUrl("avatars", "default.png"), "public, max-age=3600");
    }

    if (method === "POST" && path === "/users/upload-avatar") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      const fd = await req.formData();
      const file = fd.get("avatar") as File | null;
      if (!file) return jsonRes(req, { ok: false, error: "No image provided" }, 400);
      if (file.size > 5 * 1024 * 1024) return jsonRes(req, { ok: false, error: "Max 5MB" }, 400);
      const buf = new Uint8Array(await file.arrayBuffer());
      const { error } = await admin.storage
        .from("avatars")
        .upload(`${auth.user.id}.png`, buf, { contentType: file.type || "image/png", upsert: true });
      if (error) return jsonRes(req, { ok: false, error: error.message }, 500);
      await admin.from("profiles").update({ has_avatar: true, last_active: new Date().toISOString() }).eq("id", auth.user.id);
      return jsonRes(req, { ok: true, avatarId: auth.user.id });
    }

    if (method === "POST" && path === "/users/set-description") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      const body = await readJson(req);
      const description = String(body.description ?? "").slice(0, 1000);
      let target = auth.user;
      if (body.targetUsername && isStaff(auth.user)) {
        const found = await findProfileByTarget(body.targetUsername);
        if (!found) return jsonRes(req, { ok: false, error: "User not found" }, 404);
        if (!canManageTarget(auth.user, found) && found.id !== auth.user.id) {
          return jsonRes(req, { ok: false, error: "Forbidden" }, 403);
        }
        target = found;
      }
      const { data: updated } = await admin
        .from("profiles")
        .update({ description, last_active: new Date().toISOString() })
        .eq("id", target.id)
        .select("*")
        .single();
      return jsonRes(req, { ok: true, user: await formatUser(updated) });
    }

    if (method === "POST" && path === "/users/set-gradient") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      const body = await readJson(req);
      const gradient = body.gradient ?? null;
      const { data: updated } = await admin
        .from("profiles")
        .update({ gradient, last_active: new Date().toISOString() })
        .eq("id", auth.user.id)
        .select("*")
        .single();
      return jsonRes(req, { ok: true, user: await formatUser(updated) });
    }

    if (method === "POST" && path === "/users/set-avatar-frame") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      const body = await readJson(req);
      const frame = body.avatarFrame || null;
      if (frame && !AVATAR_FRAMES.find((f) => f.id === frame)) {
        return jsonRes(req, { ok: false, error: "Invalid frame" }, 400);
      }
      const { data: updated } = await admin
        .from("profiles")
        .update({ avatar_frame: frame, last_active: new Date().toISOString() })
        .eq("id", auth.user.id)
        .select("*")
        .single();
      return jsonRes(req, { ok: true, user: await formatUser(updated) });
    }

    if (method === "POST" && path === "/users/set-recommended-project") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      const body = await readJson(req);
      const pid = body.projectId ? Number(body.projectId) : null;
      if (pid) {
        const { data: p } = await admin.from("projects").select("id, author_id").eq("id", pid).maybeSingle();
        if (!p || (p.author_id !== auth.user.id && !isStaff(auth.user))) {
          return jsonRes(req, { ok: false, error: "Project not found" }, 404);
        }
      }
      const { data: updated } = await admin
        .from("profiles")
        .update({ recommended_project_id: pid, last_active: new Date().toISOString() })
        .eq("id", auth.user.id)
        .select("*")
        .single();
      return jsonRes(req, { ok: true, user: await formatUser(updated) });
    }

    if (method === "POST" && (path === "/users/add-link" || path === "/users/update-link" || path === "/users/remove-link")) {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      const body = await readJson(req);
      const links = Array.isArray(auth.user.links) ? [...auth.user.links] : [];
      if (path === "/users/add-link") {
        if (links.length >= 10) return jsonRes(req, { ok: false, error: "Maximum 10 links" }, 400);
        links.push({ label: String(body.label || body.title || "Link").slice(0, 40), url: String(body.url || "").slice(0, 300) });
      } else if (path === "/users/update-link") {
        const i = Number(body.linkIndex);
        if (i >= 0 && i < links.length) {
          links[i] = { label: String(body.label || body.title || "Link").slice(0, 40), url: String(body.url || "").slice(0, 300) };
        }
      } else {
        const i = Number(body.linkIndex);
        if (i >= 0 && i < links.length) links.splice(i, 1);
      }
      const { data: updated } = await admin
        .from("profiles")
        .update({ links })
        .eq("id", auth.user.id)
        .select("*")
        .single();
      return jsonRes(req, { ok: true, user: await formatUser(updated) });
    }

    const mUserSub = path.match(/^\/users\/(?:profiles\/)?([^/]+)\/(projects|studios|actions|followers|following|follow|unfollow)$/);
    if (mUserSub) {
      const [, rawTarget, sub] = mUserSub;
      const target = await findProfileByTarget(rawTarget);
      if (!target) return jsonRes(req, { ok: false, error: "User not found" }, 404);
      const { limit, offset } = parseLimitOffset(url, 40, 100);
      if (method === "GET" && sub === "projects") {
        const { data, count } = await admin
          .from("projects")
          .select("*", { count: "exact" })
          .eq("author_id", target.id)
          .eq("is_hidden", false)
          .order("id", { ascending: false })
          .range(offset, offset + limit - 1);
        return jsonRes(req, { ok: true, total: count || 0, projects: await formatProjectsList(data || []) });
      }
      if (method === "GET" && sub === "studios") {
        const { data, count } = await admin
          .from("studios")
          .select("*", { count: "exact" })
          .eq("owner_id", target.id)
          .order("id", { ascending: false })
          .range(offset, offset + limit - 1);
        return jsonRes(req, { ok: true, total: count || 0, studios: await formatStudiosList(data || []) });
      }
      if (method === "GET" && sub === "actions") {
        const { data } = await admin
          .from("user_actions")
          .select("payload")
          .eq("user_id", target.id)
          .order("id", { ascending: false })
          .range(offset, offset + limit - 1);
        return jsonRes(req, { ok: true, actions: (data || []).map((a: any) => a.payload) });
      }
      if (method === "GET" && sub === "followers") {
        const { data } = await admin
          .from("follows")
          .select("follower_id")
          .eq("following_id", target.id)
          .range(offset, offset + limit - 1);
        const ids = (data || []).map((r: any) => r.follower_id);
        const { data: users } = ids.length ? await admin.from("profiles").select("*").in("id", ids) : { data: [] };
        const followers = [];
        for (const u of users || []) followers.push(await formatUser(u, false));
        return jsonRes(req, { ok: true, followers });
      }
      if (method === "GET" && sub === "following") {
        const { data } = await admin
          .from("follows")
          .select("following_id")
          .eq("follower_id", target.id)
          .range(offset, offset + limit - 1);
        const ids = (data || []).map((r: any) => r.following_id);
        const { data: users } = ids.length ? await admin.from("profiles").select("*").in("id", ids) : { data: [] };
        const following = [];
        for (const u of users || []) following.push(await formatUser(u, false));
        return jsonRes(req, { ok: true, following });
      }
      if (method === "POST" && sub === "follow") {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        if (auth.user.id === target.id) return jsonRes(req, { ok: false, error: "Cannot follow yourself" }, 400);
        const { error } = await admin
          .from("follows")
          .upsert({ follower_id: auth.user.id, following_id: target.id }, { onConflict: "follower_id,following_id", ignoreDuplicates: true });
        if (!error) {
          await pushMessage(target.id, { type: "new-follower", user: { id: auth.user.id, username: auth.user.username } });
          await pushAction(auth.user.id, { type: "followed-user", user: { id: target.id, username: target.username } });
        }
        return jsonRes(req, { ok: true });
      }
      if (method === "POST" && sub === "unfollow") {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        await admin.from("follows").delete().eq("follower_id", auth.user.id).eq("following_id", target.id);
        return jsonRes(req, { ok: true });
      }
    }

    const mUser = path.match(/^\/users\/(?:profiles\/)?([^/]+)$/);
    if (method === "GET" && mUser) {
      const target = await findProfileByTarget(mUser[1]);
      if (!target) return jsonRes(req, { ok: false, error: "User not found" }, 404);
      const auth = await getAuthUser(req);
      let isFollowing = false;
      if (auth.profile) {
        const { data: f } = await admin
          .from("follows")
          .select("follower_id")
          .eq("follower_id", auth.profile.id)
          .eq("following_id", target.id)
          .maybeSingle();
        isFollowing = Boolean(f);
      }
      return jsonRes(req, { ok: true, user: { ...(await formatUser(target, true)), isFollowing } });
    }

    // ==================== PROJECTS ====================
    if (method === "POST" && path === "/save-project") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      const fd = await req.formData();
      const name = String(fd.get("name") || "").trim();
      const description = String(fd.get("description") || "").slice(0, 1000);
      const parentIdRaw = fd.get("parentId");
      const parentId = parentIdRaw && isPosIntStr(String(parentIdRaw)) ? Number(parentIdRaw) : null;
      const file = fd.get("file") as File | null;
      if (!name || name.length > 100) return jsonRes(req, { ok: false, error: "Name must be 1-100 chars" }, 400);
      if (!file) return jsonRes(req, { ok: false, error: "No file uploaded" }, 400);
      if (file.size > 50 * 1024 * 1024) return jsonRes(req, { ok: false, error: "Max project size is 50MB" }, 400);

      let parentProject: any = null;
      if (parentId) {
        const { data: pp } = await admin.from("projects").select("id, name, author_id, forks").eq("id", parentId).maybeSingle();
        if (pp) parentProject = pp;
      }

      const { data: proj, error: pErr } = await admin
        .from("projects")
        .insert({
          author_id: auth.user.id,
          name,
          description,
          parent_id: parentProject?.id ?? null,
          file_size: file.size,
        })
        .select("*")
        .single();
      if (pErr || !proj) return jsonRes(req, { ok: false, error: pErr?.message || "Failed to save" }, 500);

      const buf = new Uint8Array(await file.arrayBuffer());
      const { error: uErr } = await admin.storage
        .from("projects")
        .upload(`${proj.id}.sb3`, buf, { contentType: "application/octet-stream", upsert: true });
      if (uErr) {
        await admin.from("projects").delete().eq("id", proj.id);
        return jsonRes(req, { ok: false, error: uErr.message }, 500);
      }

      if (parentProject) {
        await admin.from("projects").update({ forks: (parentProject.forks || 0) + 1 }).eq("id", parentProject.id);
        if (parentProject.author_id !== auth.user.id) {
          await pushMessage(parentProject.author_id, {
            type: "forked",
            project: { id: parentProject.id, name: parentProject.name },
            fork: { id: proj.id, name },
            user: { id: auth.user.id, username: auth.user.username },
          });
        }
      }
      await pushAction(auth.user.id, {
        type: parentProject ? "forked-project" : "created-project",
        project: { id: proj.id, name },
      });
      return jsonRes(req, { ok: true, projectId: proj.id });
    }

    const mGetProj = path.match(/^\/get-project\/([1-9]\d*)$/);
    if (method === "GET" && mGetProj) {
      const pid = Number(mGetProj[1]);
      const { data: p } = await admin.from("projects").select("id, updated_at, is_hidden").eq("id", pid).maybeSingle();
      if (!p || p.is_hidden) return jsonRes(req, { ok: false, error: "Project not found" }, 404);
      return redirectRes(req, storagePublicUrl("projects", `${pid}.sb3`, new Date(p.updated_at || Date.now()).getTime()), "no-store");
    }

    if (method === "GET" && path === "/projects/latest") {
      const { data } = await admin
        .from("projects")
        .select("*")
        .eq("is_hidden", false)
        .order("uploaded_at", { ascending: false })
        .limit(20);
      return jsonRes(req, { ok: true, projects: await formatProjectsList(data || []) });
    }

    const mProjThumb = path.match(/^\/projects\/thumbnails\/([^/]+)$/);
    if (method === "GET" && mProjThumb) {
      const tid = mProjThumb[1];
      if (isPosIntStr(tid)) {
        const { data: p } = await admin.from("projects").select("has_thumbnail, updated_at").eq("id", Number(tid)).maybeSingle();
        if (p?.has_thumbnail) {
          return redirectRes(req, storagePublicUrl("thumbnails", `project-${tid}.png`, new Date(p.updated_at || Date.now()).getTime()));
        }
      }
      return redirectRes(req, storagePublicUrl("thumbnails", "default.png"), "public, max-age=3600");
    }

    const mProjSub = path.match(/^\/projects\/([1-9]\d*)\/(forks|studios|upload-thumbnail|view|fire|collaborators)(?:\/([^/]+))?$/);
    if (mProjSub) {
      const pid = Number(mProjSub[1]);
      const sub = mProjSub[2];
      const subArg = mProjSub[3];
      const { data: proj } = await admin.from("projects").select("*").eq("id", pid).maybeSingle();
      if (!proj) return jsonRes(req, { ok: false, error: "Project not found" }, 404);

      if (method === "GET" && sub === "forks") {
        const { limit, offset } = parseLimitOffset(url, 40, 40);
        const { data, count } = await admin
          .from("projects")
          .select("*", { count: "exact" })
          .eq("parent_id", pid)
          .eq("is_hidden", false)
          .order("id", { ascending: false })
          .range(offset, offset + limit - 1);
        return jsonRes(req, { ok: true, total: count || 0, forks: await formatProjectsList(data || []) });
      }
      if (method === "GET" && sub === "studios") {
        const { data: sp } = await admin.from("studio_projects").select("studio_id").eq("project_id", pid);
        const sids = (sp || []).map((r: any) => r.studio_id);
        const { data: studs } = sids.length ? await admin.from("studios").select("*").in("id", sids) : { data: [] };
        return jsonRes(req, { ok: true, studios: await formatStudiosList(studs || []) });
      }
      if (method === "POST" && sub === "upload-thumbnail") {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        if (proj.author_id !== auth.user.id && !isStaff(auth.user)) {
          return jsonRes(req, { ok: false, error: "Forbidden" }, 403);
        }
        const fd = await req.formData();
        const file = (fd.get("thumbnail") || fd.get("file")) as File | null;
        if (!file) return jsonRes(req, { ok: false, error: "No image provided" }, 400);
        const buf = new Uint8Array(await file.arrayBuffer());
        const { error } = await admin.storage
          .from("thumbnails")
          .upload(`project-${pid}.png`, buf, { contentType: file.type || "image/png", upsert: true });
        if (error) return jsonRes(req, { ok: false, error: error.message }, 500);
        await admin.from("projects").update({ has_thumbnail: true, updated_at: new Date().toISOString() }).eq("id", pid);
        return jsonRes(req, { ok: true, thumbnailId: pid });
      }
      if (method === "POST" && sub === "view") {
        const auth = await getAuthUser(req);
        const vkey = auth.profile ? `u:${auth.profile.id}` : `ip:${ip}`;
        const { data: prev } = await admin
          .from("project_views")
          .select("viewed_at")
          .eq("project_id", pid)
          .eq("viewer_key", vkey)
          .maybeSingle();
        if (prev && Date.now() - new Date(prev.viewed_at).getTime() < 10 * 60 * 1000) {
          return jsonRes(req, { ok: true, views: proj.views || 0 });
        }
        await admin.from("project_views").upsert({ project_id: pid, viewer_key: vkey, viewed_at: new Date().toISOString() });
        const views = (proj.views || 0) + 1;
        await admin.from("projects").update({ views }).eq("id", pid);
        return jsonRes(req, { ok: true, views });
      }
      if (method === "POST" && sub === "fire") {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        const { data: ex } = await admin
          .from("project_fires")
          .select("project_id")
          .eq("project_id", pid)
          .eq("user_id", auth.user.id)
          .maybeSingle();
        if (ex) return jsonRes(req, { ok: false, error: "Project already fired" }, 400);
        await admin.from("project_fires").insert({ project_id: pid, user_id: auth.user.id });
        const { count } = await admin.from("project_fires").select("user_id", { count: "exact", head: true }).eq("project_id", pid);
        const fires = count || 1;
        await admin.from("projects").update({ fires }).eq("id", pid);
        if (proj.author_id !== auth.user.id) {
          await pushMessage(proj.author_id, {
            type: "fired",
            project: { id: pid, name: proj.name },
            user: { id: auth.user.id, username: auth.user.username },
          });
        }
        await pushAction(auth.user.id, { type: "fired-project", project: { id: pid, name: proj.name } });
        return jsonRes(req, { ok: true, fires });
      }
      if (method === "DELETE" && sub === "fire") {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        await admin.from("project_fires").delete().eq("project_id", pid).eq("user_id", auth.user.id);
        const { count } = await admin.from("project_fires").select("user_id", { count: "exact", head: true }).eq("project_id", pid);
        const fires = count || 0;
        await admin.from("projects").update({ fires }).eq("id", pid);
        return jsonRes(req, { ok: true, fires });
      }
      if (sub === "collaborators") {
        if (method === "GET") {
          const { data: cols } = await admin.from("project_collaborators").select("user_id").eq("project_id", pid);
          const ids = (cols || []).map((c: any) => c.user_id);
          const { data: users } = ids.length ? await admin.from("profiles").select("*").in("id", ids) : { data: [] };
          const list = [];
          for (const u of users || []) list.push(await formatUser(u, false));
          return jsonRes(req, { ok: true, collaborators: list });
        }
        if (method === "POST") {
          const auth = await requireAuth(req);
          if ("err" in auth) return auth.err;
          if (proj.author_id !== auth.user.id && !isStaff(auth.user)) return jsonRes(req, { ok: false, error: "Forbidden" }, 403);
          const body = await readJson(req);
          const target = await findProfileByTarget(String(body.username || body.userId || ""));
          if (!target) return jsonRes(req, { ok: false, error: "User not found" }, 404);
          await admin.from("project_collaborators").upsert({ project_id: pid, user_id: target.id });
          return jsonRes(req, { ok: true });
        }
        if (method === "DELETE" && subArg) {
          const auth = await requireAuth(req);
          if ("err" in auth) return auth.err;
          if (proj.author_id !== auth.user.id && !isStaff(auth.user)) return jsonRes(req, { ok: false, error: "Forbidden" }, 403);
          await admin.from("project_collaborators").delete().eq("project_id", pid).eq("user_id", Number(subArg));
          return jsonRes(req, { ok: true });
        }
      }
    }

    const mProj = path.match(/^\/projects\/([1-9]\d*)$/);
    if (mProj) {
      const pid = Number(mProj[1]);
      const { data: proj } = await admin.from("projects").select("*").eq("id", pid).maybeSingle();
      if (!proj) return jsonRes(req, { ok: false, error: "Project not found" }, 404);
      if (method === "GET") {
        if (proj.is_hidden) {
          const auth = await getAuthUser(req);
          if (!auth.profile || (auth.profile.id !== proj.author_id && !isStaff(auth.profile))) {
            return jsonRes(req, { ok: false, error: "Project not found" }, 404);
          }
        }
        const [formatted] = await formatProjectsList([proj]);
        return jsonRes(req, { ok: true, project: formatted });
      }
      if (method === "PATCH") {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        if (proj.author_id !== auth.user.id && !isStaff(auth.user)) return jsonRes(req, { ok: false, error: "Forbidden" }, 403);
        const body = await readJson(req);
        const patch: any = { updated_at: new Date().toISOString() };
        if (typeof body.name === "string") {
          const n = body.name.trim();
          if (!n || n.length > 100) return jsonRes(req, { ok: false, error: "Invalid name" }, 400);
          patch.name = n;
        }
        if (typeof body.description === "string") patch.description = body.description.slice(0, 1000);
        const { data: updated } = await admin.from("projects").update(patch).eq("id", pid).select("*").single();
        const [formatted] = await formatProjectsList([updated]);
        return jsonRes(req, { ok: true, project: formatted });
      }
      if (method === "PUT") {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        const { data: col } = await admin.from("project_collaborators").select("user_id").eq("project_id", pid).eq("user_id", auth.user.id).maybeSingle();
        if (proj.author_id !== auth.user.id && !col && !isStaff(auth.user)) return jsonRes(req, { ok: false, error: "Forbidden" }, 403);
        const ct = req.headers.get("content-type") || "";
        const patch: any = { updated_at: new Date().toISOString() };
        if (ct.includes("multipart/form-data")) {
          const fd = await req.formData();
          const file = fd.get("file") as File | null;
          if (fd.get("name")) patch.name = String(fd.get("name")).trim().slice(0, 100);
          if (fd.get("description") !== null) patch.description = String(fd.get("description")).slice(0, 1000);
          if (file) {
            if (file.size > 50 * 1024 * 1024) return jsonRes(req, { ok: false, error: "Max 50MB" }, 400);
            const buf = new Uint8Array(await file.arrayBuffer());
            const { error } = await admin.storage.from("projects").upload(`${pid}.sb3`, buf, { contentType: "application/octet-stream", upsert: true });
            if (error) return jsonRes(req, { ok: false, error: error.message }, 500);
            patch.file_size = file.size;
          }
        } else {
          const body = await readJson(req);
          if (typeof body.name === "string") patch.name = body.name.trim().slice(0, 100);
          if (typeof body.description === "string") patch.description = body.description.slice(0, 1000);
        }
        await admin.from("projects").update(patch).eq("id", pid);
        return jsonRes(req, { ok: true });
      }
      if (method === "DELETE") {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        if (proj.author_id !== auth.user.id && !isStaff(auth.user)) return jsonRes(req, { ok: false, error: "Forbidden" }, 403);
        await admin.storage.from("projects").remove([`${pid}.sb3`]).catch(() => {});
        await admin.storage.from("thumbnails").remove([`project-${pid}.png`]).catch(() => {});
        await admin.from("projects").delete().eq("id", pid);
        if (proj.author_id !== auth.user.id) {
          await logAdmin(auth.user, "delete-project", "project", pid, proj.name);
        }
        return jsonRes(req, { ok: true });
      }
    }

    // ==================== STUDIOS ====================
    if (method === "POST" && path === "/studios") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      const body = await readJson(req);
      const name = String(body.name || "").trim();
      const description = String(body.description || "").slice(0, 1000);
      if (!name || name.length > 100) return jsonRes(req, { ok: false, error: "Studio name must be 1-100 chars" }, 400);
      const { data: studio, error } = await admin
        .from("studios")
        .insert({ owner_id: auth.user.id, name, description, allow_projects: Boolean(body.allowProjects) })
        .select("*")
        .single();
      if (error || !studio) return jsonRes(req, { ok: false, error: error?.message || "Failed" }, 500);
      const [formatted] = await formatStudiosList([studio]);
      return jsonRes(req, { ok: true, studio: formatted });
    }

    const mStudioThumb = path.match(/^\/studios\/thumbnails\/([^/]+)$/);
    if (method === "GET" && mStudioThumb) {
      const sid = mStudioThumb[1];
      if (isPosIntStr(sid)) {
        const { data: s } = await admin.from("studios").select("has_thumbnail, updated_at").eq("id", Number(sid)).maybeSingle();
        if (s?.has_thumbnail) {
          return redirectRes(req, storagePublicUrl("thumbnails", `studio-${sid}.png`, new Date(s.updated_at || Date.now()).getTime()));
        }
      }
      return redirectRes(req, storagePublicUrl("thumbnails", "studio-default.png"), "public, max-age=3600");
    }

    const mStudioSub = path.match(/^\/studios\/([1-9]\d*)\/(projects|upload-thumbnail)(?:\/([1-9]\d*))?$/);
    if (mStudioSub) {
      const sid = Number(mStudioSub[1]);
      const sub = mStudioSub[2];
      const subId = mStudioSub[3] ? Number(mStudioSub[3]) : null;
      const { data: studio } = await admin.from("studios").select("*").eq("id", sid).maybeSingle();
      if (!studio) return jsonRes(req, { ok: false, error: "Studio not found" }, 404);
      if (method === "GET" && sub === "projects") {
        const { limit, offset } = parseLimitOffset(url, 40, 100);
        const { data: sp } = await admin
          .from("studio_projects")
          .select("project_id")
          .eq("studio_id", sid)
          .order("added_at", { ascending: false })
          .range(offset, offset + limit - 1);
        const pids = (sp || []).map((r: any) => r.project_id);
        const { data: projs } = pids.length ? await admin.from("projects").select("*").in("id", pids).eq("is_hidden", false) : { data: [] };
        return jsonRes(req, { ok: true, projects: await formatProjectsList(projs || []) });
      }
      if (method === "POST" && sub === "projects") {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        if (!studio.allow_projects && studio.owner_id !== auth.user.id && !isStaff(auth.user)) {
          return jsonRes(req, { ok: false, error: "Forbidden" }, 403);
        }
        const body = await readJson(req);
        const pid = Number(body.projectId);
        const { data: p } = await admin.from("projects").select("id").eq("id", pid).maybeSingle();
        if (!p) return jsonRes(req, { ok: false, error: "Project not found" }, 404);
        await admin.from("studio_projects").upsert({ studio_id: sid, project_id: pid, added_by: auth.user.id });
        return jsonRes(req, { ok: true });
      }
      if (method === "DELETE" && sub === "projects" && subId) {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        if (studio.owner_id !== auth.user.id && !isStaff(auth.user)) {
          return jsonRes(req, { ok: false, error: "Forbidden" }, 403);
        }
        await admin.from("studio_projects").delete().eq("studio_id", sid).eq("project_id", subId);
        return jsonRes(req, { ok: true });
      }
      if (method === "POST" && sub === "upload-thumbnail") {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        if (studio.owner_id !== auth.user.id && !isStaff(auth.user)) return jsonRes(req, { ok: false, error: "Forbidden" }, 403);
        const fd = await req.formData();
        const file = (fd.get("thumbnail") || fd.get("file")) as File | null;
        if (!file) return jsonRes(req, { ok: false, error: "No image provided" }, 400);
        const buf = new Uint8Array(await file.arrayBuffer());
        await admin.storage.from("thumbnails").upload(`studio-${sid}.png`, buf, { contentType: file.type || "image/png", upsert: true });
        await admin.from("studios").update({ has_thumbnail: true, updated_at: new Date().toISOString() }).eq("id", sid);
        return jsonRes(req, { ok: true, thumbnailId: sid });
      }
    }

    const mStudio = path.match(/^\/studios\/([1-9]\d*)$/);
    if (mStudio) {
      const sid = Number(mStudio[1]);
      const { data: studio } = await admin.from("studios").select("*").eq("id", sid).maybeSingle();
      if (!studio) return jsonRes(req, { ok: false, error: "Studio not found" }, 404);
      if (method === "GET") {
        const [formatted] = await formatStudiosList([studio]);
        return jsonRes(req, { ok: true, studio: formatted });
      }
      if (method === "PATCH") {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        if (studio.owner_id !== auth.user.id && !isStaff(auth.user)) return jsonRes(req, { ok: false, error: "Forbidden" }, 403);
        const body = await readJson(req);
        const patch: any = { updated_at: new Date().toISOString() };
        if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim().slice(0, 100);
        if (typeof body.description === "string") patch.description = body.description.slice(0, 1000);
        if (typeof body.allowProjects === "boolean") patch.allow_projects = body.allowProjects;
        const { data: updated } = await admin.from("studios").update(patch).eq("id", sid).select("*").single();
        const [formatted] = await formatStudiosList([updated]);
        return jsonRes(req, { ok: true, studio: formatted });
      }
      if (method === "DELETE") {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        if (studio.owner_id !== auth.user.id && !isStaff(auth.user)) return jsonRes(req, { ok: false, error: "Forbidden" }, 403);
        await admin.storage.from("thumbnails").remove([`studio-${sid}.png`]).catch(() => {});
        await admin.from("studios").delete().eq("id", sid);
        if (studio.owner_id !== auth.user.id) await logAdmin(auth.user, "delete-studio", "studio", sid, studio.name);
        return jsonRes(req, { ok: true });
      }
    }

    // ==================== FEATURED ====================
    if (method === "GET" && (path === "/featured/projects" || path === "/featured-projects")) {
      const { limit, offset } = parseLimitOffset(url, 40, 40);
      const { data: fp, count } = await admin
        .from("featured_projects")
        .select("project_id, featured_at", { count: "exact" })
        .order("featured_at", { ascending: false })
        .range(offset, offset + limit - 1);
      const pids = (fp || []).map((r: any) => r.project_id);
      const fMap = new Map((fp || []).map((r: any) => [r.project_id, r.featured_at]));
      const { data: projs } = pids.length ? await admin.from("projects").select("*").in("id", pids).eq("is_hidden", false) : { data: [] };
      const byId = new Map((await formatProjectsList(projs || [], fMap)).map((p: any) => [p.id, p]));
      const ordered = pids.map((id: number) => byId.get(id)).filter(Boolean);
      return jsonRes(req, { ok: true, total: count || 0, projects: ordered });
    }

    const mFeatProj = path.match(/^\/(?:featured\/projects|featured-projects)\/([1-9]\d*)$/);
    if (mFeatProj) {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const pid = Number(mFeatProj[1]);
      if (method === "POST") {
        const { data: p } = await admin.from("projects").select("id, name, author_id").eq("id", pid).maybeSingle();
        if (!p) return jsonRes(req, { ok: false, error: "Project not found" }, 404);
        await admin.from("featured_projects").upsert({ project_id: pid, featured_by: auth.user.id, featured_at: new Date().toISOString() });
        await pushMessage(p.author_id, { type: "featured", id: p.id, name: p.name, project: { id: p.id, name: p.name } });
        await logAdmin(auth.user, "feature-project", "project", pid, p.name);
        return jsonRes(req, { ok: true });
      }
      if (method === "DELETE") {
        await admin.from("featured_projects").delete().eq("project_id", pid);
        await logAdmin(auth.user, "unfeature-project", "project", pid);
        return jsonRes(req, { ok: true });
      }
    }

    if (method === "GET" && path === "/featured/studios") {
      const { limit, offset } = parseLimitOffset(url, 40, 40);
      const { data: fs, count } = await admin
        .from("featured_studios")
        .select("studio_id, featured_at", { count: "exact" })
        .order("featured_at", { ascending: false })
        .range(offset, offset + limit - 1);
      const sids = (fs || []).map((r: any) => r.studio_id);
      const fMap = new Map((fs || []).map((r: any) => [r.studio_id, r.featured_at]));
      const { data: studs } = sids.length ? await admin.from("studios").select("*").in("id", sids) : { data: [] };
      const byId = new Map((await formatStudiosList(studs || [], fMap)).map((s: any) => [s.id, s]));
      const ordered = sids.map((id: number) => byId.get(id)).filter(Boolean);
      return jsonRes(req, { ok: true, total: count || 0, studios: ordered });
    }

    const mFeatStudio = path.match(/^\/featured\/studios\/([1-9]\d*)$/);
    if (mFeatStudio) {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const sid = Number(mFeatStudio[1]);
      if (method === "POST") {
        const { data: s } = await admin.from("studios").select("id, name, owner_id").eq("id", sid).maybeSingle();
        if (!s) return jsonRes(req, { ok: false, error: "Studio not found" }, 404);
        await admin.from("featured_studios").upsert({ studio_id: sid, featured_by: auth.user.id, featured_at: new Date().toISOString() });
        await logAdmin(auth.user, "feature-studio", "studio", sid, s.name);
        return jsonRes(req, { ok: true });
      }
      if (method === "DELETE") {
        await admin.from("featured_studios").delete().eq("studio_id", sid);
        await logAdmin(auth.user, "unfeature-studio", "studio", sid);
        return jsonRes(req, { ok: true });
      }
    }

    // ==================== COMMENTS ====================
    if (path === "/comments/settings") {
      if (method === "GET") {
        const s = await getSettings();
        return jsonRes(req, { ok: true, enabled: s.comments_enabled !== false });
      }
      if (method === "PATCH") {
        const auth = await requireStaff(req);
        if ("err" in auth) return auth.err;
        const body = await readJson(req);
        if (typeof body.enabled !== "boolean") return jsonRes(req, { ok: false, error: "enabled must be boolean" }, 400);
        await admin.from("site_settings").update({ comments_enabled: body.enabled, updated_at: new Date().toISOString() }).eq("id", 1);
        await logAdmin(auth.user, "toggle-comments", "settings", "1", null, { enabled: body.enabled });
        return jsonRes(req, { ok: true, enabled: body.enabled });
      }
    }

    const mComm = path.match(/^\/(projects|users|studios)\/([1-9]\d*)\/comments(?:\/([1-9]\d*))?$/);
    if (mComm) {
      const scope = mComm[1] as "projects" | "users" | "studios";
      const targetId = Number(mComm[2]);
      const commentId = mComm[3] ? Number(mComm[3]) : null;
      const settings = await getSettings();

      const table = scope === "users" ? "profiles" : scope;
      const { data: targetRow } = await admin.from(table).select("*").eq("id", targetId).maybeSingle();
      if (!targetRow) return jsonRes(req, { ok: false, error: "Page not found" }, 404);
      const ownerId = scope === "users" ? targetRow.id : (scope === "projects" ? targetRow.author_id : targetRow.owner_id);
      const targetName = targetRow.name || targetRow.username;

      if (method === "GET" && !commentId) {
        const limit = Math.min(Math.max(1, Number(url.searchParams.get("limit") || 20)), 50);
        const before = url.searchParams.get("before") ? Number(url.searchParams.get("before")) : null;
        const thread = url.searchParams.get("thread") ? Number(url.searchParams.get("thread")) : null;
        const after = url.searchParams.get("after") ? Number(url.searchParams.get("after")) : null;

        const { data: allRows } = await admin
          .from("comments")
          .select("*")
          .eq("scope", scope)
          .eq("target_id", targetId)
          .order("id", { ascending: true });
        const rows = allRows || [];
        const aIds = [...new Set(rows.map((r: any) => r.author_id))];
        const { data: authors } = aIds.length ? await admin.from("profiles").select("id, username, avatar_frame").in("id", aIds) : { data: [] };
        const aMap = new Map((authors || []).map((a: any) => [a.id, a]));
        const rMap = new Map(rows.map((r: any) => [r.id, r]));
        const fmt = (c: any) => {
          const au = aMap.get(c.author_id);
          const parent = c.reply_to_id ? rMap.get(c.reply_to_id) : null;
          const pau = parent ? aMap.get(parent.author_id) : null;
          return {
            id: c.id,
            content: c.content,
            threadId: c.thread_id || null,
            replyTo: parent ? { id: parent.id, authorId: parent.author_id, username: pau?.username || "Unknown" } : null,
            createdAt: c.created_at,
            author: { id: au?.id || c.author_id, username: au?.username || "Unknown", avatarId: au?.id || 0, avatarFrame: au?.avatar_frame || null },
          };
        };
        if (thread) {
          const replies = rows.filter((r: any) => r.thread_id === thread && (!after || r.id > after));
          const page = replies.slice(0, limit);
          return jsonRes(req, { ok: true, replies: page.map(fmt), nextCursor: replies.length > limit ? page.at(-1).id : null });
        }
        const roots = rows.filter((r: any) => !r.thread_id && (!before || r.id < before));
        const page = roots.slice(-limit).reverse().map((r: any) => ({ ...fmt(r), replies: [] as any[], nextReplyCursor: null as number | null }));
        const vis = new Map(page.map((p: any) => [p.id, p]));
        for (const r of rows) {
          const rt = vis.get(r.thread_id);
          if (!rt) continue;
          if (rt.replies.length < 3) rt.replies.push(fmt(r));
          else rt.nextReplyCursor = rt.replies.at(-1).id;
        }
        return jsonRes(req, {
          ok: true,
          enabled: settings.comments_enabled !== false,
          total: rows.length,
          projectOwnerId: scope === "projects" ? ownerId : null,
          comments: page,
          nextCursor: roots.length > limit ? page.at(-1).id : null,
        });
      }

      if (method === "POST" && !commentId) {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        if (settings.comments_enabled === false && !isStaff(auth.user)) {
          return jsonRes(req, { ok: false, code: "COMMENTS_DISABLED", error: "Comments are disabled" }, 403);
        }
        if (auth.user.muted && !auth.user.is_owner) {
          return jsonRes(req, { ok: false, error: "You are muted" }, 403);
        }
        const body = await readJson(req);
        const content = String(body.content || "").trim();
        const replyToId = body.replyToId ? Number(body.replyToId) : null;
        if (!content || content.length > 500) return jsonRes(req, { ok: false, error: "Invalid comment" }, 400);

        let parent: any = null;
        if (replyToId) {
          const { data: p } = await admin.from("comments").select("*").eq("id", replyToId).maybeSingle();
          if (!p) return jsonRes(req, { ok: false, error: "Parent comment not found" }, 404);
          parent = p;
        }
        const { data: created, error } = await admin
          .from("comments")
          .insert({
            scope,
            target_id: targetId,
            author_id: auth.user.id,
            content,
            thread_id: parent ? (parent.thread_id || parent.id) : null,
            reply_to_id: parent ? parent.id : null,
          })
          .select("*")
          .single();
        if (error || !created) return jsonRes(req, { ok: false, error: error?.message || "Failed" }, 500);
        const { count } = await admin.from("comments").select("id", { count: "exact", head: true }).eq("scope", scope).eq("target_id", targetId);
        const recipientId = parent ? parent.author_id : ownerId;
        if (recipientId && recipientId !== auth.user.id) {
          const tMap = { projects: "project-commented", users: "profile-commented", studios: "studio-commented" };
          await pushMessage(recipientId, {
            type: parent ? "comment-replied" : tMap[scope],
            scope,
            target: { id: targetId, name: targetName },
            ...(scope === "projects" ? { project: { id: targetId, name: targetName } } : {}),
            commentId: created.id,
            user: { id: auth.user.id, username: auth.user.username },
          });
        }
        let parentAuthorName = "Unknown";
        if (parent) {
          const { data: pa } = await admin.from("profiles").select("username").eq("id", parent.author_id).maybeSingle();
          if (pa) parentAuthorName = pa.username;
        }
        return jsonRes(req, {
          ok: true,
          total: count || 1,
          comment: {
            id: created.id,
            content: created.content,
            threadId: created.thread_id || null,
            replyTo: parent ? { id: parent.id, authorId: parent.author_id, username: parentAuthorName } : null,
            createdAt: created.created_at,
            author: { id: auth.user.id, username: auth.user.username, avatarId: auth.user.id, avatarFrame: auth.user.avatar_frame || null },
          },
        }, 201);
      }

      if (method === "DELETE" && commentId) {
        const auth = await requireAuth(req);
        if ("err" in auth) return auth.err;
        const { data: c } = await admin.from("comments").select("*").eq("id", commentId).maybeSingle();
        if (!c) return jsonRes(req, { ok: false, error: "Comment not found" }, 404);
        if (!isStaff(auth.user) && c.author_id !== auth.user.id && ownerId !== auth.user.id) {
          return jsonRes(req, { ok: false, error: "Forbidden" }, 403);
        }
        await admin.from("comments").delete().or(`id.eq.${commentId},thread_id.eq.${commentId},reply_to_id.eq.${commentId}`);
        const { count } = await admin.from("comments").select("id", { count: "exact", head: true }).eq("scope", scope).eq("target_id", targetId);
        return jsonRes(req, { ok: true, commentId, removedIds: [commentId], total: count || 0 });
      }
    }

    // ==================== SEARCH ====================
    if (method === "GET" && path === "/search/projects") {
      const q = (url.searchParams.get("q") || "").trim();
      const sort = url.searchParams.get("sort") || "newest";
      const { limit, offset } = parseLimitOffset(url, 20, 40);
      let query = admin.from("projects").select("*", { count: "exact" }).eq("is_hidden", false);
      if (q) query = query.or(`name.ilike.%${q.replace(/[%_,()]/g, "")}%,description.ilike.%${q.replace(/[%_,()]/g, "")}%`);
      if (sort === "popular" || sort === "fires") query = query.order("fires", { ascending: false });
      else if (sort === "views") query = query.order("views", { ascending: false });
      else if (sort === "oldest") query = query.order("uploaded_at", { ascending: true });
      else query = query.order("uploaded_at", { ascending: false });
      const { data, count } = await query.range(offset, offset + limit - 1);
      return jsonRes(req, { ok: true, total: count || 0, results: await formatProjectsList(data || []) });
    }

    if (method === "GET" && path === "/search/studios") {
      const q = (url.searchParams.get("q") || "").trim();
      const { limit, offset } = parseLimitOffset(url, 20, 40);
      let query = admin.from("studios").select("*", { count: "exact" });
      if (q) query = query.or(`name.ilike.%${q.replace(/[%_,()]/g, "")}%,description.ilike.%${q.replace(/[%_,()]/g, "")}%`);
      const { data, count } = await query.order("created_at", { ascending: false }).range(offset, offset + limit - 1);
      return jsonRes(req, { ok: true, total: count || 0, results: await formatStudiosList(data || []) });
    }

    // ==================== ADMIN ====================
    if (method === "GET" && path === "/admin/overview") {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const [u, banned, staff, p, ph, s, fp, fs, c, ips, reps, pSums, settings] = await Promise.all([
        admin.from("profiles").select("id", { count: "exact", head: true }),
        admin.from("profiles").select("id", { count: "exact", head: true }).eq("banned", true),
        admin.from("profiles").select("id", { count: "exact", head: true }).in("role", ["dt-moderator", "dashteam"]),
        admin.from("projects").select("id", { count: "exact", head: true }),
        admin.from("projects").select("id", { count: "exact", head: true }).eq("is_hidden", true),
        admin.from("studios").select("id", { count: "exact", head: true }),
        admin.from("featured_projects").select("project_id", { count: "exact", head: true }),
        admin.from("featured_studios").select("studio_id", { count: "exact", head: true }),
        admin.from("comments").select("id", { count: "exact", head: true }),
        admin.from("banned_ips").select("ip", { count: "exact", head: true }),
        admin.from("reports").select("id", { count: "exact", head: true }).eq("status", "open"),
        admin.from("projects").select("views, fires"),
        getSettings(),
      ]);
      const totalViews = (pSums.data || []).reduce((acc: number, r: any) => acc + (r.views || 0), 0);
      const totalFires = (pSums.data || []).reduce((acc: number, r: any) => acc + (r.fires || 0), 0);
      return jsonRes(req, {
        ok: true,
        stats: {
          users: u.count || 0,
          bannedUsers: banned.count || 0,
          staffUsers: staff.count || 0,
          projects: p.count || 0,
          hiddenProjects: ph.count || 0,
          studios: s.count || 0,
          featuredProjects: fp.count || 0,
          featuredStudios: fs.count || 0,
          comments: c.count || 0,
          bannedIps: ips.count || 0,
          totalViews,
          totalFires,
        },
        settings,
      });
    }

    if (method === "GET" && path === "/admin/users") {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const q = (url.searchParams.get("q") || "").trim().replace(/[%_,()]/g, "");
      const roleFilter = url.searchParams.get("role") || "";
      const bannedFilter = url.searchParams.get("banned") || "";
      const { limit, offset } = parseLimitOffset(url, 50, 100);
      let query = admin.from("profiles").select("*", { count: "exact" });
      if (q) query = query.or(`username.ilike.%${q}%,email.ilike.%${q}%`);
      if (roleFilter) query = query.eq("role", roleFilter);
      if (bannedFilter === "true") query = query.eq("banned", true);
      if (bannedFilter === "false") query = query.eq("banned", false);
      const { data, count } = await query.order("id", { ascending: true }).range(offset, offset + limit - 1);
      const users = (data || []).map((u: any) => ({
        id: u.id,
        username: u.username,
        email: isAdmin(auth.user) ? u.email : null,
        role: u.role,
        isOwner: Boolean(u.is_owner),
        banned: Boolean(u.banned),
        banReason: u.ban_reason || "",
        banUntil: u.ban_until || null,
        muted: Boolean(u.muted),
        lastIp: isAdmin(auth.user) ? u.last_ip : null,
        joinedAt: u.joined_at,
        lastActive: u.last_active,
        description: u.description || "",
      }));
      return jsonRes(req, { ok: true, total: count || 0, users });
    }

    if (method === "POST" && path === "/admin/manage-user") {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const body = await readJson(req);
      const targetStr = String(body.targetUsername || body.username || body.userId || "").trim();
      const action = String(body.action || "").trim();
      if (!targetStr || !action) return jsonRes(req, { ok: false, error: "Target and action required" }, 400);
      const target = await findProfileByTarget(targetStr);
      if (!target) return jsonRes(req, { ok: false, error: "User not found" }, 404);

      if (action === "send-message") {
        const text = String(body.message || body.text || "").trim().slice(0, 500);
        if (!text) return jsonRes(req, { ok: false, error: "Message is empty" }, 400);
        await pushMessage(target.id, {
          type: "admin-message",
          content: text,
          from: { id: auth.user.id, username: auth.user.username },
        });
        await logAdmin(auth.user, "send-message", "user", target.id, target.username, { text });
        return jsonRes(req, { ok: true });
      }

      if (!canManageTarget(auth.user, target)) {
        return jsonRes(req, { ok: false, error: target.is_owner ? "Cannot modify the owner account" : "Insufficient role to manage this user" }, 403);
      }

      if (action === "ban-user") {
        const reason = String(body.reason || "Violation of JumpBlocks rules").slice(0, 300);
        const banUntil = body.banUntil ? new Date(body.banUntil).toISOString() : null;
        await admin.from("profiles").update({ banned: true, ban_reason: reason, ban_until: banUntil }).eq("id", target.id);
        await logAdmin(auth.user, "ban-user", "user", target.id, target.username, { reason, banUntil });
      } else if (action === "unban-user") {
        await admin.from("profiles").update({ banned: false, ban_reason: null, ban_until: null }).eq("id", target.id);
        await logAdmin(auth.user, "unban-user", "user", target.id, target.username);
      } else if (action === "mute-user") {
        await admin.from("profiles").update({ muted: true }).eq("id", target.id);
        await logAdmin(auth.user, "mute-user", "user", target.id, target.username);
      } else if (action === "unmute-user") {
        await admin.from("profiles").update({ muted: false }).eq("id", target.id);
        await logAdmin(auth.user, "unmute-user", "user", target.id, target.username);
      } else if (action === "ban-ip") {
        if (!target.last_ip || target.last_ip === "unknown") return jsonRes(req, { ok: false, error: "No recorded IP for user" }, 400);
        await admin.from("banned_ips").upsert({ ip: target.last_ip, reason: String(body.reason || ""), banned_by: auth.user.id });
        await logAdmin(auth.user, "ban-ip", "user", target.id, target.username, { ip: target.last_ip });
      } else if (action === "unban-ip") {
        if (target.last_ip) await admin.from("banned_ips").delete().eq("ip", target.last_ip);
        await logAdmin(auth.user, "unban-ip", "user", target.id, target.username, { ip: target.last_ip });
      } else if (action === "reset-avatar") {
        await admin.storage.from("avatars").remove([`${target.id}.png`]).catch(() => {});
        await admin.from("profiles").update({ has_avatar: false }).eq("id", target.id);
        await logAdmin(auth.user, "reset-avatar", "user", target.id, target.username);
      } else if (action === "reset-description") {
        await admin.from("profiles").update({ description: "" }).eq("id", target.id);
        await logAdmin(auth.user, "reset-description", "user", target.id, target.username);
      } else if (action === "promote") {
        const newRole = String(body.role || "");
        if (!ROLES.includes(newRole as any)) return jsonRes(req, { ok: false, error: "Invalid role" }, 400);
        // Owner can grant any role (including dashteam = Admin!). Non-owner admin can only grant strictly lower than themselves.
        if (!auth.user.is_owner && roleIdx(newRole) >= roleIdx(auth.user.role)) {
          return jsonRes(req, { ok: false, error: "Only the owner can assign this role" }, 403);
        }
        const patch: any = { role: newRole };
        if (newRole === "dash-supporter" || roleIdx(newRole) >= roleIdx("dt-moderator")) {
          patch.subscription = {
            status: "active",
            startDate: new Date().toISOString(),
            endDate: body.endDate ? new Date(body.endDate).toISOString() : "9999-01-01T00:00:00.000Z",
          };
        }
        await admin.from("profiles").update(patch).eq("id", target.id);
        await pushMessage(target.id, { type: "promoted", role: newRole });
        await logAdmin(auth.user, "change-role", "user", target.id, target.username, { from: target.role, to: newRole });
      } else if (["update-account", "change-username", "change-email", "change-password"].includes(action)) {
        if (!isAdmin(auth.user)) return jsonRes(req, { ok: false, error: "Admin role required" }, 403);
        const newU = action === "change-username" ? body.newUsername : body.newUsername ?? body.editUsername;
        const newE = action === "change-email" ? body.newEmail : body.newEmail ?? body.email;
        const newP = action === "change-password" ? body.newPassword : body.newPassword ?? body.password;
        const patch: any = {};
        const authPatch: any = {};
        if (newU) {
          if (!isValidUsername(String(newU).trim())) return jsonRes(req, { ok: false, error: "Invalid username" }, 400);
          patch.username = String(newU).trim();
        }
        if (newE) {
          if (!isValidEmail(String(newE).trim())) return jsonRes(req, { ok: false, error: "Invalid email" }, 400);
          patch.email = String(newE).trim().toLowerCase();
          authPatch.email = patch.email;
          authPatch.email_confirm = true;
        }
        if (newP) {
          if (String(newP).length < 8) return jsonRes(req, { ok: false, error: "Password min 8 chars" }, 400);
          authPatch.password = String(newP);
        }
        if (Object.keys(authPatch).length) {
          const { error } = await admin.auth.admin.updateUserById(target.auth_id, authPatch);
          if (error) return jsonRes(req, { ok: false, error: error.message }, 400);
        }
        if (Object.keys(patch).length) {
          const { error } = await admin.from("profiles").update(patch).eq("id", target.id);
          if (error) return jsonRes(req, { ok: false, error: error.message }, 400);
        }
        await logAdmin(auth.user, "update-account", "user", target.id, target.username, { fields: Object.keys({ ...patch, ...(newP ? { password: true } : {}) }) });
      } else {
        return jsonRes(req, { ok: false, error: "Unknown action" }, 400);
      }
      return jsonRes(req, { ok: true });
    }

    if (method === "POST" && path === "/admin/delete-account") {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const body = await readJson(req);
      const target = await findProfileByTarget(String(body.username || body.targetUsername || ""));
      if (!target) return jsonRes(req, { ok: false, error: "User not found" }, 404);
      if (!canManageTarget(auth.user, target)) return jsonRes(req, { ok: false, error: "Forbidden" }, 403);
      const { data: uProjs } = await admin.from("projects").select("id").eq("author_id", target.id);
      for (const p of uProjs || []) {
        await admin.storage.from("projects").remove([`${p.id}.sb3`]).catch(() => {});
        await admin.storage.from("thumbnails").remove([`project-${p.id}.png`]).catch(() => {});
      }
      await admin.storage.from("avatars").remove([`${target.id}.png`]).catch(() => {});
      await admin.auth.admin.deleteUser(target.auth_id).catch(() => {});
      await admin.from("profiles").delete().eq("id", target.id);
      await logAdmin(auth.user, "delete-account", "user", target.id, target.username);
      return jsonRes(req, { ok: true, message: "Deleted" });
    }

    if (method === "GET" && path === "/admin/projects") {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const q = (url.searchParams.get("q") || "").trim().replace(/[%_,()]/g, "");
      const { limit, offset } = parseLimitOffset(url, 50, 100);
      let query = admin.from("projects").select("*", { count: "exact" });
      if (q) query = query.or(`name.ilike.%${q}%,description.ilike.%${q}%`);
      const { data, count } = await query.order("id", { ascending: false }).range(offset, offset + limit - 1);
      const { data: fp } = await admin.from("featured_projects").select("project_id");
      const fSet = new Set((fp || []).map((r: any) => r.project_id));
      const list = await formatProjectsList(data || []);
      const hiddenMap = new Map((data || []).map((r: any) => [r.id, Boolean(r.is_hidden)]));
      return jsonRes(req, {
        ok: true,
        total: count || 0,
        projects: list.map((p: any) => ({ ...p, isFeatured: fSet.has(p.id), isHidden: hiddenMap.get(p.id) || false })),
      });
    }

    const mToggleHide = path.match(/^\/admin\/projects\/([1-9]\d*)\/toggle-hide$/);
    if (method === "POST" && mToggleHide) {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const pid = Number(mToggleHide[1]);
      const { data: p } = await admin.from("projects").select("id, name, is_hidden").eq("id", pid).maybeSingle();
      if (!p) return jsonRes(req, { ok: false, error: "Not found" }, 404);
      const next = !p.is_hidden;
      await admin.from("projects").update({ is_hidden: next }).eq("id", pid);
      if (next) await admin.from("featured_projects").delete().eq("project_id", pid);
      await logAdmin(auth.user, next ? "hide-project" : "unhide-project", "project", pid, p.name);
      return jsonRes(req, { ok: true, isHidden: next });
    }

    if (method === "GET" && path === "/admin/studios") {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const q = (url.searchParams.get("q") || "").trim().replace(/[%_,()]/g, "");
      const { limit, offset } = parseLimitOffset(url, 50, 100);
      let query = admin.from("studios").select("*", { count: "exact" });
      if (q) query = query.or(`name.ilike.%${q}%,description.ilike.%${q}%`);
      const { data, count } = await query.order("id", { ascending: false }).range(offset, offset + limit - 1);
      const { data: fs } = await admin.from("featured_studios").select("studio_id");
      const fSet = new Set((fs || []).map((r: any) => r.studio_id));
      const list = await formatStudiosList(data || []);
      return jsonRes(req, {
        ok: true,
        total: count || 0,
        studios: list.map((s: any) => ({ ...s, isFeatured: fSet.has(s.id) })),
      });
    }

    if (method === "GET" && path === "/admin/comments") {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const { limit, offset } = parseLimitOffset(url, 50, 100);
      const { data, count } = await admin
        .from("comments")
        .select("*", { count: "exact" })
        .order("id", { ascending: false })
        .range(offset, offset + limit - 1);
      const aIds = [...new Set((data || []).map((c: any) => c.author_id))];
      const { data: authors } = aIds.length ? await admin.from("profiles").select("id, username").in("id", aIds) : { data: [] };
      const aMap = new Map((authors || []).map((a: any) => [a.id, a.username]));
      return jsonRes(req, {
        ok: true,
        total: count || 0,
        comments: (data || []).map((c: any) => ({
          id: c.id,
          scope: c.scope,
          targetId: c.target_id,
          authorId: c.author_id,
          authorUsername: aMap.get(c.author_id) || "Unknown",
          content: c.content,
          createdAt: c.created_at,
        })),
      });
    }

    const mDelComm = path.match(/^\/admin\/comments\/([1-9]\d*)$/);
    if (method === "DELETE" && mDelComm) {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const cid = Number(mDelComm[1]);
      await admin.from("comments").delete().or(`id.eq.${cid},thread_id.eq.${cid},reply_to_id.eq.${cid}`);
      await logAdmin(auth.user, "delete-comment", "comment", cid);
      return jsonRes(req, { ok: true });
    }

    if (path === "/admin/banned-ips") {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      if (method === "GET") {
        const { data } = await admin.from("banned_ips").select("*").order("created_at", { ascending: false });
        return jsonRes(req, { ok: true, ips: data || [] });
      }
      if (method === "POST") {
        const body = await readJson(req);
        const targetIp = String(body.ip || "").trim();
        if (!targetIp) return jsonRes(req, { ok: false, error: "IP required" }, 400);
        await admin.from("banned_ips").upsert({ ip: targetIp, reason: String(body.reason || ""), banned_by: auth.user.id });
        await logAdmin(auth.user, "ban-ip", "ip", targetIp);
        return jsonRes(req, { ok: true });
      }
    }
    const mUnbanIp = path.match(/^\/admin\/banned-ips\/(.+)$/);
    if (method === "DELETE" && mUnbanIp) {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const targetIp = decodeURIComponent(mUnbanIp[1]);
      await admin.from("banned_ips").delete().eq("ip", targetIp);
      await logAdmin(auth.user, "unban-ip", "ip", targetIp);
      return jsonRes(req, { ok: true });
    }

    if (path === "/admin/settings") {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      if (method === "GET") return jsonRes(req, { ok: true, settings: await getSettings() });
      if (method === "PATCH") {
        const body = await readJson(req);
        const patch: any = { updated_at: new Date().toISOString() };
        if (typeof body.comments_enabled === "boolean") patch.comments_enabled = body.comments_enabled;
        if (typeof body.registrations_enabled === "boolean") patch.registrations_enabled = body.registrations_enabled;
        if (typeof body.maintenance_mode === "boolean") patch.maintenance_mode = body.maintenance_mode;
        if (typeof body.announcement_text === "string") patch.announcement_text = body.announcement_text.slice(0, 400);
        if (typeof body.announcement_link === "string") patch.announcement_link = body.announcement_link.slice(0, 300);
        if (typeof body.announcement_type === "string") patch.announcement_type = body.announcement_type.slice(0, 20);
        const { data } = await admin.from("site_settings").update(patch).eq("id", 1).select("*").single();
        await logAdmin(auth.user, "update-settings", "settings", "1", null, patch);
        return jsonRes(req, { ok: true, settings: data });
      }
    }

    if (method === "POST" && path === "/admin/broadcast") {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      if (!isAdmin(auth.user)) return jsonRes(req, { ok: false, error: "Admin role required" }, 403);
      const body = await readJson(req);
      const text = String(body.message || "").trim().slice(0, 500);
      if (!text) return jsonRes(req, { ok: false, error: "Message required" }, 400);
      const { data: users } = await admin.from("profiles").select("id");
      for (const u of users || []) {
        await pushMessage(u.id, { type: "admin-message", content: text, from: { id: auth.user.id, username: auth.user.username } });
      }
      await logAdmin(auth.user, "broadcast", "all", null, null, { count: (users || []).length, text });
      return jsonRes(req, { ok: true, sent: (users || []).length });
    }


    // REPORTS
    if (method === "POST" && path === "/reports") {
      const auth = await requireAuth(req);
      if ("err" in auth) return auth.err;
      const body = await readJson(req);
      const targetType = String(body.targetType || "").trim();
      const targetId = Number(body.targetId);
      const reason = String(body.reason || "").trim().slice(0, 500);
      if (!["project", "user", "studio", "comment"].includes(targetType) || !Number.isInteger(targetId) || targetId < 1 || !reason) {
        return jsonRes(req, { ok: false, error: "Invalid report" }, 400);
      }
      const { data: rep, error } = await admin.from("reports").insert({
        reporter_id: auth.user.id, target_type: targetType, target_id: targetId, reason,
      }).select("*").single();
      if (error) return jsonRes(req, { ok: false, error: error.message }, 500);
      return jsonRes(req, { ok: true, report: rep }, 201);
    }

    if (method === "GET" && path === "/admin/reports") {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const statusFilter = url.searchParams.get("status") || "";
      const { limit, offset } = parseLimitOffset(url, 50, 100);
      let query = admin.from("reports").select("*", { count: "exact" });
      if (["open", "resolved", "dismissed"].includes(statusFilter)) query = query.eq("status", statusFilter);
      const { data, count } = await query.order("id", { ascending: false }).range(offset, offset + limit - 1);
      const rIds = [...new Set((data || []).flatMap((r: any) => [r.reporter_id, r.resolved_by]).filter(Boolean))];
      const { data: profs } = rIds.length ? await admin.from("profiles").select("id, username").in("id", rIds) : { data: [] };
      const pMap = new Map((profs || []).map((u: any) => [u.id, u.username]));
      return jsonRes(req, {
        ok: true, total: count || 0,
        reports: (data || []).map((r: any) => ({
          id: r.id, reporterId: r.reporter_id, reporterUsername: pMap.get(r.reporter_id) || "Unknown",
          targetType: r.target_type, targetId: r.target_id, reason: r.reason, status: r.status,
          resolutionNote: r.resolution_note || "", resolvedByUsername: r.resolved_by ? (pMap.get(r.resolved_by) || "Staff") : null,
          createdAt: r.created_at, resolvedAt: r.resolved_at,
        })),
      });
    }

    const mRep = path.match(/^\/admin\/reports\/([1-9]\d*)$/);
    if (mRep && (method === "PATCH" || method === "DELETE")) {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const rid = Number(mRep[1]);
      if (method === "DELETE") {
        await admin.from("reports").delete().eq("id", rid);
        await logAdmin(auth.user, "delete-report", "report", rid);
        return jsonRes(req, { ok: true });
      }
      const body = await readJson(req);
      const status = String(body.status || "resolved");
      if (!["open", "resolved", "dismissed"].includes(status)) return jsonRes(req, { ok: false, error: "Invalid status" }, 400);
      await admin.from("reports").update({
        status, resolution_note: String(body.resolutionNote || "").slice(0, 300),
        resolved_by: status === "open" ? null : auth.user.id,
        resolved_at: status === "open" ? null : new Date().toISOString(),
      }).eq("id", rid);
      await logAdmin(auth.user, `report-${status}`, "report", rid, null, { note: body.resolutionNote || "" });
      return jsonRes(req, { ok: true });
    }

    if (method === "GET" && path === "/admin/logs") {
      const auth = await requireStaff(req);
      if ("err" in auth) return auth.err;
      const { limit, offset } = parseLimitOffset(url, 60, 200);
      const { data } = await admin
        .from("admin_logs")
        .select("*")
        .order("id", { ascending: false })
        .range(offset, offset + limit - 1);
      return jsonRes(req, { ok: true, logs: data || [] });
    }

    return jsonRes(req, { ok: false, error: `Not found: ${method} ${path}` }, 404);
  } catch (err: any) {
    console.error("API error:", method, path, err);
    return jsonRes(req, { ok: false, error: err?.message || "Internal server error" }, 500);
  }
}

Deno.serve(async (req: Request) => {
  const res = await handleReq(req);
  if (req.method.toUpperCase() === "HEAD") return new Response(null, { status: res.status, headers: res.headers });
  return res;
});
