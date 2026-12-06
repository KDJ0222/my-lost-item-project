from io import BytesIO

from fastapi.testclient import TestClient
from PIL import Image
import pytest
from sqlalchemy import create_engine

from main import create_app


@pytest.fixture
def anon_client(tmp_path):
    engine = create_engine(
        f"sqlite:///{(tmp_path / 'test.db').as_posix()}",
        connect_args={"check_same_thread": False},
    )
    app = create_app(db_engine=engine, static_dir=tmp_path / "static")
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client


def account_headers(client, username="owner", role="user"):
    """Create a real DB account and log in through the session/CSRF API."""
    from fastapi.testclient import TestClient
    from sqlalchemy import select
    from models import User
    from services.auth import password_hasher
    with client.app.state.session_factory() as db:
        user = db.scalar(select(User).where(User.username == username))
        if not user:
            db.add(User(username=username, display_name="테스트 사용자", role=role,
                        password_hash=password_hasher.hash("test-password-123")))
            db.commit()
    actor = TestClient(client.app, base_url=str(client.base_url))
    csrf = actor.get("/api/auth/csrf").json()["csrf_token"]
    response = actor.post("/api/auth/login", headers={"X-CSRF-Token": csrf},
                          json={"username": username, "password": "test-password-123"})
    assert response.status_code == 200, response.text
    csrf = actor.get("/api/auth/csrf").json()["csrf_token"]
    return {"Cookie": "; ".join(f"{key}={value}" for key, value in actor.cookies.items()), "X-CSRF-Token": csrf}


@pytest.fixture
def OWNER(anon_client):
    return account_headers(anon_client)


@pytest.fixture
def CLAIMANT(anon_client):
    return account_headers(anon_client, "claimant")


@pytest.fixture
def OTHER(anon_client):
    return account_headers(anon_client, "other")


@pytest.fixture
def client(anon_client, OWNER):
    # Existing functional tests now exercise actual authenticated requests.
    anon_client.headers.update(OWNER)
    return anon_client


@pytest.fixture
def png():
    output = BytesIO()
    Image.new("RGB", (16, 16), "blue").save(output, format="PNG")
    return output.getvalue()


@pytest.fixture
def payload():
    return {
        "title": "검정 지갑", "category": "지갑", "location": "중앙도서관",
        "author": "테스트 사용자", "contact": "test@example.com",
        "latitude":37.4962342, "longitude":126.9585774,
        "keywords": ["가죽", "카드수납"], "report_type": "found",
    }
