"""add_outbox_claiming_and_backoff

Revision ID: e5d3c8a91b24
Revises: d4c2b9e15f32
Create Date: 2026-11-24 18:25:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e5d3c8a91b24'
down_revision: Union[str, None] = 'd4c2b9e15f32'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('outbox_events', sa.Column('claimed_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('outbox_events', sa.Column('claimed_by', sa.String(length=64), nullable=True))
    op.add_column('outbox_events', sa.Column('next_retry_at', sa.DateTime(timezone=True), nullable=True))
    op.create_index(op.f('ix_outbox_events_next_retry_at'), 'outbox_events', ['next_retry_at'], unique=False)
    op.create_index('idx_outbox_claim_dispatch', 'outbox_events', ['publication_status', 'next_retry_at', 'occurred_at'], unique=False)


def downgrade() -> None:
    op.drop_index('idx_outbox_claim_dispatch', table_name='outbox_events')
    op.drop_index(op.f('ix_outbox_events_next_retry_at'), table_name='outbox_events')
    op.drop_column('outbox_events', 'next_retry_at')
    op.drop_column('outbox_events', 'claimed_by')
    op.drop_column('outbox_events', 'claimed_at')
