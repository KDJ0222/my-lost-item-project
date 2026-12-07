from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictStr, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from database import get_db
from models import User
from services.auth import (cookie_name, new_session, optional_user, password_hasher,
                           rate_limit, read_session, require_user, verify_password)

router = APIRouter(prefix="/api/auth", tags=["auth"])


class LoginInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str = Field(pattern=r"^[a-zA-Z0-9_]{4,32}$")
    password: str = Field(min_length=10, max_length=128)

    @field_validator("username")
    @classmethod
    def normalize(cls, value):
        return value.lower()


class AccountInput(LoginInput):
    display_name: str = Field(min_length=1, max_length=50)
    password_confirm: str = Field(min_length=10, max_length=128)

    @field_validator("display_name")
    @classmethod
    def name(cls, value):
        if not value.strip():
            raise ValueError("표시 이름을 입력해 주세요.")
        return value.strip()

    @model_validator(mode="after")
    def confirm(self):
        if self.password != self.password_confirm:
            raise ValueError("비밀번호 확인이 일치하지 않습니다.")
        return self


class RegisterInput(AccountInput):
    student_id: StrictStr = Field(min_length=8, max_length=8, pattern=r"^[0-9]{8}$")


def public_user(user):
    return {"id": user.id, "username": user.username, "display_name": user.display_name, "role": user.role}


def throttle_register(request: Request, db: Session = Depends(get_db)):
    rate_limit(request, db, "register")


def throttle_login(request: Request, db: Session = Depends(get_db)):
    rate_limit(request, db, "login")


@router.get("/csrf")
def csrf(request: Request, response: Response, db: Session = Depends(get_db)):
    session = read_session(request, db) or new_session(request, response, db)
    return {"csrf_token": session.csrf_token}


@router.get("/me")
def me(user: User | None = Depends(optional_user)):
    return {"user": public_user(user) if user else None}


@router.post("/register", status_code=201, dependencies=[Depends(throttle_register)])
def register(data: RegisterInput, request: Request, response: Response, db: Session = Depends(get_db)):
    if db.scalar(select(User).where(User.username == data.username)):
        raise HTTPException(409, "이미 사용 중인 아이디입니다.")
    if db.scalar(select(User.id).where(User.student_id == data.student_id)):
        raise HTTPException(409, "이미 가입된 학번입니다.")
    user = User(username=data.username, display_name=data.display_name,
                student_id=data.student_id, password_hash=password_hasher.hash(data.password), role="user")
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        message = "이미 사용 중인 아이디입니다." if db.scalar(select(User.id).where(User.username == data.username)) else "이미 가입된 학번입니다."
        raise HTTPException(409, message) from None
    new_session(request, response, db, user.id)
    return {"user": public_user(user)}


@router.post("/login", dependencies=[Depends(throttle_login)])
def login(data: LoginInput, request: Request, response: Response, db: Session = Depends(get_db)):
    rate_limit(request, db, "login", data.username)
    user = db.scalar(select(User).where(User.username == data.username))
    valid = verify_password(user.password_hash if user else None, data.password)
    if not user or not valid or user.deleted_at is not None:
        raise HTTPException(401, "아이디 또는 비밀번호가 올바르지 않습니다.")
    encoded = user.password_hash
    replacement = password_hasher.hash(data.password) if password_hasher.check_needs_rehash(encoded) else None
    new_session(request, response, db, user.id, expected_password_hash=encoded,
                expected_username=data.username, replacement_hash=replacement)
    return {"user": public_user(user)}


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, user: User = Depends(require_user), db: Session = Depends(get_db)):
    session = read_session(request, db)
    if session:
        db.delete(session)
        db.commit()
    response.delete_cookie(cookie_name(request), path="/", secure=request.app.state.settings.cookie_secure,
                           httponly=True, samesite="lax")
