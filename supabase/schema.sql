-- JumpBlocks Database Schema (Supabase Postgres + RLS)
-- Applied migrations: jumpblocks_init_schema (20261215143812), jumpblocks_reports (20261215144933)

CREATE TABLE IF NOT EXISTS public.profiles (
    id BIGSERIAL PRIMARY KEY,
    auth_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    username TEXT UNIQUE NOT NULL,
    username_lower TEXT GENERATED ALWAYS AS (lower(username)) STORED UNIQUE,
    email TEXT UNIQUE,
    role TEXT NOT NULL DEFAULT 'dasher+' CHECK (role IN ('dasher','dasher+','dash-supporter','dt-moderator','dashteam')),
    is_owner BOOLEAN NOT NULL DEFAULT FALSE,
    banned BOOLEAN NOT NULL DEFAULT FALSE,
    ban_reason TEXT,
    ban_until TIMESTAMPTZ,
    muted BOOLEAN NOT NULL DEFAULT FALSE,
    last_ip TEXT,
    avatar_frame TEXT,
    has_avatar BOOLEAN NOT NULL DEFAULT FALSE,
    scratch_username TEXT,
    gradient TEXT,
    description TEXT NOT NULL DEFAULT '',
    recommended_project_id BIGINT,
    links JSONB NOT NULL DEFAULT '[]'::jsonb,
    achievements JSONB NOT NULL DEFAULT '[]'::jsonb,
    subscription JSONB NOT NULL DEFAULT '{"status":"none","startDate":null,"endDate":null}'::jsonb,
    unread_messages INTEGER NOT NULL DEFAULT 0,
    last_comment_at TIMESTAMPTZ,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_active TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.banned_ips (
    ip TEXT PRIMARY KEY,
    reason TEXT,
    banned_by BIGINT REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.projects (
    id BIGSERIAL PRIMARY KEY,
    author_id BIGINT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    parent_id BIGINT REFERENCES public.projects(id) ON DELETE SET NULL,
    file_size BIGINT NOT NULL DEFAULT 0,
    has_thumbnail BOOLEAN NOT NULL DEFAULT FALSE,
    views INTEGER NOT NULL DEFAULT 0,
    fires INTEGER NOT NULL DEFAULT 0,
    forks INTEGER NOT NULL DEFAULT 0,
    is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_projects_author ON public.projects(author_id);
CREATE INDEX IF NOT EXISTS idx_projects_uploaded ON public.projects(uploaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_parent ON public.projects(parent_id);

CREATE TABLE IF NOT EXISTS public.project_fires (
    project_id BIGINT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.project_collaborators (
    project_id BIGINT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.project_views (
    project_id BIGINT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    viewer_key TEXT NOT NULL,
    viewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, viewer_key)
);

CREATE TABLE IF NOT EXISTS public.studios (
    id BIGSERIAL PRIMARY KEY,
    owner_id BIGINT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    allow_projects BOOLEAN NOT NULL DEFAULT FALSE,
    has_thumbnail BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_studios_owner ON public.studios(owner_id);

CREATE TABLE IF NOT EXISTS public.studio_projects (
    studio_id BIGINT NOT NULL REFERENCES public.studios(id) ON DELETE CASCADE,
    project_id BIGINT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    added_by BIGINT REFERENCES public.profiles(id) ON DELETE SET NULL,
    added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (studio_id, project_id)
);

CREATE TABLE IF NOT EXISTS public.featured_projects (
    project_id BIGINT PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
    featured_by BIGINT REFERENCES public.profiles(id) ON DELETE SET NULL,
    featured_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.featured_studios (
    studio_id BIGINT PRIMARY KEY REFERENCES public.studios(id) ON DELETE CASCADE,
    featured_by BIGINT REFERENCES public.profiles(id) ON DELETE SET NULL,
    featured_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.follows (
    follower_id BIGINT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    following_id BIGINT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (follower_id, following_id)
);

CREATE INDEX IF NOT EXISTS idx_follows_following ON public.follows(following_id);

CREATE TABLE IF NOT EXISTS public.comments (
    id BIGSERIAL PRIMARY KEY,
    scope TEXT NOT NULL CHECK (scope IN ('projects','users','studios')),
    target_id BIGINT NOT NULL,
    author_id BIGINT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    thread_id BIGINT REFERENCES public.comments(id) ON DELETE CASCADE,
    reply_to_id BIGINT REFERENCES public.comments(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_comments_scope_target ON public.comments(scope, target_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_comments_thread ON public.comments(thread_id, id ASC);

CREATE TABLE IF NOT EXISTS public.messages (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    payload JSONB NOT NULL,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_messages_user ON public.messages(user_id, id DESC);

CREATE TABLE IF NOT EXISTS public.user_actions (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    payload JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_actions_user ON public.user_actions(user_id, id DESC);

CREATE TABLE IF NOT EXISTS public.site_settings (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    comments_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    registrations_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    announcement_text TEXT NOT NULL DEFAULT '',
    announcement_link TEXT NOT NULL DEFAULT '',
    announcement_type TEXT NOT NULL DEFAULT 'info',
    maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.site_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.reports (
    id BIGSERIAL PRIMARY KEY,
    reporter_id BIGINT REFERENCES public.profiles(id) ON DELETE SET NULL,
    target_type TEXT NOT NULL CHECK (target_type IN ('project', 'user', 'studio', 'comment')),
    target_id BIGINT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
    resolved_by BIGINT REFERENCES public.profiles(id) ON DELETE SET NULL,
    resolution_note TEXT DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_reports_status ON public.reports(status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.admin_logs (
    id BIGSERIAL PRIMARY KEY,
    admin_id BIGINT REFERENCES public.profiles(id) ON DELETE SET NULL,
    admin_username TEXT,
    action TEXT NOT NULL,
    target_type TEXT,
    target_id TEXT,
    target_name TEXT,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_logs_created ON public.admin_logs(created_at DESC);

-- Enable Row Level Security on every table (all access controlled via Edge Function / service_role)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.banned_ips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_fires ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_collaborators ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.featured_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.featured_studios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_logs ENABLE ROW LEVEL SECURITY;

-- Storage buckets (public read, writes via Edge Function only)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES
    ('projects', 'projects', true, 52428800),
    ('thumbnails', 'thumbnails', true, 5242880),
    ('avatars', 'avatars', true, 5242880),
    ('avatar-frames', 'avatar-frames', true, 2097152)
ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public, file_size_limit = EXCLUDED.file_size_limit;

DROP POLICY IF EXISTS "Public read jumpblocks buckets" ON storage.objects;
CREATE POLICY "Public read jumpblocks buckets"
ON storage.objects FOR SELECT
USING (bucket_id IN ('projects', 'thumbnails', 'avatars', 'avatar-frames'));
