import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.routes.execution import router as execution_router
from app.services.languages import get_operational_languages

app = FastAPI(
    title="Local Compiler Engine",
    description="Self-hosted code execution API",
    version="1.0.0"
)

_default_cors = "http://localhost:5173,http://127.0.0.1:5173"
_cors_origins = [
    origin.strip()
    for origin in os.getenv("COMPILER_CORS_ORIGINS", _default_cors).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)

app.include_router(execution_router)


@app.get("/")
def home():
    return {
        "message": "Local Compiler Engine is running"
    }


@app.get("/health")
def health():
    return {
        "status": "healthy",
        "service": "compiler-engine"
    }


@app.get("/languages")
def languages():
    return {
        "languages": get_operational_languages()
    }
