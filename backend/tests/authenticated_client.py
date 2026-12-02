"""A fixed verified identity for API business-logic tests, not auth-boundary tests."""

from unittest.mock import patch

from fastapi.testclient import TestClient

from app.auth import AuthenticatedUser, require_user


class AuthenticatedTestClient(TestClient):
    def request(self, *args, **kwargs):
        user = AuthenticatedUser(
            id="b6bc8d63-ce1a-4bb4-80d8-a00ee5d7da01",
            role="authenticated",
            aud="authenticated",
        )
        with patch.dict(self.app.dependency_overrides, {require_user: lambda: user}):
            return super().request(*args, **kwargs)
