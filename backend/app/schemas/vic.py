"""Request/response schemas for the Vehicle Intrusion Camera (VIC) API.

These mirror section 6 of the firmware's BACKEND_API.md and validate every
known field strictly. Unknown fields are ignored (``extra="ignore"``) so newer
firmware can add optional fields without breaking v1. Required-but-nullable
fields (``occurred_at``, ``location``, ``pressure_pulse_pa``, ``rssi_dbm``) are
declared with no default, so the key must be present even when the value is
null — exactly what the contract specifies.
"""

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

# UUIDv4, lower case (the device mints these).
UUID4_RE = (
    r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
)
DEVICE_ID_RE = r"^[0-9]{15}$"
OPERATOR_RE = r"^[0-9]{5,6}$"
SHA256_RE = r"^[0-9a-f]{64}$"


class Detection(BaseModel):
    model_config = ConfigDict(extra="ignore")
    accel_peak_mg: int = Field(ge=0, le=16000)
    pressure_pulse_pa: Optional[float] = Field(ge=-5000, le=5000)


class Siren(BaseModel):
    model_config = ConfigDict(extra="ignore")
    sounded: bool
    duration_ms: int = Field(ge=0, le=600000)


class Battery(BaseModel):
    model_config = ConfigDict(extra="ignore")
    vbat_mv: int = Field(ge=2500, le=4500)
    charging: bool


class Vehicle(BaseModel):
    model_config = ConfigDict(extra="ignore")
    vin_mv: int = Field(ge=0, le=30000)
    ignition: bool


class Cabin(BaseModel):
    model_config = ConfigDict(extra="ignore")
    temp_c: float = Field(ge=-40, le=125)
    pressure_pa: float = Field(ge=30000, le=110000)


class Network(BaseModel):
    model_config = ConfigDict(extra="ignore")
    rat: Literal["LTE", "GSM"]
    operator: str = Field(pattern=OPERATOR_RE)
    rssi_dbm: Optional[int] = Field(ge=-120, le=-40)


class Location(BaseModel):
    model_config = ConfigDict(extra="ignore")
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    alt_m: float = Field(ge=-500, le=9000)
    hdop: float = Field(ge=0)
    fix: Literal["2d", "3d"]
    satellites: int = Field(ge=0, le=64)
    fixed_at: str


class VicEventIn(BaseModel):
    """The `vic.event.v1` payload. `schema` is received under its JSON key via
    the alias (``schema`` shadows a pydantic method name, so the attribute is
    ``schema_``)."""

    model_config = ConfigDict(extra="ignore", populate_by_name=True)

    schema_: Literal["vic.event.v1"] = Field(alias="schema")
    event_id: str = Field(pattern=UUID4_RE)
    device_id: str = Field(pattern=DEVICE_ID_RE)
    firmware: str = Field(min_length=1, max_length=32)
    occurred_at: Optional[str]
    uptime_ms: int = Field(ge=0)
    trigger: Literal["motion", "motion+pressure", "test"]
    outcome: Literal["alarm", "cancelled_owner"]
    photo_count: int = Field(ge=0, le=10)
    detection: Detection
    siren: Siren
    battery: Battery
    vehicle: Vehicle
    cabin: Cabin
    location: Optional[Location]
    network: Network


class LocationIn(Location):
    """Body of the late-fix `PUT .../location` — the event's location object."""


# --- read API (dashboard) output models ---


class PhotoOut(BaseModel):
    index: int
    bytes: int
    sha256: str
    # Short-lived HMAC-signed URL the browser can load directly.
    url: str


class DeviceOut(BaseModel):
    device_id: str
    last_seen_at: str
    firmware: Optional[str] = None
    vbat_mv: Optional[int] = None
    charging: Optional[bool] = None
    lat: Optional[float] = None
    lon: Optional[float] = None
    event_count: int


class EventOut(BaseModel):
    event_id: str
    device_id: str
    received_at: str
    occurred_at: Optional[str] = None
    trigger: str
    outcome: str
    firmware: str
    uptime_ms: int
    vbat_mv: int
    charging: bool
    rssi_dbm: Optional[int] = None
    rat: str
    temp_c: float
    lat: Optional[float] = None
    lon: Optional[float] = None
    fix: Optional[str] = None
    satellites: Optional[int] = None
    photo_count: int
    photos_received: int
    complete: bool
    photos: list[PhotoOut] = []


class EventDetailOut(EventOut):
    # Full validated payload exactly as stored, for the detail view.
    raw: dict
