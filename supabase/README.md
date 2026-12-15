# JumpBlocks Supabase Backend

JumpBlocks uses **Supabase** (Postgres + Auth + Storage + Edge Functions) instead of the legacy Node server.

- `schema.sql` — full PostgreSQL schema (17 RLS-enabled tables + 4 public-read Storage buckets: `projects`, `thumbnails`, `avatars`, `avatar-frames`).
- `functions/api/index.ts` — Deno Edge Function implementing the Dash-compatible REST API plus full Admin Panel endpoints (overview stats, users/roles/ban/mute/IP-ban/edit/DM, projects/hide/feature, studios/feature, comments, reports, site settings & live announcement banner, broadcast, audit logs).

## Deploy

```bash
supabase link --project-ref yggkbnmgpekpidbvpkfk
supabase db push
supabase functions deploy api --no-verify-jwt
```

All tables have Row Level Security enabled with zero public policies; direct anon access to `profiles` (emails, IPs) returns empty results. Only the Edge Function (`service_role`) accesses database rows and writes to Storage.
