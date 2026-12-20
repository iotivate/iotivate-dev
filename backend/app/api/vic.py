"""Vehicle Intrusion Camera (VIC) demo API.

Two audiences, one router, authenticated differently:

* **Device** (`vic_device_key`) writes under ``/v1/devices/...`` — posts events,
  uploads photos, patches a late GNSS fix. Every write is idempotent; the device
  decides what to do from the HTTP status alone, so the status codes and the
  error envelope follow the firmware contract (BACKEND_API.md) exactly.
* **Dashboard** (`vic_dashboard_key`) reads under ``/v1/devices`` /
  ``/v1/devices/{id}/events`` for the demo page. Photos are never public: they
  are served from ``/v1/photos/{id}`` only with a short-lived HMAC signature, so
  an ``<img>`` tag can load them but the bytes aren't guessable or permanent.

Scope is the demo subset from section 0 of the contract: events, photos, and a
late location update. Heartbeats and OTA are deliberately left for later.
"""

import hashlib
import hmac
import json
import logging
import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query, Request, status
from fastapi.responses import JSONResponse, Response
from pydantic import ValidationError
from sqlmodel import Session, select

from app.config import settings
from app.database import get_session
from app.models.vic import VicEvent, VicPhoto
from app.schemas.vic import (
    DeviceOut,
    EventDetailOut,
    EventOut,
    LocationIn,
    PhotoOut,
    VicEventIn,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/v1", tags=["vic"])

MAX_JSON_BYTES = 8 * 1024          # section 10: JSON body 8 kB max
MAX_PHOTO_BYTES = 1 * 1024 * 1024  # section 10: photo 1 MB max
PHOTO_URL_TTL_S = 600              # signed photo links live 10 minutes


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def _iso(dt: datetime | None) -> str | None:
    """RFC 3339 UTC with a trailing Z, or None."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_rfc3339(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def _bearer(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1].strip()


def _error(status_code: int, code: str, message: str, fields: list[dict] | None = None) -> JSONResponse:
    """The contract's error envelope (section 6)."""
    body: dict = {"error": {"code": code, "message": message}}
    if fields is not None:
        body["error"]["fields"] = fields
    return JSONResponse(status_code=status_code, content=body)


# Map pydantic v2 error types to the contract's short `problem` strings.
_PROBLEM = {
    "missing": "missing",
    "greater_than": "out_of_range",
    "greater_than_equal": "out_of_range",
    "less_than": "out_of_range",
    "less_than_equal": "out_of_range",
    "string_too_short": "out_of_range",
    "string_too_long": "out_of_range",
    "string_pattern_mismatch": "invalid_format",
    "literal_error": "not_allowed_value",
    "enum": "not_allowed_value",
}


def _problem_for(err_type: str) -> str:
    if err_type in _PROBLEM:
        return _PROBLEM[err_type]
    if err_type.endswith(("_type", "_parsing")):
        return "wrong_type"
    return err_type


def _validation_response(exc: ValidationError) -> JSONResponse:
    fields: list[dict] = []
    for e in exc.errors():
        # loc is a tuple like ("battery", "vbat_mv"); drop the private alias.
        loc = [str(p) for p in e["loc"] if p != "__root__"]
        loc = ["schema" if p == "schema_" else p for p in loc]
        fields.append({"path": ".".join(loc), "problem": _problem_for(e["type"])})
    n = len(fields)
    return _error(
        422,
        "validation_failed",
        f"{n} field{'s' if n != 1 else ''} failed validation",
        fields,
    )


def _canonical_hash(data: dict) -> str:
    return hashlib.sha256(
        json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    ).hexdigest()


def _sign_photo(photo_id: int, exp: int) -> str:
    msg = f"vicphoto:{photo_id}:{exp}".encode("utf-8")
    return hmac.new(settings.secret_key.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def _photo_url(request: Request, photo_id: int) -> str:
    exp = int(time.time()) + PHOTO_URL_TTL_S
    sig = _sign_photo(photo_id, exp)
    base = str(request.base_url).rstrip("/")
    if "localhost" not in base and "127.0.0.1" not in base:
        base = base.replace("http://", "https://", 1)
    return f"{base}/v1/photos/{photo_id}?exp={exp}&sig={sig}"


# --------------------------------------------------------------------------- #
# Auth dependencies
# --------------------------------------------------------------------------- #
def require_device_key(authorization: str | None = Header(default=None)) -> None:
    if not settings.vic_device_configured:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "VIC device key not configured")
    token = _bearer(authorization)
    if not token or not hmac.compare_digest(token, settings.vic_device_key):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid device key")


def require_dashboard_key(authorization: str | None = Header(default=None)) -> None:
    if not settings.vic_dashboard_configured:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "VIC dashboard key not configured")
    token = _bearer(authorization)
    if not token or not hmac.compare_digest(token, settings.vic_dashboard_key):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid dashboard key")


def _event_receipt(session: Session, ev: VicEvent) -> dict:
    received = sorted(
        p.index for p in session.exec(select(VicPhoto).where(VicPhoto.event_id == ev.event_id)).all()
    )
    return {
        "event_id": ev.event_id,
        "received_at": _iso(ev.received_at),
        "photos_expected": ev.photo_count,
        "photos_received": received,
    }


