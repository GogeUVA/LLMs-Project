"""Minimal application entry point for setup issue #14."""

from contextlib import asynccontextmanager
from typing import Literal

import httpx
from fastapi import Depends, FastAPI
from pydantic import BaseModel

from .auth import require_user
from .food_search import router as food_search_router
from .meal_requests import router as meal_requests_router
from .nutrition_goals import router as nutrition_goals_router


@asynccontextmanager
async def lifespan(application: FastAPI):
    async with httpx.AsyncClient(
        follow_redirects=False,
        limits=httpx.Limits(max_connections=30, max_keepalive_connections=15),
    ) as client:
        application.state.menu_http = client
        yield


app = FastAPI(title="Hoos Eating API", version="0.1.0", lifespan=lifespan)
app.include_router(meal_requests_router, dependencies=[Depends(require_user)])
app.include_router(nutrition_goals_router, dependencies=[Depends(require_user)])
app.include_router(food_search_router, dependencies=[Depends(require_user)])


class HealthResponse(BaseModel):
    status: Literal["ok"]


@app.get("/api/health", response_model=HealthResponse)
def health() -> HealthResponse:
    return HealthResponse(status="ok")
