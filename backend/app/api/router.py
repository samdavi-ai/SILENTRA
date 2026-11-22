"""
SILENTRA — Root API v1 Router
"""
from fastapi import APIRouter
from app.api.routes import health

api_router = APIRouter()

# Mount health diagnostics
api_router.include_router(health.router)
