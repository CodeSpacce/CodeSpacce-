from fastapi import FastAPI
from app.routes.execution import router as execution_router
from app.services.languages import get_operational_languages

app = FastAPI(
    title="Local Compiler Engine",
    description="Self-hosted code execution API",
    version="1.0.0"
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
