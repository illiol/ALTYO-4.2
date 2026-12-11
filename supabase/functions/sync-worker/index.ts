import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

// Génère une empreinte de dédoublonnage (start_time arrondi à 2 min + distance arrondie à 100m)
function computeDedupHash(startDateIso: string, distanceMeters: number): string {
  const timestampBucket = Math.floor(new Date(startDateIso).getTime() / (120 * 1000));
  const distanceBucket = Math.round(distanceMeters / 100);
  return `${timestampBucket}_${distanceBucket}`;
}

async function refreshStravaTokenIfNeeded(supabaseAdmin: any, integration: any) {
  const expiresAt = new Date(integration.expires_at).getTime();
  if (Date.now() < expiresAt - 5 * 60 * 1000) {
    return integration.access_token;
  }

  const res = await fetch("https://www.strava.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: Deno.env.get("STRAVA_CLIENT_ID"),
      client_secret: Deno.env.get("STRAVA_CLIENT_SECRET"),
      grant_type: "refresh_token",
      refresh_token: integration.refresh_token,
    }),
  });

  const data = await res.json();
  if (!res.ok) throw new Error("Failed to refresh Strava token");

  await supabaseAdmin.from("user_integrations").update({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: new Date(data.expires_at * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("id", integration.id);

  return data.access_token;
}

serve(async (req) => {
  const supabaseAdmin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  // Appelé via Database Webhook Supabase sur INSERT dans webhook_events_queue
  const body = await req.json();
  const event = body.record;
  if (!event || event.status !== "pending") {
    return new Response("No pending event", { status: 200 });
  }

  await supabaseAdmin
    .from("webhook_events_queue")
    .update({ status: "processing", attempts: (event.attempts || 0) + 1 })
    .eq("id", event.id);

  try {
    const { data: integration, error: intError } = await supabaseAdmin
      .from("user_integrations")
      .select("*")
      .eq("provider", event.provider)
      .eq("provider_athlete_id", event.provider_athlete_id)
      .eq("status", "active")
      .single();

    if (intError || !integration) {
      throw new Error(`No active integration for ${event.provider} athlete ${event.provider_athlete_id}`);
    }

    let normalizedActivity: any = null;

    if (event.provider === "strava") {
      const token = await refreshStravaTokenIfNeeded(supabaseAdmin, integration);

      // Récupération des détails de l'activité + streams GPS/Altitude/Cardio
      const [actRes, streamsRes] = await Promise.all([
        fetch(`https://www.strava.com/api/v3/activities/${event.external_activity_id}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(
          `https://www.strava.com/api/v3/activities/${event.external_activity_id}/streams?keys=latlng,altitude,time,heartrate,cadence,watts&key_by_type=true`,
          { headers: { Authorization: `Bearer ${token}` } }
        ),
      ]);

      const act = await actRes.json();
      const streams = streamsRes.ok ? await streamsRes.json() : {};

      const dedupHash = computeDedupHash(act.start_date, act.distance || 0);

      normalizedActivity = {
        user_id: integration.user_id,
        title: act.name,
        sport_type: act.type,
        start_time: act.start_date,
        duration_seconds: act.moving_time,
        distance_meters: act.distance,
        elevation_gain: act.total_elevation_gain,
        avg_heart_rate: act.average_heartrate ?? null,
        max_heart_rate: act.max_heartrate ?? null,
        external_source: "strava",
        external_id: String(act.id),
        dedup_hash: dedupHash,
        raw_streams: streams,
      };
    } else if (event.provider === "polar") {
      const exerciseUrl = event.raw_payload.url;
      const exRes = await fetch(exerciseUrl, {
        headers: {
          Authorization: `Bearer ${integration.access_token}`,
          Accept: "application/json",
        },
      });
      const ex = await exRes.json();

      // Téléchargement du GPX Polar associé
      const gpxRes = await fetch(`${exerciseUrl}/gpx`, {
        headers: { Authorization: `Bearer ${integration.access_token}` },
      });
      const gpxText = gpxRes.ok ? await gpxRes.text() : null;

      normalizedActivity = {
        user_id: integration.user_id,
        title: `Sortie Polar (${ex.sport || "Outdoor"})`,
        sport_type: ex.sport,
        start_time: ex.start_time,
        distance_meters: ex.distance || 0,
        avg_heart_rate: ex.heart_rate?.average ?? null,
        max_heart_rate: ex.heart_rate?.maximum ?? null,
        external_source: "polar",
        external_id: String(ex.id),
        dedup_hash: computeDedupHash(ex.start_time, ex.distance || 0),
        raw_gpx: gpxText,
      };
    }

    if (normalizedActivity) {
      // Vérification de doublon inter-plateformes (ex: Garmin + Strava)
      const { data: existing } = await supabaseAdmin
        .from("activities")
        .select("id")
        .eq("user_id", integration.user_id)
        .eq("dedup_hash", normalizedActivity.dedup_hash)
        .maybeSingle();

      if (existing) {
        await supabaseAdmin
          .from("webhook_events_queue")
          .update({ status: "duplicate", processed_at: new Date().toISOString() })
          .eq("id", event.id);
        return new Response("Duplicate skipped", { status: 200 });
      }

      // Insertion dans la table activities d'ALTYO
      const { error: insertErr } = await supabaseAdmin
        .from("activities")
        .upsert(normalizedActivity, { onConflict: "user_id,external_source,external_id" });

      if (insertErr) throw insertErr;

      await supabaseAdmin
        .from("user_integrations")
        .update({ last_synced_at: new Date().toISOString() })
        .eq("id", integration.id);
    }

    await supabaseAdmin
      .from("webhook_events_queue")
      .update({ status: "completed", processed_at: new Date().toISOString() })
      .eq("id", event.id);

    return new Response("Synced", { status: 200 });
  } catch (err) {
    await supabaseAdmin
      .from("webhook_events_queue")
      .update({ status: "failed", error_message: err.message })
      .eq("id", event.id);

    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
});
