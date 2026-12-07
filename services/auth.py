"""Opaque, revocable DB sessions. Only a SHA-256 digest of the cookie is stored."""
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from hmac import compare_digest
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError, InvalidHashError
from fastapi import Depends, HTTPException, Request
from sqlalchemy import delete
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session

from database import get_db
from models import AuthRateLimit, LoginSession, User

password_hasher = PasswordHasher()
# Equal-cost password verification for nonexistent usernames.
_dummy_hash = password_hasher.hash(secrets.token_urlsafe(32))


def digest(value):
    return sha256(value.encode()).hexdigest()


def now():
    return datetime.now(timezone.utc)


def utc(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def cookie_name(request):
    return "__Host-campus-session" if request.app.state.settings.cookie_secure else "campus-session"


def read_session(request, db):
    token = request.cookies.get(cookie_name(request), "")
    if not token or len(token) > 128:
        return None
    session = db.get(LoginSession, digest(token))
    return session if session and utc(session.expires_at) > now() else None


def optional_user(request: Request, db: Session = Depends(get_db)):
    session = read_session(request, db)
    user = db.get(User, session.user_id) if session and session.user_id else None
    return user if user and user.deleted_at is None else None


def require_user(user: User | None = Depends(optional_user)):
    if user is None:
        raise HTTPException(401, "로그인이 필요하거나 세션이 만료되었습니다. 다시 로그인해 주세요.")
    return user


def require_admin(user: User = Depends(require_user)):
    if user.role != "admin":
        raise HTTPException(403, "관리자만 이용할 수 있습니다.")
    return user


def new_session(request, response, db, user_id=None, *, expected_password_hash=None,
                expected_username=None, replacement_hash=None):
    old_token = request.cookies.get(cookie_name(request), "")
    if old_token:
        db.execute(delete(LoginSession).where(LoginSession.token_hash == digest(old_token)))
    db.execute(delete(LoginSession).where(LoginSession.expires_at <= now()))
    if user_id:
        # The deletes above hold SQLite's write lock. Recheck after acquiring it
        # so a login verified before an admin reset cannot create a valid session
        # after that reset has revoked all sessions.
        user = db.get(User, user_id, populate_existing=True)
        if (not user or user.deleted_at is not None
                or (expected_password_hash is not None and user.password_hash != expected_password_hash)
                or (expected_username is not None and user.username != expected_username)):
            raise HTTPException(401, "계정 정보가 변경되었습니다. 다시 로그인해 주세요.")
        if replacement_hash is not None:
            user.password_hash = replacement_hash
    token = secrets.token_urlsafe(32)
    lifetime = request.app.state.settings.session_hours * 3600 if user_id else 3600
    session = LoginSession(token_hash=digest(token), user_id=user_id,
                           csrf_token=secrets.token_urlsafe(32), expires_at=now() + timedelta(seconds=lifetime))
    db.add(session)
    db.commit()
    response.set_cookie(cookie_name(request), token, max_age=lifetime, httponly=True,
                        secure=request.app.state.settings.cookie_secure, samesite="lax", path="/")
    return session


def verify_password(encoded, password):
    try:
        return password_hasher.verify(encoded or _dummy_hash, password)
    except (VerificationError, InvalidHashError):
        return False


def rate_limit(request, db, kind, username=None):
    """Atomic fixed-window counters shared by workers and retained on restart.

    Commit the quota reservation BEFORE expensive password hashing, even on failure.
    Forwarded headers are deliberately ignored; only the trusted ASGI peer is used.
    """
    address = request.client.host if request.client else "unknown"
    rules = ([("username:" + username, 10)] if username is not None
             else [("ip:" + address, 5 if kind == "register" else 50)])
    current = now()
    expires = current + timedelta(minutes=60 if kind == "register" else 15)
    blocked = False
    db.execute(delete(AuthRateLimit).where(AuthRateLimit.expires_at <= current))
    for value, limit in rules:
        key = kind + ":" + digest(value)
        statement = insert(AuthRateLimit).values(key=key, count=1, expires_at=expires)
        db.execute(statement.on_conflict_do_update(index_elements=[AuthRateLimit.key],
                                                   set_={"count": AuthRateLimit.count + 1}))
        bucket = db.get(AuthRateLimit, key, populate_existing=True)
        blocked |= bucket.count > limit
    db.commit()
    if blocked:
        raise HTTPException(429, "시도 횟수를 초과했습니다. 잠시 후 다시 시도해 주세요.",
                            headers={"Retry-After": "3600" if kind == "register" else "900"})


def validate_csrf(request, db):
    session = read_session(request, db)
    if not session:
        raise HTTPException(401, "로그인이 필요하거나 세션이 만료되었습니다. 다시 로그인해 주세요.")
    origin = request.headers.get("origin")
    expected_origin = request.app.state.settings.public_origin or str(request.base_url).rstrip("/")
    trusted_origins = {expected_origin, *request.app.state.settings.cors_origins}
    if (origin and origin not in trusted_origins) or request.headers.get("sec-fetch-site") == "cross-site":
        raise HTTPException(403, "허용되지 않은 요청 출처입니다.")
    supplied = request.headers.get("x-csrf-token", "")
    if not supplied or not compare_digest(supplied.encode(), session.csrf_token.encode()):
        raise HTTPException(403, "보안 확인에 실패했습니다. 새로고침 후 다시 시도해 주세요.")
    if request.url.path not in ("/api/auth/register", "/api/auth/login") and not session.user_id:
        raise HTTPException(401, "로그인 후 이용해 주세요.")
    if session.user_id:
        user = db.get(User, session.user_id)
        if not user or user.deleted_at is not None:
            raise HTTPException(401, "로그인이 필요하거나 이용할 수 없는 계정입니다.")
