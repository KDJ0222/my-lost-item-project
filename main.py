from contextlib import asynccontextmanager
from pathlib import Path

import os

from fastapi import FastAPI, Response, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from sqlalchemy import text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import sessionmaker

from config import BASE_DIR, Settings, get_settings, validate_production
from database import engine, initialize_database
from routers import ai_vision, items, campus, ownership_check, auth, admin
from services.campus import campus_data
from services.auth import validate_csrf


STATIC_DIR = BASE_DIR / "static"


def create_app(*, db_engine: Engine = engine, static_dir: Path | None = None, settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        validate_production(settings)
        campus_data()
        app.state.upload_dir.mkdir(parents=True, exist_ok=True)
        initialize_database(db_engine)
        try:
            yield
        finally:
            db_engine.dispose()

    app = FastAPI(title="스마트 캠퍼스 분실물 API", version="0.1.0", lifespan=lifespan,
                  docs_url="/docs" if settings.api_docs_enabled else None,
                  redoc_url=None, openapi_url="/openapi.json" if settings.api_docs_enabled else None)
    app.state.upload_dir = static_dir / "uploads" if static_dir is not None else settings.upload_dir
    app.state.production = settings.environment == "production"
    app.state.settings = settings
    app.state.session_factory = sessionmaker(
        bind=db_engine, autoflush=False, expire_on_commit=False
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Content-Type", "X-Owner-Token", "X-CSRF-Token"],
    )
    app.include_router(items.router)
    app.include_router(ai_vision.router)
    app.include_router(ai_vision.media_router)
    app.include_router(campus.router)
    app.include_router(ownership_check.router)
    app.include_router(auth.router)
    app.include_router(admin.router)
    for directory in ("css", "js", "vendor"):
        app.mount(f"/assets/{directory}", StaticFiles(directory=str(STATIC_DIR / directory)), name=f"assets_{directory}")

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        # Never echo Pydantic's input field: it can contain a password or answers.
        if request.url.path.startswith("/api/admin/users"):
            message = ("새 비밀번호는 10~128자로 입력하고 확인 값과 일치시켜 주세요. 대상 계정의 아이디도 확인해 주세요."
                       if request.url.path.endswith("/password") else
                       "입력값을 확인해 주세요. 아이디는 영문·숫자·밑줄 4~32자, 표시 이름은 1~50자입니다. 비밀번호는 별도 재설정 기능을 이용해 주세요.")
            return JSONResponse({"detail": message}, status_code=422)
        if request.url.path.startswith("/api/auth/"):
            message = "입력값을 확인해 주세요. 아이디는 영문·숫자·밑줄 4~32자, 표시 이름은 1~50자, 비밀번호는 10~128자이며 확인 값과 같아야 합니다."
            if any(error["loc"][-1:] == ("student_id",) for error in exc.errors()):
                message = "학번은 숫자 8자리로 입력해 주세요."
            return JSONResponse({"detail": message}, status_code=422)
        return JSONResponse({"detail": [{"loc": error["loc"], "msg": error["msg"], "type": error["type"]} for error in exc.errors()]}, status_code=422)

    @app.middleware("http")
    async def csrf_protection(request, call_next):
        if request.url.path.startswith("/api/") and request.method in {"POST", "PUT", "PATCH", "DELETE"}:
            try:
                with app.state.session_factory() as db:
                    validate_csrf(request, db)
            except HTTPException as exc:
                return JSONResponse({"detail": exc.detail}, status_code=exc.status_code, headers=exc.headers)
        return await call_next(request)

    @app.middleware("http")
    async def response_headers(request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "same-origin"
        response.headers["Cache-Control"] = "private, no-store"
        if settings.environment == "production":
            response.headers["Strict-Transport-Security"] = "max-age=31536000"
        return response

    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(settings.allowed_hosts))

    @app.get("/", include_in_schema=False)
    def home():
        return FileResponse(BASE_DIR / "templates" / "index.html")

    @app.get("/login", include_in_schema=False)
    @app.get("/signup", include_in_schema=False)
    def auth_page():
        return FileResponse(BASE_DIR / "templates" / "auth.html")

    @app.get("/ownership-demo", include_in_schema=False)
    def ownership_demo():
        return FileResponse(BASE_DIR / "templates" / "ownership-demo.html")

    @app.get("/ownership-check", include_in_schema=False)
    def ownership_check_page():
        return FileResponse(BASE_DIR / "templates" / "ownership-check.html")

    @app.get("/api/health", tags=["health"])
    def health(response: Response):
        try:
            with db_engine.connect() as connection:
                connection.execute(text("SELECT 1"))
            if not app.state.upload_dir.is_dir() or not os.access(app.state.upload_dir, os.W_OK):
                raise OSError("Upload storage unavailable")
        except (SQLAlchemyError, OSError):
            response.status_code = 503
            return {"status":"unavailable"}
        return {"status": "ok"}

    return app


app = create_app()
