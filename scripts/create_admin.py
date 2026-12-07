"""Explicit local administrator creation; no public API can grant this role."""
import argparse
from getpass import getpass
import os

from sqlalchemy import select

from database import engine, initialize_database, SessionLocal
from models import User
from routers.auth import AccountInput
from services.auth import password_hasher


def create_admin(db, username, display_name, password, confirmation):
    data = AccountInput(username=username, display_name=display_name, password=password, password_confirm=confirmation)
    if db.scalar(select(User).where(User.username == data.username)):
        raise ValueError("이미 사용 중인 아이디입니다. 기존 계정은 자동 승격하지 않습니다.")
    user = User(username=data.username, display_name=data.display_name,
                password_hash=password_hasher.hash(data.password), role="admin")
    db.add(user)
    db.commit()
    return user


def main():
    parser = argparse.ArgumentParser(description="캠퍼스 찾음 관리자 생성")
    parser.add_argument("--username", required=True)
    parser.add_argument("--display-name", required=True)
    args = parser.parse_args()
    password = os.getenv("ADMIN_PASSWORD") or getpass("관리자 비밀번호 (10~128자): ")
    confirm = password if os.getenv("ADMIN_PASSWORD") else getpass("비밀번호 확인: ")
    initialize_database(engine)
    try:
        with SessionLocal() as db:
            create_admin(db, args.username, args.display_name, password, confirm)
    except Exception:
        # Pydantic exceptions may include the password input: never print them.
        raise SystemExit("생성 실패: 아이디 중복 또는 입력 형식(아이디 4~32자, 이름 1~50자, 비밀번호 10~128자)을 확인하세요.") from None
    print("관리자를 생성했습니다.")


if __name__ == "__main__":
    main()
