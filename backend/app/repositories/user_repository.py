"""
SILENTRA — User & Student Repositories
"""
import uuid
from typing import Optional, Sequence
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import User, Student
from app.repositories.base import BaseRepository


class UserRepository(BaseRepository[User]):
    """Repository managing authenticated staff and librarian accounts."""

    def __init__(self, session: AsyncSession):
        super().__init__(User, session)

    async def get_by_email(self, email: str) -> Optional[User]:
        result = await self.session.execute(
            select(User).where(User.email == email.strip().lower())
        )
        return result.scalar_one_or_none()

    async def get_active_users(self) -> Sequence[User]:
        result = await self.session.execute(
            select(User).where(User.is_active == True)
        )
        return result.scalars().all()


class StudentRepository(BaseRepository[Student]):
    """Repository managing library student patron records and card UIDs."""

    def __init__(self, session: AsyncSession):
        super().__init__(Student, session)

    async def get_by_student_id(self, student_id: str) -> Optional[Student]:
        result = await self.session.execute(
            select(Student).where(Student.student_id == student_id)
        )
        return result.scalar_one_or_none()

    async def get_by_card_uid(self, card_uid: str) -> Optional[Student]:
        result = await self.session.execute(
            select(Student).where(Student.card_uid == card_uid)
        )
        return result.scalar_one_or_none()
