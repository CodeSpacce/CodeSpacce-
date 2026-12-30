"""Regression test for Alembic revision 9e4b2c18a7f1 legacy user backfill (BUG-0018)."""

from __future__ import annotations

import importlib.util
from pathlib import Path
import sqlite3
from unittest.mock import MagicMock

import pytest


def test_migration_9e4b2c18a7f1_backfills_legacy_null_credentials_before_set_not_null(
    monkeypatch,
) -> None:
    mig_path = (
        Path(__file__).resolve().parents[1]
        / "alembic"
        / "versions"
        / "9e4b2c18a7f1_add_auth_provider_and_email_otp.py"
    )
    spec = importlib.util.spec_from_file_location("mig_9e4b2c18a7f1", mig_path)
    assert spec is not None and spec.loader is not None
    mig = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mig)

    conn = sqlite3.connect(":memory:")
    conn.execute(
        """
        CREATE TABLE users (
            id INTEGER PRIMARY KEY,
            email TEXT NOT NULL,
            google_id TEXT,
            password_hash TEXT,
            auth_provider TEXT,
            email_verified INTEGER
        )
        """
    )
    conn.execute(
        "INSERT INTO users (id, email, google_id, password_hash) VALUES "
        "(1, 'g@example.com', 'gid-1', 'oldhash'), "
        "(2, 'e@example.com', NULL, 'hash-2'), "
        "(3, 'legacy@example.com', NULL, NULL)"
    )

    def _fake_execute(sql_expr, *args, **kwargs):
        sql = str(sql_expr)
        conn.execute(sql)

    def _fake_alter_column(table_name: str, column_name: str, **kwargs):
        if table_name == "users" and kwargs.get("nullable") is False:
            null_count = conn.execute(
                f"SELECT COUNT(*) FROM users WHERE {column_name} IS NULL"
            ).fetchone()[0]
            assert null_count == 0, (
                f"Column {column_name} still contains {null_count} NULL row(s) before SET NOT NULL"
            )

    fake_op = MagicMock()
    fake_op.execute.side_effect = _fake_execute
    fake_op.alter_column.side_effect = _fake_alter_column
    monkeypatch.setattr(mig, "op", fake_op)

    mig.upgrade()

    rows = conn.execute(
        "SELECT id, auth_provider, email_verified, password_hash FROM users ORDER BY id"
    ).fetchall()
    assert rows == [
        (1, "google", 1, None),
        (2, "email", 1, "hash-2"),
        (3, "email", 0, None),
    ]
