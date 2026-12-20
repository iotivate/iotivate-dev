"""add vehicle intrusion camera (VIC) demo tables

Revision ID: b4c5d6e7f8a9
Revises: a3b4c5d6e7f8
Create Date: 2026-12-20 00:00:00.000000

Creates vic_event and vic_photo for the VIC device demo. Photo bytes live in
vic_photo.data (demo volume is tiny); events are deduped by event_id.
"""
from typing import Sequence, Union

import sqlalchemy as sa
import sqlmodel.sql.sqltypes
from alembic import op

revision: str = "b4c5d6e7f8a9"
down_revision: Union[str, Sequence[str], None] = "a3b4c5d6e7f8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "vic_event",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("event_id", sqlmodel.sql.sqltypes.AutoString(length=36), nullable=False),
        sa.Column("device_id", sqlmodel.sql.sqltypes.AutoString(length=15), nullable=False),
        sa.Column("body_hash", sqlmodel.sql.sqltypes.AutoString(length=64), nullable=False),
        sa.Column("received_at", sa.DateTime(), nullable=False),
        sa.Column("firmware", sqlmodel.sql.sqltypes.AutoString(length=32), nullable=False),
        sa.Column("occurred_at", sa.DateTime(), nullable=True),
        sa.Column("uptime_ms", sa.Integer(), nullable=False),
        sa.Column("trigger", sqlmodel.sql.sqltypes.AutoString(length=20), nullable=False),
        sa.Column("outcome", sqlmodel.sql.sqltypes.AutoString(length=20), nullable=False),
        sa.Column("photo_count", sa.Integer(), nullable=False),
        sa.Column("vbat_mv", sa.Integer(), nullable=False),
        sa.Column("charging", sa.Boolean(), nullable=False),
        sa.Column("rssi_dbm", sa.Integer(), nullable=True),
        sa.Column("rat", sqlmodel.sql.sqltypes.AutoString(length=8), nullable=False),
        sa.Column("temp_c", sa.Float(), nullable=False),
        sa.Column("lat", sa.Float(), nullable=True),
        sa.Column("lon", sa.Float(), nullable=True),
        sa.Column("fix", sqlmodel.sql.sqltypes.AutoString(length=4), nullable=True),
        sa.Column("satellites", sa.Integer(), nullable=True),
        sa.Column("raw_json", sa.Text(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("event_id", name="uq_vic_event_event_id"),
    )
    op.create_index(op.f("ix_vic_event_event_id"), "vic_event", ["event_id"], unique=False)
    op.create_index(op.f("ix_vic_event_device_id"), "vic_event", ["device_id"], unique=False)
    op.create_index(op.f("ix_vic_event_received_at"), "vic_event", ["received_at"], unique=False)

    op.create_table(
        "vic_photo",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("event_id", sqlmodel.sql.sqltypes.AutoString(length=36), nullable=False),
        sa.Column("index", sa.Integer(), nullable=False),
        sa.Column("sha256", sqlmodel.sql.sqltypes.AutoString(length=64), nullable=False),
        sa.Column("bytes", sa.Integer(), nullable=False),
        sa.Column("content_type", sqlmodel.sql.sqltypes.AutoString(length=40), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("received_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("event_id", "index", name="uq_vic_photo_event_index"),
    )
    op.create_index(op.f("ix_vic_photo_event_id"), "vic_photo", ["event_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_vic_photo_event_id"), table_name="vic_photo")
    op.drop_table("vic_photo")
    op.drop_index(op.f("ix_vic_event_received_at"), table_name="vic_event")
    op.drop_index(op.f("ix_vic_event_device_id"), table_name="vic_event")
    op.drop_index(op.f("ix_vic_event_event_id"), table_name="vic_event")
    op.drop_table("vic_event")
