"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { parseApiDate, timeAgo } from "@/lib/time";
import {
  getVicEvent,
  listVicDevices,
  listVicEvents,
  VicAuthError,
  VIC_API_BASE,
  type VicDevice,
  type VicEvent,
  type VicEventDetail,
  type VicPhoto,
} from "@/lib/vic";

const POLL_MS = 10_000;
const KEY_STORAGE = "vic-demo-key";

/* ----------------------------------------------------------------------- */
/* Small helpers                                                            */
/* ----------------------------------------------------------------------- */

// Li-ion: ~3.30 V empty → ~4.20 V full. Clamp to a friendly percentage.
function batteryPct(mv: number | null): number | null {
  if (mv == null) return null;
  return Math.max(0, Math.min(100, Math.round(((mv - 3300) / (4200 - 3300)) * 100)));
}

// RSSI −110 (bad) → −50 (great) mapped to 0–4 bars.
function signalBars(dbm: number | null): number {
  if (dbm == null) return 0;
  if (dbm >= -65) return 4;
  if (dbm >= -75) return 3;
  if (dbm >= -90) return 2;
  if (dbm >= -105) return 1;
  return 0;
}

function fmtTime(iso: string | null): string {
  if (!iso) return "—";
  const d = parseApiDate(iso);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

type Severity = { ring: string; text: string; dot: string; label: string };

function severity(outcome: string, trigger: string): Severity {
  if (outcome === "cancelled_owner") {
    return {
      ring: "border-amber-500/40 bg-amber-500/10",
      text: "text-amber-700 dark:text-amber-300",
      dot: "bg-amber-500",
      label: "Owner cancelled",
    };
  }
  if (trigger === "test") {
    return {
      ring: "border-slate-400/30 bg-slate-400/10",
      text: "text-slate-600 dark:text-slate-300",
      dot: "bg-slate-400",
      label: "Test event",
    };
  }
  return {
    ring: "border-rose-500/40 bg-rose-500/10",
    text: "text-rose-700 dark:text-rose-300",
    dot: "bg-rose-500",
    label: "Alarm",
  };
}

function rawNum(raw: Record<string, unknown>, group: string, key: string): unknown {
  const g = raw?.[group];
  if (g && typeof g === "object") return (g as Record<string, unknown>)[key];
  return undefined;
}

/* ----------------------------------------------------------------------- */
/* Chips                                                                    */
/* ----------------------------------------------------------------------- */

function Chip({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-xs text-muted"
    >
      {children}
    </span>
  );
}

function BatteryChip({ mv, charging }: { mv: number | null; charging: boolean | null }) {
  const pct = batteryPct(mv);
  const low = pct != null && pct <= 20;
  const color = low ? "bg-rose-500" : pct != null && pct <= 50 ? "bg-amber-500" : "bg-emerald-500";
  return (
    <Chip title={mv != null ? `${mv} mV` : "unknown"}>
      <span className="relative inline-flex h-3 w-6 items-center rounded-[3px] border border-current/60 p-[1px] text-muted">
        <span className="absolute -right-[3px] top-1/2 h-1.5 w-[2px] -translate-y-1/2 rounded-sm bg-current/60" />
        <span className={`block h-full rounded-[1px] ${color}`} style={{ width: `${pct ?? 0}%` }} />
      </span>
      <span className="tabular-nums">{pct != null ? `${pct}%` : "—"}</span>
      {charging ? <span className="text-emerald-500" aria-label="charging">⚡</span> : null}
    </Chip>
  );
}

function SignalChip({ dbm, rat }: { dbm: number | null; rat: string }) {
  const bars = signalBars(dbm);
  return (
    <Chip title={dbm != null ? `${dbm} dBm` : "no signal"}>
      <span className="inline-flex items-end gap-[2px]" aria-hidden="true">
        {[1, 2, 3, 4].map((b) => (
          <span
            key={b}
            className={`w-[3px] rounded-sm ${b <= bars ? "bg-accent" : "bg-border"}`}
            style={{ height: `${4 + b * 2}px` }}
          />
        ))}
      </span>
      <span className="font-medium text-foreground/80">{rat}</span>
    </Chip>
  );
}

/* ----------------------------------------------------------------------- */
/* Photo thumbnail + lightbox                                               */
/* ----------------------------------------------------------------------- */

function Thumb({
  photos,
  onOpen,
}: {
  photos: VicPhoto[];
  onOpen: (i: number) => void;
}) {
  if (photos.length === 0) {
    return (
      <div className="flex h-24 w-32 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border bg-surface text-center text-[11px] text-muted">
        <span className="h-4 w-4 animate-pulse rounded-full bg-border" />
        awaiting photo
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onOpen(0)}
      className="group relative h-24 w-32 shrink-0 overflow-hidden rounded-lg border border-border bg-black/40 focus:outline-none focus:ring-2 focus:ring-accent"
      aria-label="Open photo"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={photos[0].url}
        alt="Intrusion capture"
        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
        loading="lazy"
      />
      {photos.length > 1 ? (
        <span className="absolute bottom-1 right-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white">
          +{photos.length - 1}
        </span>
      ) : null}
    </button>
  );
}

function Lightbox({
  photos,
  start,
  eventId,
  onClose,
}: {
  photos: VicPhoto[];
  start: number;
  eventId: string;
  onClose: () => void;
}) {
  const [i, setI] = useState(start);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setI((p) => (p + 1) % photos.length);
      if (e.key === "ArrowLeft") setI((p) => (p - 1 + photos.length) % photos.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [photos.length, onClose]);

  const p = photos[i];
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div className="relative max-h-full max-w-3xl" onClick={(e) => e.stopPropagation()}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={p.url}
          alt={`Capture ${p.index}`}
          className="max-h-[80vh] w-auto rounded-lg border border-white/10"
        />
        <div className="mt-3 flex items-center justify-between gap-4 font-mono text-[11px] text-white/70">
          <span>
            photo {p.index} · {(p.bytes / 1024).toFixed(0)} kB
          </span>
          <span className="truncate" title={p.sha256}>
            sha256 {p.sha256.slice(0, 12)}…
          </span>
        </div>
        <div className="truncate text-center font-mono text-[11px] text-white/40">{eventId}</div>

        {photos.length > 1 ? (
          <>
            <button
              type="button"
              onClick={() => setI((prev) => (prev - 1 + photos.length) % photos.length)}
              className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/60 px-3 py-2 text-white hover:bg-black/80"
              aria-label="Previous"
            >
              ‹
            </button>
            <button
              type="button"
              onClick={() => setI((prev) => (prev + 1) % photos.length)}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/60 px-3 py-2 text-white hover:bg-black/80"
              aria-label="Next"
            >
              ›
            </button>
          </>
        ) : null}
      </div>
      <button
        type="button"
        onClick={onClose}
        className="absolute right-4 top-4 rounded-full bg-white/10 px-3 py-1.5 text-sm text-white hover:bg-white/20"
      >
        Close ✕
      </button>
    </div>
  );
}

