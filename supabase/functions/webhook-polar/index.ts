import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { crypto } from "https://deno.land/std@0.208.0/crypto/mod.ts";

async function verifyPolarSignature(secret: string, body: string, signatureHeader: string | null): Promise<boolean> {
  if (!signatureHeader || !secret) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  const computedHex = Array.from(new Uint8Array(sigBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return computedHex === signatureHeader.toLowerCase();
}

serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const rawBody = await req.text();
  const signature = req.headers.get("Polar-Webhook-Signature");
  const webhookSecret = Deno.env.get("POLAR_WEBHOOK_SECRET") ?? "";

  if (webhookSecret) {
    const valid = await verifyPolarSignature(webhookSecret, rawBody, signature);
    if (!valid) return new Response("Invalid Signature", { status: 401 });
  }

  const payload = JSON.parse(rawBody);

  if (payload.event === "EXERCISE") {
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    await supabaseAdmin.from("webhook_events_queue").insert({
      provider: "polar",
      provider_athlete_id: String(payload.user_id),
      event_type: "EXERCISE",
      external_activity_id: String(payload.entity_id),
      raw_payload: payload,
      status: "pending",
    });
  }

  return new Response("OK", { status: 200 });
});
