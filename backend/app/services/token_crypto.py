"""Authenticated token encryption for GitHub credentials (Fernet / MultiFernet)."""

from __future__ import annotations

from cryptography.fernet import Fernet, InvalidToken, MultiFernet


class MissingEncryptionKeyError(ValueError):
    """Raised when GITHUB_TOKEN_ENCRYPTION_KEY is missing or malformed."""


class TokenDecryptionError(ValueError):
    """Raised when an encrypted token cannot be decrypted or authenticated."""


class TokenCrypto:
    """Authenticated symmetric encryption with key-rotation support."""

    def __init__(self, key_material: str | None) -> None:
        if not key_material or not key_material.strip():
            raise MissingEncryptionKeyError(
                "GITHUB_TOKEN_ENCRYPTION_KEY is required for GitHub token encryption."
            )
        raw_keys = [k.strip() for k in key_material.split(",") if k.strip()]
        if not raw_keys:
            raise MissingEncryptionKeyError("GITHUB_TOKEN_ENCRYPTION_KEY cannot be empty.")
        try:
            fernets = [Fernet(k.encode("ascii")) for k in raw_keys]
        except Exception as exc:
            raise MissingEncryptionKeyError(
                "GITHUB_TOKEN_ENCRYPTION_KEY contains an invalid Fernet key."
            ) from exc
        self._cipher = MultiFernet(fernets)

    @staticmethod
    def generate_key() -> str:
        """Generate a new URL-safe base64 32-byte Fernet key."""
        return Fernet.generate_key().decode("ascii")

    def encrypt(self, plaintext: str) -> str:
        """Encrypt a non-empty token string and return ASCII ciphertext."""
        if not plaintext:
            raise ValueError("Cannot encrypt an empty token.")
        return self._cipher.encrypt(plaintext.encode("utf-8")).decode("ascii")

    def decrypt(self, ciphertext: str) -> str:
        """Decrypt and authenticate ciphertext; raise TokenDecryptionError on failure."""
        if not ciphertext:
            raise TokenDecryptionError("Encrypted token payload is empty.")
        try:
            return self._cipher.decrypt(ciphertext.encode("ascii")).decode("utf-8")
        except InvalidToken as exc:
            raise TokenDecryptionError(
                "Failed to decrypt stored token (invalid key or corrupted ciphertext)."
            ) from exc

    def rotate(self, ciphertext: str) -> str:
        """Re-encrypt ciphertext under the primary (newest) key."""
        try:
            return self._cipher.rotate(ciphertext.encode("ascii")).decode("ascii")
        except InvalidToken as exc:
            raise TokenDecryptionError("Cannot rotate invalid encrypted token.") from exc
