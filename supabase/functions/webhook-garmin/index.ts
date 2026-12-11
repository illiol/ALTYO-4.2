import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

// Réception Push Garmin Health API (Activity Details & FIT Files)
serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  try {
    const payload = await req.json();
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const rowsToInsert: Record<string, unknown>[] = [];

    // Garmin envoie des tableaux : activityFiles (FIT) ou activities (JSON)
    if (Array.isArray(payload.activityFiles)) {
      for (const fileItem of payload.activityFiles) {
        rowsToInsert.push({
          provider: "garmin",
          provider_athlete_id: String(fileItem.userId),
          event_type: "FIT_FILE",
          external_activity_id: String(fileItem.summaryId),
          raw_payload: fileItem,
          status: "pending",
        });
      }
    }

    if (Array.isArray(payload.activities)) {
      for (const act of payload.activities) {
        rowsToInsert.push({
          provider: "garmin",
          provider_athlete_id: String(act.userId),
          event_type: "ACTIVITY_SUMMARY",
          external_activity_id: String(act.summaryId),
          raw_payload: act,
          status: "pending",
        });
      }
    }

    if (rowsToInsert.length > 0) {
      await supabaseAdmin.from("webhook_events_queue").insert(rowsToInsert);
    }

    return new Response("OK", { status: 200 });
  } catch (_err) {
    return new Response("Accepted", { status: 200 });
  }
});
