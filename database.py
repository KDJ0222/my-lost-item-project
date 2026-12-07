from fastapi import Request
from pathlib import Path
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from config import get_settings

DATABASE_URL = get_settings().database_url
def make_engine(url: str) -> Engine:
    db_engine = create_engine(
        url, connect_args={"check_same_thread": False, "timeout":30} if url.startswith("sqlite") else {},
    )
    if db_engine.dialect.name == "sqlite":
        @event.listens_for(db_engine, "connect")
        def configure_sqlite(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute("PRAGMA busy_timeout=30000")
    return db_engine


engine = make_engine(DATABASE_URL)


SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    pass


def initialize_database(db_engine: Engine = engine):
    """Create tables and preserve rows in the original SQLite schema."""
    import models  # noqa: F401 -- register tables before create_all

    if db_engine.dialect.name == "sqlite" and db_engine.url.database not in (None, "", ":memory:"):
        Path(db_engine.url.database).resolve().parent.mkdir(parents=True, exist_ok=True)
    Base.metadata.create_all(bind=db_engine)
    if db_engine.dialect.name == "sqlite":
        with db_engine.begin() as connection:
            user_columns = {column["name"] for column in inspect(connection).get_columns("users")}
            if "student_id" not in user_columns:
                connection.execute(text("ALTER TABLE users ADD COLUMN student_id VARCHAR(8)"))
            if "deleted_at" not in user_columns:
                connection.execute(text("ALTER TABLE users ADD COLUMN deleted_at DATETIME"))
            connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_student_id ON users (student_id)"))
            columns = {column["name"] for column in inspect(connection).get_columns("items")}
            if "contact" not in columns:
                connection.execute(text("ALTER TABLE items ADD COLUMN contact VARCHAR(200)"))
            if "event_date" not in columns:
                connection.execute(text("ALTER TABLE items ADD COLUMN event_date DATE"))
            if "owner_token_hash" not in columns:
                connection.execute(text("ALTER TABLE items ADD COLUMN owner_token_hash VARCHAR(64)"))
            if "author_user_id" not in columns:
                connection.execute(text("ALTER TABLE items ADD COLUMN author_user_id INTEGER REFERENCES users(id)"))
            if "public_building" not in columns:
                connection.execute(text("ALTER TABLE items ADD COLUMN public_building VARCHAR(100)"))
            from services.location_privacy import public_building
            legacy_locations = connection.execute(text(
                "SELECT id, location, latitude, longitude FROM items WHERE public_building IS NULL"
            )).all()
            if legacy_locations:
                connection.execute(text("UPDATE items SET public_building=:building WHERE id=:id"), [
                    {"id":row.id,"building":public_building(row.location,row.latitude,row.longitude)}
                    for row in legacy_locations
                ])
            connection.execute(text("CREATE INDEX IF NOT EXISTS ix_items_public_building ON items (public_building)"))
            connection.execute(text("CREATE INDEX IF NOT EXISTS ix_items_author_user_id ON items (author_user_id)"))
            attempt_columns = {column["name"] for column in inspect(connection).get_columns("ownership_attempts")}
            if "user_id" not in attempt_columns:
                connection.execute(text("ALTER TABLE ownership_attempts ADD COLUMN user_id INTEGER REFERENCES users(id)"))
            connection.execute(text("CREATE INDEX IF NOT EXISTS ix_ownership_attempts_user_id ON ownership_attempts (user_id)"))
            connection.execute(text(
                "CREATE INDEX IF NOT EXISTS ix_items_owner_token_hash ON items (owner_token_hash)"
            ))


    # Backfill existing reports without replacing their manually configured checks.
    from sqlalchemy import or_, select
    from models import Item, ItemVerification
    from services.ownership_check import REGISTERED_PROFILE, sync_registered_features
    with sessionmaker(bind=db_engine, expire_on_commit=False)() as db:
        for item in db.scalars(select(Item).where(or_(
            (Item.report_type == 'found') & ~Item.verification_profile.has(),
            Item.verification_profile.has(ItemVerification.profile_id == REGISTERED_PROFILE),
        ))):
            sync_registered_features(item)
        db.commit()


def get_db(request: Request):
    with request.app.state.session_factory() as db:
        yield db
