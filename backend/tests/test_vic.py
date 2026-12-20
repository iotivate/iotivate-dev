"""Contract tests for the Vehicle Intrusion Camera (VIC) demo API.

Covers auth, strict validation + the error envelope, idempotency, the photo
SHA-256 handshake, and the dashboard read path with signed photo URLs.
"""

import hashlib
import uuid

import pytest

from app.config import settings

DEVICE_ID = "860000000000001"
DEVICE_KEY = "test-device-key"
DASH_KEY = "test-dashboard-key"


@pytest.fixture(autouse=True)
def _vic_keys():
    dev, dash = settings.vic_device_key, settings.vic_dashboard_key
    settings.vic_device_key, settings.vic_dashboard_key = DEVICE_KEY, DASH_KEY
    yield
    settings.vic_device_key, settings.vic_dashboard_key = dev, dash


def _event(event_id: str, **overrides) -> dict:
    body = {
        "schema": "vic.event.v1",
        "event_id": event_id,
        "device_id": DEVICE_ID,
        "firmware": "0.9.0",
        "occurred_at": "2026-12-20T09:12:31Z",
        "uptime_ms": 2140,
        "trigger": "motion",
        "outcome": "alarm",
        "photo_count": 1,
        "detection": {"accel_peak_mg": 212, "pressure_pulse_pa": None},
        "siren": {"sounded": True, "duration_ms": 8000},
        "battery": {"vbat_mv": 4102, "charging": False},
        "vehicle": {"vin_mv": 0, "ignition": False},
        "cabin": {"temp_c": 31.4, "pressure_pa": 96880.2},
        "location": None,
        "network": {"rat": "LTE", "operator": "62120", "rssi_dbm": -51},
    }
    body.update(overrides)
    return body


def _dev_headers():
    return {"Authorization": f"Bearer {DEVICE_KEY}"}


def _dash_headers():
    return {"Authorization": f"Bearer {DASH_KEY}"}


def _post(client, body):
    return client.post(
        f"/v1/devices/{DEVICE_ID}/events", json=body, headers=_dev_headers()
    )


# --- auth ---
def test_missing_key_rejected(client):
    r = client.post(f"/v1/devices/{DEVICE_ID}/events", json=_event(str(uuid.uuid4())))
    assert r.status_code == 401


def test_wrong_key_rejected(client):
    r = client.post(
        f"/v1/devices/{DEVICE_ID}/events",
        json=_event(str(uuid.uuid4())),
        headers={"Authorization": "Bearer nope"},
    )
    assert r.status_code == 401


# --- happy path + idempotency ---
def test_post_event_created_then_idempotent(client):
    eid = str(uuid.uuid4())
    r1 = _post(client, _event(eid))
    assert r1.status_code == 201
    body = r1.json()
    assert body["event_id"] == eid
    assert body["photos_expected"] == 1
    assert body["photos_received"] == []

    # Same id + same body → 200 repeat.
    r2 = _post(client, _event(eid))
    assert r2.status_code == 200
    assert r2.json()["event_id"] == eid


def test_same_id_different_body_conflicts(client):
    eid = str(uuid.uuid4())
    assert _post(client, _event(eid)).status_code == 201
    r = _post(client, _event(eid, firmware="9.9.9"))
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "conflict"


# --- validation ---
def test_validation_out_of_range_envelope(client):
    r = _post(client, _event(str(uuid.uuid4()), battery={"vbat_mv": 9999, "charging": False}))
    assert r.status_code == 422
    err = r.json()["error"]
    assert err["code"] == "validation_failed"
    paths = {f["path"]: f["problem"] for f in err["fields"]}
    assert paths.get("battery.vbat_mv") == "out_of_range"


def test_validation_bad_enum(client):
    r = _post(client, _event(str(uuid.uuid4()), trigger="smashed"))
    assert r.status_code == 422
    paths = {f["path"]: f["problem"] for f in r.json()["error"]["fields"]}
    assert paths.get("trigger") == "not_allowed_value"


def test_device_id_path_mismatch(client):
    r = _post(client, _event(str(uuid.uuid4()), device_id="111111111111111"))
    assert r.status_code == 422
    assert r.json()["error"]["fields"][0]["path"] == "device_id"


def test_malformed_json(client):
    r = client.post(
        f"/v1/devices/{DEVICE_ID}/events", content=b"{not json", headers=_dev_headers()
    )
    assert r.status_code == 400


# --- photos ---
def test_photo_upload_and_hash_mismatch(client):
    eid = str(uuid.uuid4())
    assert _post(client, _event(eid)).status_code == 201

    img = b"\xff\xd8\xff\xe0fake-jpeg-bytes"
    sha = hashlib.sha256(img).hexdigest()

    # Wrong hash header → 400, nothing stored.
    bad = client.put(
        f"/v1/devices/{DEVICE_ID}/events/{eid}/photos/1",
        content=img,
        headers={**_dev_headers(), "X-Content-SHA256": "0" * 64, "Content-Type": "image/jpeg"},
    )
    assert bad.status_code == 400

    # Correct hash → 201 with the server's computed sha.
    ok = client.put(
        f"/v1/devices/{DEVICE_ID}/events/{eid}/photos/1",
        content=img,
        headers={**_dev_headers(), "X-Content-SHA256": sha, "Content-Type": "image/jpeg"},
    )
    assert ok.status_code == 201
    assert ok.json()["sha256"] == sha

    # Same bytes again → 200 idempotent.
    again = client.put(
        f"/v1/devices/{DEVICE_ID}/events/{eid}/photos/1",
        content=img,
        headers={**_dev_headers(), "X-Content-SHA256": sha, "Content-Type": "image/jpeg"},
    )
    assert again.status_code == 200


def test_photo_for_unknown_event_404(client):
    r = client.put(
        f"/v1/devices/{DEVICE_ID}/events/{uuid.uuid4()}/photos/1",
        content=b"x",
        headers=_dev_headers(),
    )
    assert r.status_code == 404


# --- dashboard read ---
def test_dashboard_lists_events_and_serves_photo(client):
    eid = str(uuid.uuid4())
    assert _post(client, _event(eid)).status_code == 201
    img = b"\xff\xd8\xff\xe0another-fake-jpeg"
    sha = hashlib.sha256(img).hexdigest()
    client.put(
        f"/v1/devices/{DEVICE_ID}/events/{eid}/photos/1",
        content=img,
        headers={**_dev_headers(), "X-Content-SHA256": sha, "Content-Type": "image/jpeg"},
    )

    # Needs the dashboard key.
    assert client.get(f"/v1/devices/{DEVICE_ID}/events").status_code == 401

    events = client.get(f"/v1/devices/{DEVICE_ID}/events", headers=_dash_headers())
    assert events.status_code == 200
    data = events.json()
    assert len(data) == 1
    ev = data[0]
    assert ev["complete"] is True
    assert ev["photos_received"] == 1
    assert len(ev["photos"]) == 1

    # The signed URL serves the exact bytes, no auth header needed.
    url = ev["photos"][0]["url"]
    path = url.split("testserver", 1)[-1] if "testserver" in url else url[url.index("/v1"):]
    got = client.get(path)
    assert got.status_code == 200
    assert got.content == img

    # Devices overview.
    devices = client.get("/v1/devices", headers=_dash_headers()).json()
    assert any(d["device_id"] == DEVICE_ID and d["event_count"] == 1 for d in devices)
