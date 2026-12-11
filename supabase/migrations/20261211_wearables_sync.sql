-- Migration ALTYO : Synchronisation automatique montres connectées (Strava, Polar, Garmin, Health Connect)

-- 1. Table des intégrations utilisateurs (tokens OAuth isolés par RLS)
CREATE TABLE IF NOT EXISTS public.user_integrations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider IN ('strava', 'garmin', 'polar', 'coros', 'suunto', 'health_connect')),
    provider_athlete_id TEXT NOT NULL,
    access_token TEXT NOT NULL,
    refresh_token TEXT,
    token_secret TEXT, -- Utilisé pour OAuth 1.0a (Garmin)
    expires_at TIMESTAMPTZ,
    scopes TEXT[],
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'revoked', 'error')),
    last_synced_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(provider, provider_athlete_id),
    UNIQUE(user_id, provider)
);

ALTER TABLE public.user_integrations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own wearable integrations"
    ON public.user_integrations FOR SELECT
    USING (auth.uid() = user_id);

CREATE POLICY "Users can delete their own wearable integrations"
    ON public.user_integrations FOR DELETE
    USING (auth.uid() = user_id);

-- 2. File d'attente des Webhooks (réponse HTTP 200 immédiate < 2s garantie)
CREATE TABLE IF NOT EXISTS public.webhook_events_queue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider TEXT NOT NULL,
    provider_athlete_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    external_activity_id TEXT,
    raw_payload JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'duplicate', 'failed')),
    attempts INT NOT NULL DEFAULT 0,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_webhook_queue_status ON public.webhook_events_queue(status, created_at);
ALTER TABLE public.webhook_events_queue ENABLE ROW LEVEL SECURITY;
-- Aucun accès client direct : uniquement via Service Role dans les Edge Functions

-- 3. Extension de la table activities existante pour le dédoublonnage multi-sources
DO $$
BEGIN
    IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'activities') THEN
        ALTER TABLE public.activities
            ADD COLUMN IF NOT EXISTS external_source TEXT,
            ADD COLUMN IF NOT EXISTS external_id TEXT,
            ADD COLUMN IF NOT EXISTS dedup_hash TEXT;

        CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_external_unique
            ON public.activities(user_id, external_source, external_id)
            WHERE external_id IS NOT NULL;

        CREATE INDEX IF NOT EXISTS idx_activities_dedup_hash
            ON public.activities(user_id, dedup_hash)
            WHERE dedup_hash IS NOT NULL;
    END IF;
END $$;
