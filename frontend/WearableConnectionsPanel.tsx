import React, { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

interface Integration {
  id: string;
  provider: "strava" | "polar" | "garmin" | "coros" | "suunto" | "health_connect";
  status: string;
  last_synced_at: string | null;
}

const PROVIDERS = [
  {
    id: "strava",
    name: "Strava (Hub Universel)",
    description: "Synchronise automatiquement Garmin, Coros, Suunto, Apple Watch et Wahoo.",
    authUrl: (clientId: string, redirectUri: string) =>
      `https://www.strava.com/oauth/authorize?client_id=${clientId}&response_type=code&redirect_uri=${encodeURIComponent(redirectUri)}&approval_prompt=auto&scope=activity:read_all`,
  },
  {
    id: "polar",
    name: "Polar Flow (AccessLink)",
    description: "Import direct des traces GPS, cardio continu et métriques de récupération.",
    authUrl: (clientId: string, redirectUri: string) =>
      `https://flow.polar.com/oauth2/authorization?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}`,
  },
  {
    id: "garmin",
    name: "Garmin Connect (Direct)",
    description: "Fichiers .FIT natifs, HRV, Body Battery et sommeil (nécessite clé partenaire).",
    authUrl: (_clientId: string, _redirectUri: string) => "#garmin-oauth1-init",
  },
] as const;

export const WearableConnectionsPanel: React.FC = () => {
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [loading, setLoading] = useState(true);

  const loadIntegrations = async () => {
    setLoading(true);
    const { data } = await supabase
      .from("user_integrations")
      .select("id, provider, status, last_synced_at");
    setIntegrations((data as Integration[]) || []);
    setLoading(false);
  };

  useEffect(() => {
    loadIntegrations();
  }, []);

  const handleConnect = (providerId: string) => {
    const redirectUri = `${window.location.origin}/settings/wearables/callback?provider=${providerId}`;
    if (providerId === "strava") {
      const clientId = import.meta.env.VITE_STRAVA_CLIENT_ID;
      window.location.href = PROVIDERS[0].authUrl(clientId, redirectUri);
    } else if (providerId === "polar") {
      const clientId = import.meta.env.VITE_POLAR_CLIENT_ID;
      window.location.href = PROVIDERS[1].authUrl(clientId, redirectUri);
    }
  };

  const handleDisconnect = async (id: string) => {
    await supabase.from("user_integrations").delete().eq("id", id);
    await loadIntegrations();
  };

  return (
    <div className="space-y-4 p-4 rounded-xl border border-slate-700/50 bg-slate-900/60">
      <div>
        <h3 className="text-lg font-semibold text-white">Synchronisation Montres Connectées</h3>
        <p className="text-sm text-slate-400">
          Vos sorties sont importées automatiquement dès la synchronisation de votre montre, avec dédoublonnage intelligent.
        </p>
      </div>

      {loading ? (
        <div className="text-sm text-slate-400">Chargement des connexions...</div>
      ) : (
        <div className="grid gap-3">
          {PROVIDERS.map((p) => {
            const active = integrations.find((i) => i.provider === p.id);
            return (
              <div
                key={p.id}
                className="flex items-center justify-between p-3 rounded-lg bg-slate-800/80 border border-slate-700"
              >
                <div>
                  <div className="font-medium text-white flex items-center gap-2">
                    {p.name}
                    {active && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">
                        Connecté
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">{p.description}</p>
                  {active?.last_synced_at && (
                    <p className="text-xs text-slate-500 mt-1">
                      Dernière synchro : {new Date(active.last_synced_at).toLocaleString("fr-FR")}
                    </p>
                  )}
                </div>

                {active ? (
                  <button
                    onClick={() => handleDisconnect(active.id)}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-rose-500/20 text-rose-300 hover:bg-rose-500/30"
                  >
                    Déconnecter
                  </button>
                ) : (
                  <button
                    onClick={() => handleConnect(p.id)}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-sky-500 text-white hover:bg-sky-400"
                  >
                    Connecter
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
