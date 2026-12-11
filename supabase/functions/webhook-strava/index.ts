import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

serve(async (req) => {
  const url = new URL(req.url);

  // 1. Validation du Webhook Strava (GET hub.challenge)
  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");

    if (mode === "subscribe" && token === Deno.env.get("STRAVA_VERIFY_TOKEN")) {
      return new Response(JSON.stringify({ "hub.challenge": challenge }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Forbidden", { status: 403 });
  }

  // 2. Réception événement Push Strava (POST) -> Réponse < 200ms
  if (req.method === "POST") {
    try {
      const payload = await req.json();

      // On ne traite que la création ou mise à jour d'activité
      if (payload.object_type === "activity" && ["create", "update"].includes(payload.aspect_type)) {
        const supabaseAdmin = createClient(
          Deno.env.get("SUPABASE_URL")!,
          Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
        );

        await supabaseAdmin.from("webhook_events_queue").insert({
          provider: "strava",
          provider_athlete_id: String(payload.owner_id),
          event_type: payload.aspect_type,
          external_activity_id: String(payload.object_id),
          raw_payload: payload,
          status: "pending",
        });
      }

      return new Response("EVENT_RECEIVED", { status: 200 });
    } catch (_err) {
      // Toujours retourner 200 à Strava pour éviter la désactivation du webhook
      return new Response("EVENT_RECEIVED", { status: 200 });
    }
  }

  return new Response("Method Not Allowed", { status: 405 });
});
