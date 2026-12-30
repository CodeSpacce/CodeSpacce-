"""Regression tests for A5.1.2 security headers and HTML email escaping."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.database.config import Settings, get_settings
from app.main import app
from app.services.email_service import (
    build_password_reset_message,
    build_registration_otp_message,
)


def _assert_base_security_headers(headers) -> None:
    assert headers.get("x-content-type-options") == "nosniff"
    assert headers.get("x-frame-options") == "DENY"
    assert headers.get("referrer-policy") == "strict-origin-when-cross-origin"
    assert (
        headers.get("permissions-policy")
        == "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
    )


def test_security_headers_on_success_and_error_responses() -> None:
    app.dependency_overrides.clear()
    with TestClient(app) as client:
        ok_res = client.get("/health")
        assert ok_res.status_code == 200
        _assert_base_security_headers(ok_res.headers)
        assert "strict-transport-security" not in ok_res.headers

        not_found_res = client.get("/definitely-missing-endpoint")
        assert not_found_res.status_code == 404
        _assert_base_security_headers(not_found_res.headers)

        unauth_res = client.get("/projects")
        assert unauth_res.status_code == 401
        _assert_base_security_headers(unauth_res.headers)

        bad_cl_res = client.post(
            "/projects",
            headers={"Content-Length": "invalid"},
            content=b"{}",
        )
        assert bad_cl_res.status_code == 400
        _assert_base_security_headers(bad_cl_res.headers)


def test_hsts_requires_https_or_trusted_proxy_headers() -> None:
    app.dependency_overrides.clear()
    try:
        # 1. Untrusted X-Forwarded-Proto: https must be ignored over HTTP
        with TestClient(app, base_url="http://testserver") as client:
            spoofed_res = client.get(
                "/health",
                headers={"X-Forwarded-Proto": "https"},
            )
            assert spoofed_res.status_code == 200
            _assert_base_security_headers(spoofed_res.headers)
            assert "strict-transport-security" not in spoofed_res.headers

        # 2. Direct HTTPS connection emits HSTS
        with TestClient(app, base_url="https://testserver") as https_client:
            https_res = https_client.get("/health")
            assert https_res.status_code == 200
            _assert_base_security_headers(https_res.headers)
            assert (
                https_res.headers.get("strict-transport-security")
                == "max-age=31536000; includeSubDomains"
            )

        # 3. Trusted proxy X-Forwarded-Proto: https emits HSTS
        app.dependency_overrides[get_settings] = lambda: Settings(
            _env_file=None,
            postgres_password="local_dev_password",
            trust_proxy_headers=True,
        )
        with TestClient(app, base_url="http://testserver") as trusted_client:
            proxied_res = trusted_client.get(
                "/health",
                headers={"X-Forwarded-Proto": "http, https"},
            )
            assert proxied_res.status_code == 200
            _assert_base_security_headers(proxied_res.headers)
            assert (
                proxied_res.headers.get("strict-transport-security")
                == "max-age=31536000; includeSubDomains"
            )

            plain_res = trusted_client.get(
                "/health",
                headers={"X-Forwarded-Proto": "http"},
            )
            assert "strict-transport-security" not in plain_res.headers
    finally:
        app.dependency_overrides.clear()


def test_security_headers_preserve_cors_behavior() -> None:
    app.dependency_overrides.clear()
    with TestClient(app) as client:
        preflight = client.options(
            "/projects",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers.get("access-control-allow-origin") == "http://localhost:5173"
        assert preflight.headers.get("access-control-allow-credentials") == "true"
        _assert_base_security_headers(preflight.headers)

        cors_res = client.get(
            "/health",
            headers={"Origin": "http://localhost:5173"},
        )
        assert cors_res.status_code == 200
        assert cors_res.headers.get("access-control-allow-origin") == "http://localhost:5173"
        _assert_base_security_headers(cors_res.headers)


def _extract_email_parts(message) -> tuple[str, str]:
    plain = message.get_body(preferencelist=("plain",)).get_content()
    html_part = message.get_body(preferencelist=("html",)).get_content()
    return plain, html_part


def test_email_templates_escape_html_injection_and_preserve_structure() -> None:
    malicious_name = '<script>alert(1)</script><img src=x onerror="alert(2)">'
    malicious_url = 'https://example.com/reset?token=abc" onclick="alert(3)'

    reset_msg = build_password_reset_message(
        to_email="user@example.com",
        from_email="noreply@codespacce.dev",
        user_name=malicious_name,
        reset_url=malicious_url,
        expires_in_minutes=30,
    )
    reset_plain, reset_html = _extract_email_parts(reset_msg)
    assert malicious_name in reset_plain
    assert "<script>" not in reset_html
    assert "<img " not in reset_html
    assert 'onclick="alert(3)' not in reset_html
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in reset_html
    assert "&quot;" in reset_html
    assert "<html><body><p>Hi " in reset_html
    assert ">Reset Password</a>" in reset_html

    otp_msg = build_registration_otp_message(
        to_email="user@example.com",
        from_email="noreply@codespacce.dev",
        user_name=malicious_name,
        otp_code='1234<svg onload="alert(4)">',
        expires_in_minutes=10,
    )
    otp_plain, otp_html = _extract_email_parts(otp_msg)
    assert malicious_name in otp_plain
    assert "<script>" not in otp_html
    assert "<svg " not in otp_html
    assert "&lt;svg onload=&quot;alert(4)&quot;&gt;" in otp_html
    assert "<html><body><p>Hi " in otp_html
    assert "font-size:24px;font-weight:bold;letter-spacing:6px;" in otp_html


def test_email_templates_preserve_normal_unicode_and_empty_names() -> None:
    unicode_name = "José García 🚀"
    reset_msg = build_password_reset_message(
        to_email="jose@example.com",
        from_email="noreply@codespacce.dev",
        user_name=unicode_name,
        reset_url="https://codespacce.dev/reset?token=xyz",
        expires_in_minutes=30,
    )
    reset_plain, reset_html = _extract_email_parts(reset_msg)
    assert f"Hi {unicode_name}," in reset_plain
    assert f"<p>Hi {unicode_name},</p>" in reset_html
    assert '<a href="https://codespacce.dev/reset?token=xyz">Reset Password</a>' in reset_html

    empty_otp = build_registration_otp_message(
        to_email="anon@example.com",
        from_email="noreply@codespacce.dev",
        user_name="   ",
        otp_code="4829",
        expires_in_minutes=10,
    )
    empty_plain, empty_html = _extract_email_parts(empty_otp)
    assert empty_plain.startswith("Hello,")
    assert "<html><body><p>Hello,</p>" in empty_html
    assert ">4829</p>" in empty_html
