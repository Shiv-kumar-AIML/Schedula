from fastapi.testclient import TestClient

from app.main import app

# No `with`: the lifespan (DB pool) is not started — these routes don't need it.
client = TestClient(app)


def test_health_is_public():
    assert client.get("/health").json() == {"status": "ok", "service": "skedula-ai-service"}


def test_internal_routes_need_the_key():
    assert client.get("/internal/ping").status_code == 401
    assert client.get("/internal/ping", headers={"X-Internal-Service-Key": "wrong"}).status_code == 401


def test_internal_ping_with_key(gateway_headers):
    assert client.get("/internal/ping", headers=gateway_headers).status_code == 200


def test_conversations_require_an_acting_identity(gateway_headers):
    only_key = {"X-Internal-Service-Key": gateway_headers["X-Internal-Service-Key"]}
    assert client.get("/internal/conversations", headers=only_key).status_code == 403


def test_conversations_reject_a_malformed_identity(gateway_headers):
    headers = {**gateway_headers, "X-Organization-Id": "../../other"}
    assert client.get("/internal/conversations", headers=headers).status_code == 403


def test_conversations_reject_a_wrong_key_before_anything_else(gateway_headers):
    headers = {**gateway_headers, "X-Internal-Service-Key": "nope"}
    assert client.get("/internal/conversations", headers=headers).status_code == 401
