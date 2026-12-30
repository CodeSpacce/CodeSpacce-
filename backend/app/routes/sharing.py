"""FastAPI router for project collaborator invitations and share links."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status

from app.integrations.backend_contracts import (
    UserDTO,
    WorkspaceStoreProtocol,
    get_authenticated_user,
    get_workspace_store,
)
from app.schemas.sharing import (
    MemberInviteRequest,
    MemberRoleUpdateRequest,
    ProjectMemberResponse,
    ShareLinkCreatedResponse,
    ShareLinkCreateRequest,
    ShareLinkRedeemRequest,
    ShareLinkRedeemResponse,
    ShareLinkResponse,
)
from app.services import sharing_service
from app.services.rate_limiter import AUTH_RATE_LIMITER

router = APIRouter(tags=["sharing"])


def _member_to_response(member) -> ProjectMemberResponse:
    return ProjectMemberResponse(
        id=member.id,
        project_id=member.project_id,
        user_id=member.user_id,
        role=member.role,
        user_email=member.user_email,
        user_name=member.user_name,
        invited_by=member.invited_by,
        created_at=member.created_at,
    )


@router.post(
    "/projects/{project_id}/members",
    response_model=ProjectMemberResponse,
    status_code=status.HTTP_201_CREATED,
)
def invite_project_member(
    project_id: int,
    payload: MemberInviteRequest,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
) -> ProjectMemberResponse:
    member = sharing_service.invite_member(
        store,
        project_id=project_id,
        actor_user_id=current_user.id,
        target_email=payload.email,
        role=payload.role,
    )
    return _member_to_response(member)


@router.get("/projects/{project_id}/members", response_model=list[ProjectMemberResponse])
def list_project_members(
    project_id: int,
    response: Response,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    limit: int | None = Query(default=None, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> list[ProjectMemberResponse]:
    members, total = sharing_service.list_members_paginated(
        store,
        project_id=project_id,
        actor_user_id=current_user.id,
        limit=limit,
        offset=offset,
    )
    if total is not None:
        response.headers["X-Total-Count"] = str(total)
    return [_member_to_response(m) for m in members]


@router.patch("/projects/{project_id}/members/{user_id}", response_model=ProjectMemberResponse)
def update_project_member_role(
    project_id: int,
    user_id: int,
    payload: MemberRoleUpdateRequest,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
) -> ProjectMemberResponse:
    member = sharing_service.update_member_role(
        store,
        project_id=project_id,
        actor_user_id=current_user.id,
        target_user_id=user_id,
        new_role=payload.role,
    )
    return _member_to_response(member)


@router.delete("/projects/{project_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_project_member(
    project_id: int,
    user_id: int,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
) -> Response:
    sharing_service.remove_member(
        store,
        project_id=project_id,
        actor_user_id=current_user.id,
        target_user_id=user_id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/projects/{project_id}/share-links",
    response_model=ShareLinkCreatedResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_project_share_link(
    project_id: int,
    payload: ShareLinkCreateRequest,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
) -> ShareLinkCreatedResponse:
    link, raw_token = sharing_service.create_share_link(
        store,
        project_id=project_id,
        actor_user_id=current_user.id,
        permission=payload.permission,
        expires_in_hours=payload.expires_in_hours,
        single_use=payload.single_use,
    )
    return ShareLinkCreatedResponse(
        id=link.id,
        project_id=link.project_id,
        permission=link.permission,
        expires_at=link.expires_at,
        revoked_at=link.revoked_at,
        single_use=link.single_use,
        redeemed_at=link.redeemed_at,
        created_by=link.created_by,
        created_at=link.created_at,
        share_token=raw_token,
    )


@router.get("/projects/{project_id}/share-links", response_model=list[ShareLinkResponse])
def list_project_share_links(
    project_id: int,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
) -> list[ShareLinkResponse]:
    links = sharing_service.list_share_links(
        store,
        project_id=project_id,
        actor_user_id=current_user.id,
    )
    return [
        ShareLinkResponse(
            id=link.id,
            project_id=link.project_id,
            permission=link.permission,
            expires_at=link.expires_at,
            revoked_at=link.revoked_at,
            single_use=link.single_use,
            redeemed_at=link.redeemed_at,
            created_by=link.created_by,
            created_at=link.created_at,
        )
        for link in links
    ]


@router.delete("/projects/{project_id}/share-links/{link_id}", response_model=ShareLinkResponse)
def revoke_project_share_link(
    project_id: int,
    link_id: int,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
) -> ShareLinkResponse:
    link = sharing_service.revoke_share_link(
        store,
        project_id=project_id,
        link_id=link_id,
        actor_user_id=current_user.id,
    )
    return ShareLinkResponse(
        id=link.id,
        project_id=link.project_id,
        permission=link.permission,
        expires_at=link.expires_at,
        revoked_at=link.revoked_at,
        single_use=link.single_use,
        redeemed_at=link.redeemed_at,
        created_by=link.created_by,
        created_at=link.created_at,
    )


@router.post("/share-links/redeem", response_model=ShareLinkRedeemResponse)
def redeem_project_share_link(
    payload: ShareLinkRedeemRequest,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
) -> ShareLinkRedeemResponse:
    AUTH_RATE_LIMITER.check_rate_limit(
        f"sharing:redeem:user:{current_user.id}",
        max_requests=15,
        window_seconds=60,
        detail="Too many share-link redemption attempts. Please try again later.",
    )
    project_id, role, joined = sharing_service.redeem_share_link(
        store,
        raw_token=payload.token,
        user_id=current_user.id,
    )
    return ShareLinkRedeemResponse(project_id=project_id, role=role, joined=joined)
