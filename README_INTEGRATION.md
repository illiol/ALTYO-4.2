# ALTYO — Module de Synchronisation Automatique des Montres Connectées

Ce dossier contient l'architecture complète prête à être intégrée et compilée dans votre projet ALTYO (Backend Supabase + Frontend / Pont natif Android Health Connect).

## Structure du dossier

1. **`supabase/migrations/20261211_wearables_sync.sql`**
   - Table `user_integrations` (stockage sécurisé des tokens OAuth Strava, Polar, Garmin, Coros, Suunto avec RLS strict par utilisateur).
   - Table `webhook_events_queue` (file d'attente asynchrone pour répondre < 2s aux webhooks).
   - Colonnes de dédoublonnage sur la table `activities` (`external_source`, `external_id`, `dedup_hash`).

2. **`supabase/functions/oauth-callback/index.ts`**
   - Edge Function gérant l'échange de code OAuth2 (Strava, Polar, etc.) et l'enregistrement sécurisé dans `user_integrations`.

3. **`supabase/functions/webhook-strava/index.ts`**
   - Validation du challenge GET Strava (`hub.challenge`) et réception instantanée (< 200ms) des événements POST `activity/create` dans la queue.

4. **`supabase/functions/webhook-polar/index.ts`**
   - Vérification de signature HMAC-SHA256 et mise en file d'attente des exercices Polar AccessLink v3.

5. **`supabase/functions/webhook-garmin/index.ts`**
   - Réception des notifications Push Garmin Health API (Activity & FIT files) et mise en file d'attente.

6. **`supabase/functions/sync-worker/index.ts`**
   - Worker déclenché par Database Webhook Supabase sur insertion dans `webhook_events_queue`.
   - Rafraîchit automatiquement les tokens expirés, télécharge les traces/FIT, calcule le hash de dédoublonnage et insère l'activité.

7. **`android-health-connect/HealthConnectSyncManager.ts`**
   - Module client TypeScript (compatible Capacitor / React Native) pour lire automatiquement en arrière-plan les séances GPS et cardio depuis Android Health Connect (Samsung Galaxy Watch, Pixel Watch, Xiaomi, Amazfit, etc.).

8. **`frontend/WearableConnectionsPanel.tsx`**
   - Composant UI prêt à intégrer dans les paramètres d'ALTYO pour connecter/déconnecter les comptes et déclencher une synchro Health Connect.

## Déploiement rapide

1. Appliquez la migration SQL dans votre projet Supabase (`supabase db push`).
2. Configurez vos secrets dans Supabase (`supabase secrets set STRAVA_CLIENT_ID=... STRAVA_CLIENT_SECRET=... STRAVA_VERIFY_TOKEN=... POLAR_CLIENT_ID=... POLAR_CLIENT_SECRET=... GARMIN_CONSUMER_KEY=... GARMIN_CONSUMER_SECRET=...`).
3. Déployez les Edge Functions (`supabase functions deploy --no-verify-jwt webhook-strava webhook-polar webhook-garmin` et `supabase functions deploy oauth-callback sync-worker`).
4. Créez un Database Webhook dans Supabase sur la table `webhook_events_queue` (événement `INSERT`) pointant vers la fonction `sync-worker`.
