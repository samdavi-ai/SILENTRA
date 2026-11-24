"""add_outbox_events

Revision ID: d4c2b9e15f32
Revises: c3b1a8f94e21
Create Date: 2026-11-24 15:10:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd4c2b9e15f32'
down_revision: Union[str, None] = 'c3b1a8f94e21'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'outbox_events',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('event_id', sa.String(length=64), nullable=False),
        sa.Column('event_type', sa.String(length=64), nullable=False),
        sa.Column('schema_version', sa.String(length=32), nullable=False),
        sa.Column('entity_type', sa.String(length=32), nullable=False),
        sa.Column('entity_id', sa.String(length=64), nullable=False),
        sa.Column('occurred_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('published_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('publication_status', sa.String(length=32), nullable=False),
        sa.Column('retry_count', sa.Integer(), nullable=False),
        sa.Column('max_retries', sa.Integer(), nullable=False),
        sa.Column('last_error', sa.Text(), nullable=True),
        sa.Column('payload', sa.JSON(), nullable=False),
        sa.Column('correlation_id', sa.String(length=64), nullable=True),
        sa.Column('data_origin', sa.String(length=32), nullable=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('event_id', name='uq_outbox_event_id')
    )
    op.create_index(op.f('ix_outbox_events_event_id'), 'outbox_events', ['event_id'], unique=True)
    op.create_index(op.f('ix_outbox_events_event_type'), 'outbox_events', ['event_type'], unique=False)
    op.create_index(op.f('ix_outbox_events_entity_type'), 'outbox_events', ['entity_type'], unique=False)
    op.create_index(op.f('ix_outbox_events_entity_id'), 'outbox_events', ['entity_id'], unique=False)
    op.create_index(op.f('ix_outbox_events_publication_status'), 'outbox_events', ['publication_status'], unique=False)
    op.create_index('idx_outbox_status_occurred', 'outbox_events', ['publication_status', 'occurred_at'], unique=False)
    op.create_index('idx_outbox_entity', 'outbox_events', ['entity_type', 'entity_id'], unique=False)
    op.create_index('idx_outbox_occurred_at', 'outbox_events', ['occurred_at'], unique=False)


def downgrade() -> None:
    op.drop_index('idx_outbox_occurred_at', table_name='outbox_events')
    op.drop_index('idx_outbox_entity', table_name='outbox_events')
    op.drop_index('idx_outbox_status_occurred', table_name='outbox_events')
    op.drop_index(op.f('ix_outbox_events_publication_status'), table_name='outbox_events')
    op.drop_index(op.f('ix_outbox_events_entity_id'), table_name='outbox_events')
    op.drop_index(op.f('ix_outbox_events_entity_type'), table_name='outbox_events')
    op.drop_index(op.f('ix_outbox_events_event_type'), table_name='outbox_events')
    op.drop_index(op.f('ix_outbox_events_event_id'), table_name='outbox_events')
    op.drop_table('outbox_events')