# --------------------------------------------------------------------------- #
# Device endpoints (write)
# --------------------------------------------------------------------------- #
@router.post("/devices/{device_id}/events")
async def post_event(
    device_id: str,
    request: Request,
    session: Session = Depends(get_session),
    _: None = Depends(require_device_key),
):
    raw = await request.body()
    if len(raw) > MAX_JSON_BYTES:
        return _error(413, "payload_too_large", "event JSON exceeds 8 kB")
    try:
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError
    except (json.JSONDecodeError, ValueError):
        return _error(400, "malformed_body", "request body is not valid JSON")

    try:
        event = VicEventIn.model_validate(data)
    except ValidationError as exc:
        return _validation_response(exc)

    if event.device_id != device_id:
        return _error(
            422,
            "validation_failed",
            "1 field failed validation",
            [{"path": "device_id", "problem": "path_mismatch"}],
        )

    body_hash = _canonical_hash(data)
    existing = session.exec(select(VicEvent).where(VicEvent.event_id == event.event_id)).first()
    if existing is not None:
        if existing.body_hash == body_hash:
            # Idempotent repeat — return the original receipt.
            return JSONResponse(status_code=200, content=_event_receipt(session, existing))
        return _error(409, "conflict", "event_id already stored with a different body")

    loc = event.location
    ev = VicEvent(
        event_id=event.event_id,
        device_id=event.device_id,
        body_hash=body_hash,
        firmware=event.firmware,
        occurred_at=_parse_rfc3339(event.occurred_at),
        uptime_ms=event.uptime_ms,
        trigger=event.trigger,
        outcome=event.outcome,
        photo_count=event.photo_count,
        vbat_mv=event.battery.vbat_mv,
        charging=event.battery.charging,
        rssi_dbm=event.network.rssi_dbm,
        rat=event.network.rat,
        temp_c=event.cabin.temp_c,
        lat=loc.lat if loc else None,
        lon=loc.lon if loc else None,
        fix=loc.fix if loc else None,
        satellites=loc.satellites if loc else None,
        raw_json=json.dumps(data, ensure_ascii=False),
    )
    session.add(ev)
    session.commit()
    session.refresh(ev)
    logger.info("VIC event stored: device=%s event=%s trigger=%s", device_id, ev.event_id, ev.trigger)
    return JSONResponse(status_code=201, content=_event_receipt(session, ev))


@router.put("/devices/{device_id}/events/{event_id}/photos/{index}")
async def put_photo(
    device_id: str,
    event_id: str,
    request: Request,
    index: int = Path(ge=1, le=10),
    x_content_sha256: str | None = Header(default=None),
    session: Session = Depends(get_session),
    _: None = Depends(require_device_key),
):
    ev = session.exec(
        select(VicEvent).where(VicEvent.event_id == event_id, VicEvent.device_id == device_id)
    ).first()
    if ev is None:
        # Device will re-send the event, then the photo.
        raise HTTPException(status.HTTP_404_NOT_FOUND, "event unknown")

    raw = await request.body()
    if len(raw) > MAX_PHOTO_BYTES:
        return _error(413, "payload_too_large", "photo exceeds 1 MB")
    if not raw:
        return _error(400, "malformed_body", "empty photo body")

    computed = hashlib.sha256(raw).hexdigest()
    if x_content_sha256 and x_content_sha256.strip().lower() != computed:
        # Hash mismatch — store nothing, device retries.
        return _error(400, "hash_mismatch", "X-Content-SHA256 does not match the received body")

    existing = session.exec(
        select(VicPhoto).where(VicPhoto.event_id == event_id, VicPhoto.index == index)
    ).first()
    if existing is not None:
        if existing.sha256 == computed:
            return JSONResponse(
                status_code=200,
                content={"event_id": event_id, "index": index, "bytes": existing.bytes, "sha256": existing.sha256},
            )
        return _error(409, "conflict", "photo index already stored with different bytes")

    photo = VicPhoto(
        event_id=event_id,
        index=index,
        sha256=computed,
        bytes=len(raw),
        content_type=request.headers.get("content-type", "image/jpeg")[:40],
        data=raw,
    )
    session.add(photo)
    session.commit()
    logger.info("VIC photo stored: event=%s index=%d bytes=%d", event_id, index, len(raw))
    return JSONResponse(
        status_code=201,
        content={"event_id": event_id, "index": index, "bytes": len(raw), "sha256": computed},
    )


