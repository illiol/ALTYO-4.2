import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

    // Authentification de l'utilisateur ALTYO appelant
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing Authorization header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(
      authHeader.replace("Bearer ", "")
    );
    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Invalid user token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { provider, code, redirect_uri } = await req.json();

    if (provider === "strava") {
      const tokenRes = await fetch("https://www.strava.com/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: Deno.env.get("STRAVA_CLIENT_ID"),
          client_secret: Deno.env.get("STRAVA_CLIENT_SECRET"),
          code,
          grant_type: "authorization_code",
        }),
      });

      const tokenData = await tokenRes.json();
      if (!tokenRes.ok) throw new Error(`Strava OAuth error: ${JSON.stringify(tokenData)}`);

      await supabaseAdmin.from("user_integrations").upsert({
        user_id: user.id,
        provider: "strava",
        provider_athlete_id: String(tokenData.athlete.id),
        access_token: tokenData.access_token,
        refresh_token: tokenData.refresh_token,
        expires_at: new Date(tokenData.expires_at * 1000).toISOString(),
        status: "active",
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id,provider" });

      return new Response(JSON.stringify({ success: true, provider: "strava" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (provider === "polar") {
      const basicAuth = btoa(`${Deno.env.get("POLAR_CLIENT_ID")}:${Deno.env.get("POLAR_CLIENT_SECRET")}`);
      const params = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri,
      });

      const tokenRes = await fetch("https://polarremote.com/v2/oauth2/token", {
        method: "POST",
        headers: {
          "Authorization": `Basic ${basicAuth}`,
          "Content-Type": "application/x-www-form-urlencoded",
          "Accept": "application/json",
        },
        body: params.toString(),
      });

      const tokenData = await tokenRes.json();
      if (!tokenRes.ok) throw new Error(`Polar OAuth error: ${JSON.stringify(tokenData)}`);

      // Enregistrement obligatoire de l'utilisateur auprès de Polar AccessLink
      await fetch("https://www.polaraccesslink.com/v3/users", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${tokenData.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ "member-id": user.id }),
      });

      await supabaseAdmin.from("user_integrations").upsert({
        user_id: user.id,
        provider: "polar",
        provider_athlete_id: String(tokenData.x_user_id),
        access_token: tokenData.access_token,
        expires_at: new Date(Date.now() + tokenData.expires_in * 1000).toISOString(),
        status: "active",
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id,provider" });

      return new Response(JSON.stringify({ success: true, provider: "polar" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: `Unsupported provider: ${provider}` }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
