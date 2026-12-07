"""Administrator management of regular accounts; passwords are reset, never read."""
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, StrictStr, field_validator, model_validator
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from database import get_db
from models import LoginSession, User
from services.auth import now, password_hasher, require_admin

router = APIRouter(prefix="/api/admin/users", tags=["admin"], dependencies=[Depends(require_admin)])


class AccountSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    username: str
    display_name: str
    role: str
    student_id: str | None


class AccountEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str = Field(pattern=r"^[a-zA-Z0-9_]{4,32}$")
    display_name: str = Field(min_length=1, max_length=50)
    student_id: StrictStr | None = Field(default=None, min_length=8, max_length=8, pattern=r"^[0-9]{8}$")

    @field_validator("username")
    @classmethod
    def normalize_username(cls, value):
        return value.lower()

    @field_validator("display_name")
    @classmethod
    def normalize_name(cls, value):
        if not value.strip():
            raise ValueError("표시 이름을 입력해 주세요.")
        return value.strip()


class AccountDelete(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm_username: StrictStr = Field(min_length=4, max_length=32)


class PasswordReset(AccountDelete):
    password: StrictStr = Field(min_length=10, max_length=128)
    password_confirm: StrictStr = Field(min_length=10, max_length=128)

    @model_validator(mode="after")
    def confirmation(self):
        if self.password != self.password_confirm:
            raise ValueError("비밀번호 확인이 일치하지 않습니다.")
        return self


def active_regular_user(db, user_id):
    user = db.get(User, user_id)
    if user is None or user.deleted_at is not None:
        raise HTTPException(404, "계정을 찾을 수 없습니다.")
    if user.role != "user":
        raise HTTPException(403, "이 화면에서는 일반 사용자 계정만 관리할 수 있습니다.")
    return user


@router.get("", response_model=list[AccountSummary])
def list_users(offset: int = Query(0, ge=0), limit: int = Query(20, ge=1, le=100),
               db: Session = Depends(get_db)):
    return db.scalars(select(User).where(User.role == "user", User.deleted_at.is_(None))
                      .order_by(User.id.desc()).offset(offset).limit(limit)).all()


@router.put("/{user_id}", response_model=AccountSummary)
def edit_user(user_id: int, data: AccountEdit, db: Session = Depends(get_db)):
    active_regular_user(db, user_id)
    try:
        changed = db.execute(update(User).where(User.id == user_id, User.role == "user", User.deleted_at.is_(None))
                             .values(**data.model_dump(exclude_unset=True)))
        if changed.rowcount != 1:
            raise HTTPException(404, "계정을 찾을 수 없습니다.")
        # Revoke every device so the next login uses the corrected identity.
        db.execute(delete(LoginSession).where(LoginSession.user_id == user_id))
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "이미 사용 중인 아이디 또는 학번입니다.") from None
    return db.get(User, user_id)


@router.delete("/{user_id}", status_code=204)
def delete_user(user_id: int, data: AccountDelete, db: Session = Depends(get_db)):
    user = active_regular_user(db, user_id)
    if data.confirm_username != user.username:
        raise HTTPException(409, "삭제할 계정의 아이디가 일치하지 않습니다. 목록을 다시 확인해 주세요.")
    changed = db.execute(update(User).where(User.id == user_id, User.role == "user", User.deleted_at.is_(None),
                                           User.username == data.confirm_username).values(deleted_at=now()))
    if changed.rowcount != 1:
        raise HTTPException(409, "계정 정보가 변경되었습니다. 목록을 다시 확인해 주세요.")
    db.execute(delete(LoginSession).where(LoginSession.user_id == user_id))
    # Logical deletion retains IDs, ownership and attempt quotas; identities cannot
    # be recycled through a new signup to inherit reports or reset verification limits.
    db.commit()


@router.post("/{user_id}/password", status_code=204)
def reset_password(user_id: int, data: PasswordReset, db: Session = Depends(get_db)):
    user = active_regular_user(db, user_id)
    if data.confirm_username != user.username:
        raise HTTPException(409, "대상 계정의 아이디가 일치하지 않습니다. 목록을 다시 확인해 주세요.")
    encoded = password_hasher.hash(data.password)
    changed = db.execute(update(User).where(User.id == user_id, User.role == "user", User.deleted_at.is_(None),
                                           User.username == data.confirm_username).values(password_hash=encoded))
    if changed.rowcount != 1:
        raise HTTPException(409, "계정 정보가 변경되었습니다. 목록을 다시 확인해 주세요.")
    db.execute(delete(LoginSession).where(LoginSession.user_id == user_id))
    db.commit()
