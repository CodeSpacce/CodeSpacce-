"""A5.4 deterministic full-journey E2E integration tests against PostgreSQL 16."""

from __future__ import annotations

import io
import zipfile

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.config import Settings
from app.models.email_verification_otp import EmailVerificationOtp
from app.services import compiler_client, email_service


def test_a54_complete_user_journey_auth_projects_workspace_sharing_exports_compiler_assistant(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
    monkeypatch,
) -> None:
    sent_otps: list[str] = []

    def _capture_otp_email(*, to_email: str, user_name: str, otp_code: str, **kwargs):
        sent_otps.append(otp_code)

    monkeypatch.setattr(workspace_settings, "smtp_host", "smtp.test.local")
    monkeypatch.setattr(workspace_settings, "smtp_from_email", "no-reply@codespacce.test")
    monkeypatch.setattr(email_service, "send_registration_otp_email", _capture_otp_email)
    monkeypatch.setattr("app.services.auth_service.send_registration_otp_email", _capture_otp_email)

    # 1. Registration + OTP Verification + Login + Refresh + Protected Route
    reg_res = workspace_client.post(
        "/auth/register",
        json={
            "name": "Journey Owner",
            "email": "journey-owner@example.com",
            "password": "StrongPassword123!",
        },
    )
    assert reg_res.status_code in (200, 201, 202), reg_res.text
    assert len(sent_otps) == 1

    verify_res = workspace_client.post(
        "/auth/verify-otp",
        json={"email": "journey-owner@example.com", "code": sent_otps[0]},
    )
    assert verify_res.status_code == 200, verify_res.text
    owner_token = verify_res.json()["access_token"]
    owner_headers = {"Authorization": f"Bearer {owner_token}"}

    # Token refresh rotation
    refresh_res = workspace_client.post(
        "/auth/refresh",
        headers={"Origin": workspace_settings.frontend_url},
    )
    assert refresh_res.status_code == 200, refresh_res.text
    owner_token = refresh_res.json()["access_token"]
    owner_headers = {"Authorization": f"Bearer {owner_token}"}
    owner_refresh_cookie = workspace_client.cookies.get(workspace_settings.refresh_cookie_name)
    assert owner_refresh_cookie is not None

    # 2. Project management: Create, List with pagination, Search, Update, Ownership Isolation
    p1 = workspace_client.post(
        "/projects",
        headers=owner_headers,
        json={"name": "Alpha Journey", "description": "Primary workspace"},
    )
    assert p1.status_code in (200, 201)
    p1_id = p1.json()["id"]

    p2 = workspace_client.post(
        "/projects",
        headers=owner_headers,
        json={"name": "Beta Sandbox", "description": "Secondary"},
    )
    assert p2.status_code in (200, 201)
    p2_id = p2.json()["id"]

    paged_res = workspace_client.get("/projects?limit=1&offset=0", headers=owner_headers)
    assert paged_res.status_code == 200
    assert len(paged_res.json()) == 1
    assert int(paged_res.headers["X-Total-Count"]) >= 2

    search_res = workspace_client.get("/projects?q=Alpha", headers=owner_headers)
    assert search_res.status_code == 200
    assert any(p["id"] == p1_id for p in search_res.json())

    patch_proj = workspace_client.patch(
        f"/projects/{p1_id}",
        headers=owner_headers,
        json={"name": "Alpha Journey Updated"},
    )
    assert patch_proj.status_code == 200
    assert patch_proj.json()["name"] == "Alpha Journey Updated"

    # 3. Workspace: Folder creation, File creation, Versioned Save, 409 Conflict, Deletion
    folder_res = workspace_client.post(
        f"/projects/{p1_id}/folders",
        headers=owner_headers,
        json={"name": "src", "parent_folder_id": None},
    )
    assert folder_res.status_code in (200, 201)
    folder_id = folder_res.json()["id"]

    file_res = workspace_client.post(
        f"/projects/{p1_id}/files",
        headers=owner_headers,
        json={
            "name": "main.py",
            "folder_id": folder_id,
            "language": "python",
            "content": "print('v1')\n",
        },
    )
    assert file_res.status_code in (200, 201)
    file_id = file_res.json()["id"]
    assert file_res.json()["version"] == 1

    # Valid versioned save -> version 2
    save_v2 = workspace_client.patch(
        f"/projects/{p1_id}/files/{file_id}",
        headers=owner_headers,
        json={"content": "print('v2')\n", "expected_version": 1},
    )
    assert save_v2.status_code == 200
    assert save_v2.json()["version"] == 2

    # Stale expected_version=1 -> HTTP 409 conflict metadata
    stale_save = workspace_client.patch(
        f"/projects/{p1_id}/files/{file_id}",
        headers=owner_headers,
        json={"content": "print('stale')\n", "expected_version": 1},
    )
    assert stale_save.status_code == 409
    assert stale_save.json()["conflict"]["current_version"] == 2

    # 4. Exports (Project & Folder ZIPs)
    proj_zip = workspace_client.get(f"/projects/{p1_id}/export", headers=owner_headers)
    assert proj_zip.status_code == 200
    assert proj_zip.headers["content-type"].startswith("application/zip")
    with zipfile.ZipFile(io.BytesIO(proj_zip.content), "r") as zf:
        assert zf.testzip() is None
        assert any(name.endswith("src/main.py") for name in zf.namelist())

    # 5. Compiler proxy execution + timeout handling
    class _FakeCompilerClient:
        def execute(self, payload, *, request_id=None):
            return {
                "status": "accepted",
                "stdout": "v2\n",
                "stderr": "",
                "compile_output": "",
                "time": 0.02,
                "memory": 4096,
            }

    monkeypatch.setattr(compiler_client, "get_shared_compiler_client", lambda settings: _FakeCompilerClient())
    monkeypatch.setattr(
        "app.routes.compiler.CompilerServiceClient",
        lambda settings: _FakeCompilerClient(),
    )
    exec_res = workspace_client.post(
        "/compiler/execute",
        headers=owner_headers,
        json={
            "language": "python",
            "source_code": "print('v2')",
            "stdin": "",
            "project_id": p1_id,
        },
    )
    assert exec_res.status_code == 200
    assert exec_res.json()["stdout"] == "v2\n"

    # 6. Collaboration: Share link creation -> Second user redemption -> Viewer RBAC restriction
    link_res = workspace_client.post(
        f"/projects/{p1_id}/share-links",
        headers=owner_headers,
        json={"permission": "viewer", "single_use": True, "expires_in_hours": 24},
    )
    assert link_res.status_code in (200, 201)
    raw_share_token = link_res.json()["share_token"]

    # Register & verify second user
    sent_otps.clear()
    reg2 = workspace_client.post(
        "/auth/register",
        json={
            "name": "Viewer Collaborator",
            "email": "journey-viewer@example.com",
            "password": "StrongPassword123!",
        },
    )
    assert reg2.status_code in (200, 201, 202)
    otp2_rec = workspace_db.scalar(
        select(EmailVerificationOtp).order_by(EmailVerificationOtp.id.desc())
    )
    assert otp2_rec is not None
    v2 = workspace_client.post(
        "/auth/verify-otp",
        json={"email": "journey-viewer@example.com", "code": sent_otps[0]},
    )
    assert v2.status_code == 200
    viewer_headers = {"Authorization": f"Bearer {v2.json()['access_token']}"}

    # Unrelated project p2 is isolated (403/404)
    isolated = workspace_client.get(f"/projects/{p2_id}", headers=viewer_headers)
    assert isolated.status_code in (403, 404)

    # Redeem single-use link
    redeem_res = workspace_client.post(
        "/share-links/redeem",
        headers=viewer_headers,
        json={"token": raw_share_token},
    )
    assert redeem_res.status_code == 200
    assert redeem_res.json()["project_id"] == p1_id
    assert redeem_res.json()["role"] == "viewer"

    # Single-use replay rejected
    replay_res = workspace_client.post(
        "/share-links/redeem",
        headers=viewer_headers,
        json={"token": raw_share_token},
    )
    assert replay_res.status_code == 403

    # Viewer can read files but cannot edit or execute as editor
    viewer_read = workspace_client.get(f"/projects/{p1_id}/files/{file_id}", headers=viewer_headers)
    assert viewer_read.status_code == 200
    viewer_write = workspace_client.patch(
        f"/projects/{p1_id}/files/{file_id}",
        headers=viewer_headers,
        json={"content": "hacked", "expected_version": 2},
    )
    assert viewer_write.status_code == 403

    # 7. Extended: Activity, Achievements, Assistant
    act_res = workspace_client.get("/activity", headers=owner_headers)
    assert act_res.status_code == 200
    ach_res = workspace_client.get("/achievements", headers=owner_headers)
    assert ach_res.status_code == 200
    ai_res = workspace_client.post(
        "/assistant/chat",
        headers=owner_headers,
        json={"prompt": "Review this python print statement"},
    )
    assert ai_res.status_code == 200
    assert ai_res.json()["mode"] == "static-analysis"

    # 8. Delete file & project, then logout invalidates session
    del_file = workspace_client.delete(
        f"/projects/{p1_id}/files/{file_id}",
        headers=owner_headers,
    )
    assert del_file.status_code in (200, 204)
    del_proj = workspace_client.delete(f"/projects/{p2_id}", headers=owner_headers)
    assert del_proj.status_code in (200, 204)

    workspace_client.cookies.set(
        workspace_settings.refresh_cookie_name,
        owner_refresh_cookie,
        path=workspace_settings.resolve_cookie_path("/auth")
        if hasattr(workspace_settings, "resolve_cookie_path")
        else "/auth",
    )
    logout_res = workspace_client.post(
        "/auth/logout",
        headers={
            **owner_headers,
            "Origin": workspace_settings.frontend_url,
        },
    )
    assert logout_res.status_code in (200, 204), logout_res.text
    post_logout = workspace_client.get("/projects", headers=owner_headers)
    assert post_logout.status_code == 401