@router.put("/devices/{device_id}/events/{event_id}/location")
async def put_location(
    device_id: str,
    event_id: str,
    request: Request,
    session: Session = Depends(get_session),
    _: None = Depends(require_device_key),
):
    ev = session.exec(
        select(VicEvent).where(VicEvent.event_id == event_id, VicEvent.device_id == device_id)
    ).first()
    if ev is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "event unknown")

    raw = await request.body()
    if len(raw) > MAX_JSON_BYTES:
        return _error(413, "payload_too_large", "location JSON exceeds 8 kB")
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return _error(400, "malformed_body", "request body is not valid JSON")
    try:
        loc = LocationIn.model_validate(data)
    except ValidationError as exc:
        return _validation_response(exc)

    ev.lat, ev.lon, ev.fix, ev.satellites = loc.lat, loc.lon, loc.fix, loc.satellites
    # Reflect the fix into the stored payload so the detail view stays complete.
    try:
        payload = json.loads(ev.raw_json)
        payload["location"] = loc.model_dump()
        ev.raw_json = json.dumps(payload, ensure_ascii=False)
    except (json.JSONDecodeError, TypeError):
        pass
    session.add(ev)
    session.commit()
    return JSONResponse(status_code=200, content=_event_receipt(session, ev))


# --------------------------------------------------------------------------- #
# Signed photo bytes (no key — the signature authorises this one object)
# --------------------------------------------------------------------------- #
@router.get("/photos/{photo_id}")
def get_photo(
    photo_id: int,
    exp: int = Query(...),
    sig: str = Query(...),
    session: Session = Depends(get_session),
):
    if exp < int(time.time()):
        raise HTTPException(status.HTTP_410_GONE, "photo link expired")
    if not hmac.compare_digest(sig, _sign_photo(photo_id, exp)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "invalid photo signature")
    photo = session.get(VicPhoto, photo_id)
    if photo is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "photo not found")
    return Response(
        content=photo.data,
        media_type=photo.content_type or "image/jpeg",
        headers={"Cache-Control": "private, max-age=300"},
    )


# --------------------------------------------------------------------------- #
# Dashboard endpoints (read)
# --------------------------------------------------------------------------- #
def _photos_out(request: Request, session: Session, event_id: str) -> list[PhotoOut]:
    photos = session.exec(
        select(VicPhoto).where(VicPhoto.event_id == event_id).order_by(VicPhoto.index)
    ).all()
    return [
        PhotoOut(index=p.index, bytes=p.bytes, sha256=p.sha256, url=_photo_url(request, p.id))
        for p in photos
    ]


def _event_out(request: Request, session: Session, ev: VicEvent, *, detail: bool = False):
    photos = _photos_out(request, session, ev.event_id)
    base = dict(
        event_id=ev.event_id,
        device_id=ev.device_id,
        received_at=_iso(ev.received_at),
        occurred_at=_iso(ev.occurred_at),
        trigger=ev.trigger,
        outcome=ev.outcome,
        firmware=ev.firmware,
        uptime_ms=ev.uptime_ms,
        vbat_mv=ev.vbat_mv,
        charging=ev.charging,
        rssi_dbm=ev.rssi_dbm,
        rat=ev.rat,
        temp_c=ev.temp_c,
        lat=ev.lat,
        lon=ev.lon,
        fix=ev.fix,
        satellites=ev.satellites,
        photo_count=ev.photo_count,
        photos_received=len(photos),
        complete=len(photos) >= ev.photo_count,
        photos=photos,
    )
    if detail:
        try:
            raw = json.loads(ev.raw_json)
        except json.JSONDecodeError:
            raw = {}
        return EventDetailOut(**base, raw=raw)
    return EventOut(**base)


@router.get("/devices", response_model=list[DeviceOut])
def list_devices(
    request: Request,
    session: Session = Depends(get_session),
    _: None = Depends(require_dashboard_key),
):
    rows = session.exec(select(VicEvent).order_by(VicEvent.received_at.desc())).all()
    devices: dict[str, DeviceOut] = {}
    for ev in rows:  # newest first — first row per device is the latest
        d = devices.get(ev.device_id)
        if d is None:
            devices[ev.device_id] = DeviceOut(
                device_id=ev.device_id,
                last_seen_at=_iso(ev.received_at),
                firmware=ev.firmware,
                vbat_mv=ev.vbat_mv,
                charging=ev.charging,
                lat=ev.lat,
                lon=ev.lon,
                event_count=1,
            )
        else:
            d.event_count += 1
    return list(devices.values())


@router.get("/devices/{device_id}/events", response_model=list[EventOut])
def list_events(
    device_id: str,
    request: Request,
    since: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    session: Session = Depends(get_session),
    _: None = Depends(require_dashboard_key),
):
    q = select(VicEvent).where(VicEvent.device_id == device_id)
    if since:
        since_dt = _parse_rfc3339(since)
        if since_dt is None:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "invalid 'since' timestamp")
        q = q.where(VicEvent.received_at > since_dt)
    q = q.order_by(VicEvent.received_at.desc()).limit(limit)
    return [_event_out(request, session, ev) for ev in session.exec(q).all()]


@router.get("/devices/{device_id}/events/{event_id}", response_model=EventDetailOut)
def get_event(
    device_id: str,
    event_id: str,
    request: Request,
    session: Session = Depends(get_session),
    _: None = Depends(require_dashboard_key),
):
    ev = session.exec(
        select(VicEvent).where(VicEvent.device_id == device_id, VicEvent.event_id == event_id)
    ).first()
    if ev is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "event not found")
    return _event_out(request, session, ev, detail=True)
