import { supabase } from "../lib/supabaseClient";

/**
 * Pont Android Health Connect pour ALTYO (APK Android).
 * Récupère automatiquement les séances GPS (ExerciseRoute) et données cardio
 * synchronisées par Samsung Health, Google Fit, Xiaomi/Amazfit, Pixel Watch, etc.
 *
 * Prérequis Capacitor : npm install capacitor-health-connect
 * AndroidManifest.xml : ajouter les permissions android.permission.health.READ_EXERCISE
 * et android.permission.health.READ_HEART_RATE.
 */

export interface HealthConnectSession {
  id: string;
  title?: string;
  exerciseType: string;
  startTime: string;
  endTime: string;
  distanceMeters?: number;
  elevationGainMeters?: number;
  avgHeartRate?: number;
  routePoints?: Array<{
    latitude: number;
    longitude: number;
    altitude?: number;
    time: string;
  }>;
}

export class HealthConnectSyncManager {
  private static STORAGE_KEY = "altyo_hc_last_sync_timestamp";

  /**
   * Demande les permissions Health Connect à l'utilisateur sur Android
   */
  static async requestPermissions(healthConnectPlugin: any): Promise<boolean> {
    const availability = await healthConnectPlugin.checkAvailability();
    if (availability.status !== "Available") {
      throw new Error("Health Connect n'est pas installé ou disponible sur cet appareil Android.");
    }

    const granted = await healthConnectPlugin.requestHealthPermissions({
      read: ["ExerciseSession", "ExerciseRoute", "HeartRate", "Distance", "TotalCaloriesBurned"],
      write: [],
    });

    return Boolean(granted?.hasAllPermissions);
  }

  /**
   * Synchronise toutes les nouvelles séances depuis la dernière synchro (ou les 14 derniers jours)
   */
  static async syncRecentWorkouts(healthConnectPlugin: any, userId: string): Promise<number> {
    const lastSync = localStorage.getItem(this.STORAGE_KEY);
    const startTime = lastSync
      ? new Date(lastSync).toISOString()
      : new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    const endTime = new Date().toISOString();

    const response = await healthConnectPlugin.readRecords({
      type: "ExerciseSession",
      timeRangeFilter: {
        operator: "between",
        startTime,
        endTime,
      },
    });

    const sessions: HealthConnectSession[] = response?.records ?? [];
    let importedCount = 0;

    for (const session of sessions) {
      const timestampBucket = Math.floor(new Date(session.startTime).getTime() / (120 * 1000));
      const distanceBucket = Math.round((session.distanceMeters ?? 0) / 100);
      const dedupHash = `${timestampBucket}_${distanceBucket}`;

      const { data: existing } = await supabase
        .from("activities")
        .select("id")
        .eq("user_id", userId)
        .eq("dedup_hash", dedupHash)
        .maybeSingle();

      if (existing) continue;

      const durationSeconds = Math.round(
        (new Date(session.endTime).getTime() - new Date(session.startTime).getTime()) / 1000
      );

      const { error } = await supabase.from("activities").upsert(
        {
          user_id: userId,
          title: session.title || `Sortie Montre (${session.exerciseType})`,
          sport_type: session.exerciseType,
          start_time: session.startTime,
          duration_seconds: durationSeconds,
          distance_meters: session.distanceMeters ?? 0,
          elevation_gain: session.elevationGainMeters ?? 0,
          avg_heart_rate: session.avgHeartRate ?? null,
          external_source: "health_connect",
          external_id: session.id,
          dedup_hash: dedupHash,
          raw_streams: session.routePoints ? { route: session.routePoints } : null,
        },
        { onConflict: "user_id,external_source,external_id" }
      );

      if (!error) importedCount++;
    }

    localStorage.setItem(this.STORAGE_KEY, endTime);
    return importedCount;
  }
}