/* ----------------------------------------------------------------------- */
/* Event card                                                               */
/* ----------------------------------------------------------------------- */

function DetailGrid({ raw }: { raw: Record<string, unknown> }) {
  const rows: [string, string][] = [];
  const push = (label: string, v: unknown, suffix = "") => {
    if (v === undefined || v === null) return;
    rows.push([label, `${v}${suffix}`]);
  };
  push("Accel peak", rawNum(raw, "detection", "accel_peak_mg"), " mg");
  push("Pressure pulse", rawNum(raw, "detection", "pressure_pulse_pa"), " Pa");
  push("Siren", rawNum(raw, "siren", "sounded") ? "sounded" : "silent");
  push("Siren duration", rawNum(raw, "siren", "duration_ms"), " ms");
  push("Cabin pressure", rawNum(raw, "cabin", "pressure_pa"), " Pa");
  push("Vehicle supply", rawNum(raw, "vehicle", "vin_mv"), " mV");
  push("Ignition", rawNum(raw, "vehicle", "ignition") ? "on" : "off");
  push("Operator", rawNum(raw, "network", "operator"));
  push("Satellites", rawNum(raw, "location", "satellites"));
  push("HDOP", rawNum(raw, "location", "hdop"));
  push("Altitude", rawNum(raw, "location", "alt_m"), " m");

  return (
    <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 border-t border-border pt-3 text-xs sm:grid-cols-3">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-2">
          <dt className="text-muted">{k}</dt>
          <dd className="font-mono tabular-nums text-foreground/90">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function EventCard({
  ev,
  accessKey,
  onOpenPhotos,
}: {
  ev: VicEvent;
  accessKey: string;
  onOpenPhotos: (photos: VicPhoto[], start: number, eventId: string) => void;
}) {
  const sev = severity(ev.outcome, ev.trigger);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<VicEventDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && !detail) {
      setLoadingDetail(true);
      try {
        setDetail(await getVicEvent(accessKey, ev.device_id, ev.event_id));
      } catch {
        /* non-fatal: keep the summary */
      } finally {
        setLoadingDetail(false);
      }
    }
  };

  const mapUrl =
    ev.lat != null && ev.lon != null
      ? `https://www.openstreetmap.org/?mlat=${ev.lat}&mlon=${ev.lon}#map=17/${ev.lat}/${ev.lon}`
      : null;

  return (
    <li className={`rounded-xl border bg-surface p-4 transition-colors ${sev.ring}`}>
      <div className="flex gap-4">
        <Thumb photos={ev.photos} onOpen={(i) => onOpenPhotos(ev.photos, i, ev.event_id)} />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${sev.ring} ${sev.text}`}
            >
              <span className={`h-2 w-2 rounded-full ${sev.dot}`} />
              {sev.label}
            </span>
            <span className="text-xs text-muted">
              trigger <span className="font-mono text-foreground/80">{ev.trigger}</span>
            </span>
            <span className="ml-auto text-xs text-muted" title={fmtTime(ev.occurred_at ?? ev.received_at)}>
              {timeAgo(ev.occurred_at ?? ev.received_at)}
            </span>
          </div>

          <div className="mt-1 text-sm text-foreground/90">
            {fmtTime(ev.occurred_at ?? ev.received_at)}
            {ev.occurred_at == null ? (
              <span className="ml-1 text-[11px] text-muted">(server time — no device clock)</span>
            ) : null}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <BatteryChip mv={ev.vbat_mv} charging={ev.charging} />
            <SignalChip dbm={ev.rssi_dbm} rat={ev.rat} />
            <Chip title="cabin temperature">{ev.temp_c.toFixed(1)}°C</Chip>
            <Chip title="firmware">fw {ev.firmware}</Chip>
            <Chip
              title="photos received / expected"
            >
              <span className={ev.complete ? "text-emerald-500" : "text-amber-500"}>
                {ev.complete ? "✓" : "…"}
              </span>
              {ev.photos_received}/{ev.photo_count} photos
            </Chip>
            {mapUrl ? (
              <a
                href={mapUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent/20"
              >
                📍 Map {ev.fix ? `(${ev.fix})` : ""}
              </a>
            ) : (
              <Chip title="no GNSS fix at upload">no GPS fix</Chip>
            )}
          </div>

          <button
            type="button"
            onClick={toggle}
            className="mt-3 text-xs font-medium text-accent hover:underline"
          >
            {open ? "Hide telemetry" : "Telemetry details"}
          </button>
          {open ? (
            loadingDetail && !detail ? (
              <p className="mt-2 text-xs text-muted">Loading…</p>
            ) : detail ? (
              <DetailGrid raw={detail.raw} />
            ) : (
              <p className="mt-2 text-xs text-muted">Details unavailable.</p>
            )
          ) : null}
        </div>
      </div>
    </li>
  );
}

/* ----------------------------------------------------------------------- */
/* Key gate                                                                 */
/* ----------------------------------------------------------------------- */

function KeyGate({
  onSubmit,
  error,
}: {
  onSubmit: (key: string) => void;
  error: string | null;
}) {
  const [value, setValue] = useState("");
  return (
    <div className="mx-auto max-w-md py-20">
      <div className="rounded-2xl border border-border bg-surface p-8">
        <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-accent">
          Private demo
        </div>
        <h1 className="text-2xl font-bold">Vehicle Intrusion Camera</h1>
        <p className="mt-2 text-sm text-muted">
          This live demo is access-controlled. Enter the demo key to view the
          device&apos;s events and captures.
        </p>
        <form
          className="mt-6 flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim()) onSubmit(value.trim());
          }}
        >
          <input
            type="password"
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Demo access key"
            className="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
          />
          {error ? <p className="text-sm text-rose-500">{error}</p> : null}
          <button
            type="submit"
            className="rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
          >
            View demo
          </button>
        </form>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------------- */
/* Empty state with the device test snippet                                 */
/* ----------------------------------------------------------------------- */

function EmptyState() {
  const [copied, setCopied] = useState(false);
  const copy = (text: string) => {
    navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => {},
    );
  };
  return (
    <div className="rounded-2xl border border-dashed border-border bg-surface p-8 text-center">
      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-border">
        <span className="h-3 w-3 animate-ping rounded-full bg-accent" />
      </div>
      <h3 className="text-lg font-semibold">Waiting for the first event</h3>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted">
        Trigger the device, or send a test event to the backend below. New events
        appear here automatically.
      </p>
      <div className="mx-auto mt-5 max-w-lg text-left">
        <div className="mb-1 flex items-center justify-between text-xs text-muted">
          <span>Device endpoint</span>
          <button type="button" onClick={() => copy(`${VIC_API_BASE}/v1`)} className="text-accent hover:underline">
            {copied ? "copied" : "copy"}
          </button>
        </div>
        <code className="block overflow-x-auto rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs">
          {VIC_API_BASE}/v1/devices/&#123;device_id&#125;/events
        </code>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------------- */
/* Main                                                                     */
/* ----------------------------------------------------------------------- */

export default function VicDemo() {
  const [accessKey, setAccessKey] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [devices, setDevices] = useState<VicDevice[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [events, setEvents] = useState<VicEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [, forceTick] = useState(0);
  const [lightbox, setLightbox] = useState<{ photos: VicPhoto[]; start: number; eventId: string } | null>(
    null,
  );
  const reqId = useRef(0);

  // Load the saved key once on mount. Reading localStorage can't run during
  // SSR, so it's deferred to a microtask on the client (also keeps the state
  // update out of the synchronous effect body).
  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      let saved: string | null = null;
      try {
        saved = localStorage.getItem(KEY_STORAGE);
      } catch {
        /* private mode — no persisted key */
      }
      if (saved) setAccessKey(saved);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const saveKey = (key: string) => {
    try {
      localStorage.setItem(KEY_STORAGE, key);
    } catch {
      /* ignore */
    }
    setAuthError(null);
    setAccessKey(key);
  };

  const clearKey = () => {
    try {
      localStorage.removeItem(KEY_STORAGE);
    } catch {
      /* ignore */
    }
    setAccessKey(null);
    setDevices([]);
    setEvents([]);
    setSelected(null);
  };

  const refresh = useCallback(
    async (key: string, device: string | null) => {
      const id = ++reqId.current;
      try {
        const devs = await listVicDevices(key);
        const active = device ?? devs[0]?.device_id ?? null;
        let evs: VicEvent[] = [];
        if (active) evs = await listVicEvents(key, active);
        if (id !== reqId.current) return; // a newer request superseded this one
        setDevices(devs);
        setSelected((prev) => prev ?? active);
        setEvents(evs);
        setError(null);
        setUpdatedAt(Date.now());
      } catch (e) {
        if (id !== reqId.current) return;
        if (e instanceof VicAuthError) {
          setAuthError("That key was rejected. Try again.");
          clearKey();
        } else {
          setError(e instanceof Error ? e.message : "Something went wrong.");
        }
      }
    },
    [],
  );

  // Fetch + poll whenever we have a key (and when the selected device changes).
  useEffect(() => {
    if (!accessKey) return;
    const key = accessKey;
    const tick = () => void refresh(key, selected);
    void Promise.resolve().then(tick);
    const poll = setInterval(tick, POLL_MS);
    return () => clearInterval(poll);
  }, [accessKey, selected, refresh]);

  // Tick every second so relative times stay fresh.
  useEffect(() => {
    const t = setInterval(() => forceTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  if (loading) {
    return <div className="mx-auto max-w-6xl px-4 py-20 text-center text-muted">Loading…</div>;
  }

  if (!accessKey) {
    return <KeyGate onSubmit={saveKey} error={authError} />;
  }

  const activeDevice = devices.find((d) => d.device_id === selected) ?? devices[0] ?? null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-accent">
            Live demo
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Vehicle Intrusion Camera</h1>
          <p className="mt-1 text-sm text-muted">
            Events, captures and telemetry as the device reports them.
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
            </span>
            Live
          </span>
          {updatedAt ? <span>updated {timeAgo(new Date(updatedAt).toISOString())}</span> : null}
          <button type="button" onClick={() => refresh(accessKey, selected)} className="text-accent hover:underline">
            Refresh
          </button>
          <button type="button" onClick={clearKey} className="hover:underline">
            Change key
          </button>
        </div>
      </div>

      {error ? (
        <div className="mt-6 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-600 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {/* Device summary */}
      {devices.length > 0 ? (
        <div className="mt-6 flex flex-wrap gap-3">
          {devices.map((d) => {
            const isActive = d.device_id === activeDevice?.device_id;
            return (
              <button
                key={d.device_id}
                type="button"
                onClick={() => setSelected(d.device_id)}
                className={`flex min-w-[220px] flex-col gap-2 rounded-xl border px-4 py-3 text-left transition-colors ${
                  isActive ? "border-accent bg-accent/5" : "border-border bg-surface hover:border-accent/50"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-medium">{d.device_id}</span>
                  <span className="text-[11px] text-muted">{d.event_count} events</span>
                </div>
                <div className="flex items-center gap-2">
                  <BatteryChip mv={d.vbat_mv} charging={d.charging} />
                  <Chip title="firmware">fw {d.firmware ?? "—"}</Chip>
                </div>
                <div className="text-[11px] text-muted">last seen {timeAgo(d.last_seen_at)}</div>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Events */}
      <div className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <h2 className="text-lg font-semibold">Events</h2>
          {events.length > 0 ? (
            <span className="rounded-full bg-surface px-2 py-0.5 text-xs text-muted">{events.length}</span>
          ) : null}
        </div>

        {events.length === 0 ? (
          <EmptyState />
        ) : (
          <ul className="flex flex-col gap-3">
            {events.map((ev) => (
              <EventCard
                key={ev.event_id}
                ev={ev}
                accessKey={accessKey}
                onOpenPhotos={(photos, start, eventId) => setLightbox({ photos, start, eventId })}
              />
            ))}
          </ul>
        )}
      </div>

      {lightbox ? (
        <Lightbox
          photos={lightbox.photos}
          start={lightbox.start}
          eventId={lightbox.eventId}
          onClose={() => setLightbox(null)}
        />
      ) : null}
    </div>
  );
}
