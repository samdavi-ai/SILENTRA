"""add_telemetry_inbox_and_quarantine

Revision ID: c3b1a8f94e21
Revises: 2510ad68b81f
Create Date: 2026-11-22 20:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c3b1a8f94e21'
down_revision: Union[str, None] = '2510ad68b81f'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'ingested_messages',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('device_code', sa.String(length=64), nullable=False),
        sa.Column('message_id', sa.String(length=64), nullable=False),
        sa.Column('topic', sa.String(length=255), nullable=False),
        sa.Column('schema_version', sa.String(length=32), nullable=False),
        sa.Column('status', sa.String(length=32), nullable=False),
        sa.Column('rejection_reason', sa.String(length=255), nullable=True),
        sa.Column('sequence_number', sa.Integer(), nullable=True),
        sa.Column('device_timestamp', sa.DateTime(timezone=True), nullable=False),
        sa.Column('received_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('processing_latency_ms', sa.Float(), nullable=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('device_code', 'message_id', name='uq_ingested_device_message_id')
    )
    op.create_index(op.f('ix_ingested_messages_device_code'), 'ingested_messages', ['device_code'], unique=False)
    op.create_index(op.f('ix_ingested_messages_message_id'), 'ingested_messages', ['message_id'], unique=False)
    op.create_index('idx_ingested_device_time', 'ingested_messages', ['device_code', 'received_at'], unique=False)

    op.create_table(
        'quarantine_messages',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('topic', sa.String(length=255), nullable=False),
        sa.Column('payload_preview', sa.String(length=1024), nullable=False),
        sa.Column('rejection_reason', sa.String(length=255), nullable=False),
        sa.Column('error_details', sa.Text(), nullable=True),
        sa.Column('received_at', sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_quarantine_received_at', 'quarantine_messages', ['received_at'], unique=False)


def downgrade() -> None:
    op.drop_index('idx_quarantine_received_at', table_name='quarantine_messages')
    op.drop_table('quarantine_messages')
    op.drop_index('idx_ingested_device_time', table_name='ingested_messages')
    op.drop_index(op.f('ix_ingested_messages_message_id'), table_name='ingested_messages')
    op.drop_index(op.f('ix_ingested_messages_device_code'), table_name='ingested_messages')
    op.drop_table('ingested_messages')
