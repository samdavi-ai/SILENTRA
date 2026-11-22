"""
SILENTRA — Base Generic Repository Layer
"""
import uuid
from typing import Generic, TypeVar, Type, Optional, List, Sequence, Any
from sqlalchemy import select, update, delete, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import Base

ModelType = TypeVar("ModelType", bound=Base)


class BaseRepository(Generic[ModelType]):
    """
    Generic asynchronous base repository providing standard CRUD operations.
    Encapsulates raw SQLAlchemy query execution away from business and route layers.
    """

    def __init__(self, model: Type[ModelType], session: AsyncSession):
        self.model = model
        self.session = session

    async def get_by_id(self, id_: uuid.UUID) -> Optional[ModelType]:
        """Fetch a single record by primary key UUID."""
        result = await self.session.execute(
            select(self.model).where(self.model.id == id_)
        )
        return result.scalar_one_or_none()

    async def list_all(self, limit: int = 100, offset: int = 0) -> Sequence[ModelType]:
        """List records with pagination."""
        result = await self.session.execute(
            select(self.model).limit(limit).offset(offset)
        )
        return result.scalars().all()

    async def count(self) -> int:
        """Return total row count for the entity table."""
        result = await self.session.execute(select(func.count(self.model.id)))
        return result.scalar() or 0

    async def create(self, entity: ModelType) -> ModelType:
        """Add a new entity and flush to generate database defaults."""
        self.session.add(entity)
        await self.session.flush()
        return entity

    async def update(self, entity: ModelType) -> ModelType:
        """Merge/update an existing entity and flush."""
        merged = await self.session.merge(entity)
        await self.session.flush()
        return merged

    async def delete_by_id(self, id_: uuid.UUID) -> bool:
        """Delete an entity by primary key if permitted."""
        result = await self.session.execute(
            delete(self.model).where(self.model.id == id_)
        )
        await self.session.flush()
        return result.rowcount > 0
