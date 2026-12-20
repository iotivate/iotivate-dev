"""Vehicle Intrusion Camera (VIC) demo storage.

Backs the device-facing API and the demo dashboard page. The device (an
ESP32-S3 + camera + LTE board we're building for a client) reports each
intrusion as one JSON event (`VicEvent`) and uploads its photos one at a time
(`VicPhoto`). The contract these mirror lives in the firmware repo's
BACKEND_API.md (schema `vic.event.v1`). Scope is the demo subset: events,
photos and a late location update — no heartbeats or OTA yet.

Photo bytes are stored in the row (demo volume is tiny: 0-20 events/day, each
photo 60-150 kB) and served only through short-lived HMAC-signed URLs, so the
dashboard needs no R2 round-trip and the demo can't break on a storage outage
mid-presentation.
"""

from datetime import datetime, timezone

from sqlalchemy import Column, LargeBinary, Text
from sqlmodel import Field, SQLModel, UniqueConstraint


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class VicEvent(SQLModel, table=True):
    """One intrusion event. `event_id` is the device-minted UUIDv4 and is the
    idempotency key: a repeated POST with the same id and body is a no-op, a
    different body for the same id is a conflict (`body_hash` detects that).
    The flat columns drive the dashboard list; `raw_json` keeps the full
    validated payload for the detail view and future fields."""

    __tablename__ = "vic_event"
    __table_args__ = (UniqueConstraint("event_id", name="uq_vic_event_event_id"),)

    id: int | None = Field(default=None, primary_key=True)
    event_id: str = Field(index=True, max_length=36)
    device_id: str = Field(index=True, max_length=15)
    # sha256 of the canonicalised request body, for idempotent de-duplication.
    body_hash: str = Field(max_length=64)
    # Server-stamped arrival time. The device clock can be missing/wrong, so the
    # dashboard orders by this, never by occurred_at.
    received_at: datetime = Field(default_factory=_utcnow, index=True)

    firmware: str = Field(max_length=32)
    occurred_at: datetime | None = Field(default=None)
    uptime_ms: int
    trigger: str = Field(max_length=20)
    outcome: str = Field(max_length=20)
    photo_count: int

    # Battery + signal + cabin snapshot (for the dashboard chips).
    vbat_mv: int
    charging: bool
    rssi_dbm: int | None = Field(default=None)
    rat: str = Field(max_length=8)
    temp_c: float

    # Location — null until a GNSS fix arrives (may be patched later via PUT).
    lat: float | None = Field(default=None)
    lon: float | None = Field(default=None)
    fix: str | None = Field(default=None, max_length=4)
    satellites: int | None = Field(default=None)

    raw_json: str = Field(sa_column=Column(Text))


class VicPhoto(SQLModel, table=True):
    """One photo of an event. `(event_id, index)` is unique; a repeat upload of
    the same bytes (same sha256) is idempotent, different bytes for a stored
    index is a conflict. `sha256` is always the server's own hash of the stored
    body, which the device checks before deleting the photo from flash."""

    __tablename__ = "vic_photo"
    __table_args__ = (UniqueConstraint("event_id", "index", name="uq_vic_photo_event_index"),)

    id: int | None = Field(default=None, primary_key=True)
    event_id: str = Field(index=True, max_length=36)
    index: int
    sha256: str = Field(max_length=64)
    bytes: int
    content_type: str = Field(default="image/jpeg", max_length=40)
    data: bytes = Field(sa_column=Column(LargeBinary))
    received_at: datetime = Field(default_factory=_utcnow)
