// Client for the Vehicle Intrusion Camera (VIC) demo read API. All calls carry
// the demo dashboard key as a Bearer token; photo URLs are pre-signed by the
// backend and load without a header.
const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export interface VicPhoto {
  index: number;
  bytes: number;
  sha256: string;
  url: string;
}

export interface VicEvent {
  event_id: string;
  device_id: string;
  received_at: string;
  occurred_at: string | null;
  trigger: string;
  outcome: string;
  firmware: string;
  uptime_ms: number;
  vbat_mv: number;
  charging: boolean;
  rssi_dbm: number | null;
  rat: string;
  temp_c: number;
  lat: number | null;
  lon: number | null;
  fix: string | null;
  satellites: number | null;
  photo_count: number;
  photos_received: number;
  complete: boolean;
  photos: VicPhoto[];
}

export interface VicEventDetail extends VicEvent {
  raw: Record<string, unknown>;
}

export interface VicDevice {
  device_id: string;
  last_seen_at: string;
  firmware: string | null;
  vbat_mv: number | null;
  charging: boolean | null;
  lat: number | null;
  lon: number | null;
  event_count: number;
}

export class VicAuthError extends Error {}

async function vicFetch<T>(path: string, key: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { Authorization: `Bearer ${key}` },
    cache: "no-store",
  });
  if (res.status === 401 || res.status === 403) {
    throw new VicAuthError("Access key rejected");
  }
  if (res.status === 503) {
    throw new Error("The VIC demo backend isn't configured yet.");
  }
  if (!res.ok) {
    throw new Error(`Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export function listVicDevices(key: string): Promise<VicDevice[]> {
  return vicFetch<VicDevice[]>("/v1/devices", key);
}

export function listVicEvents(
  key: string,
  deviceId: string,
  limit = 50,
): Promise<VicEvent[]> {
  return vicFetch<VicEvent[]>(
    `/v1/devices/${encodeURIComponent(deviceId)}/events?limit=${limit}`,
    key,
  );
}

export function getVicEvent(
  key: string,
  deviceId: string,
  eventId: string,
): Promise<VicEventDetail> {
  return vicFetch<VicEventDetail>(
    `/v1/devices/${encodeURIComponent(deviceId)}/events/${encodeURIComponent(eventId)}`,
    key,
  );
}

/** The device-facing base URL to show in the demo's "point the device here" hint. */
export const VIC_API_BASE = API_URL;
