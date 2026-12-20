"""Unit tests for TokenCrypto authenticated encryption and key rotation."""

from __future__ import annotations

import pytest

from app.integrations.backend_contracts import GitHubConnectionDTO
from app.services.token_crypto import (
    MissingEncryptionKeyError,
    TokenCrypto,
    TokenDecryptionError,
)


def test_token_crypto_encrypt_decrypt_roundtrip() -> None:
    key = TokenCrypto.generate_key()
    crypto = TokenCrypto(key)
    secret = "gho_example_secret_token_value"
    ciphertext = crypto.encrypt(secret)
    assert ciphertext != secret
    assert crypto.decrypt(ciphertext) == secret


def test_token_crypto_key_rotation_and_failures() -> None:
    old_key = TokenCrypto.generate_key()
    new_key = TokenCrypto.generate_key()

    old_crypto = TokenCrypto(old_key)
    old_cipher = old_crypto.encrypt("gho_rotate_me")

    # Wrong single key fails
    with pytest.raises(TokenDecryptionError):
        TokenCrypto(new_key).decrypt(old_cipher)

    # Multi-key rotation succeeds
    rotated_crypto = TokenCrypto(f"{new_key},{old_key}")
    assert rotated_crypto.decrypt(old_cipher) == "gho_rotate_me"
    new_cipher = rotated_crypto.rotate(old_cipher)
    assert TokenCrypto(new_key).decrypt(new_cipher) == "gho_rotate_me"

    with pytest.raises(MissingEncryptionKeyError):
        TokenCrypto(None)
    with pytest.raises(MissingEncryptionKeyError):
        TokenCrypto("not-a-valid-fernet-key")


def test_github_connection_repr_redacts_encrypted_token() -> None:
    from datetime import UTC, datetime

    now = datetime.now(UTC)
    dto = GitHubConnectionDTO(
        id=1,
        user_id=2,
        github_user_id=99,
        github_login="octocat",
        access_token_encrypted="gAAAAABsupersecretciphertext",
        scopes=["read:user"],
        connected_at=now,
        updated_at=now,
    )
    rendered = repr(dto)
    assert "supersecretciphertext" not in rendered
    assert "[REDACTED]" in rendered
