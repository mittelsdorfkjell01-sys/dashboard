"""Admin team, activity, and board endpoints.

Mounted under ``admin.router``, which supplies the admin prefix and role guard.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.admin import team as admin_team
from app.auth.deps import Principal, current_user, get_actor
from app.db.session import get_db

router = APIRouter()


class TeamNoteIn(BaseModel):
    body: str
    priority: str | None = None


class TeamNotePatch(BaseModel):
    body: str | None = None
    priority: str | None = None


@router.get("/team-notes")
def list_team_notes(db: Session = Depends(get_db)) -> list[dict]:
    return admin_team.list_notes(db)


@router.post("/team-notes", status_code=201)
def create_team_note(
    body: TeamNoteIn,
    db: Session = Depends(get_db),
    actor: str = Depends(get_actor),
) -> dict:
    try:
        note = admin_team.create_note(
            db, author=actor, body=body.body, priority=body.priority
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    return admin_team.note_view(note)


@router.patch("/team-notes/{note_id}")
def update_team_note(
    note_id: uuid.UUID,
    body: TeamNotePatch,
    db: Session = Depends(get_db),
) -> dict:
    try:
        note = admin_team.update_note(
            db, note_id, body=body.body, priority=body.priority
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    if note is None:
        raise HTTPException(status_code=404, detail="Notiz nicht gefunden.")
    return admin_team.note_view(note)


@router.delete("/team-notes/{note_id}", status_code=204)
def delete_team_note(note_id: uuid.UUID, db: Session = Depends(get_db)) -> Response:
    if not admin_team.delete_note(db, note_id):
        raise HTTPException(status_code=404, detail="Notiz nicht gefunden.")
    return Response(status_code=204)


@router.get("/activity")
def activity(
    db: Session = Depends(get_db), q: str | None = Query(default=None)
) -> list[dict]:
    """Recent real changes (spot + moderation audits), newest first."""
    return admin_team.activity(db, q=q)


class TaskIn(BaseModel):
    title: str
    body: str | None = None


class TaskPatch(BaseModel):
    status: str | None = None
    title: str | None = None
    body: str | None = None


@router.get("/board/tasks")
def list_board_tasks(db: Session = Depends(get_db)) -> list[dict]:
    return admin_team.list_tasks(db)


@router.post("/board/tasks", status_code=201)
def create_board_task(
    body: TaskIn,
    db: Session = Depends(get_db),
    principal: Principal = Depends(current_user),
) -> dict:
    try:
        task = admin_team.create_task(
            db,
            title=body.title,
            body=body.body,
            author=principal.email,
            author_user_id=principal.user_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    return admin_team.task_view(db, task)


@router.patch("/board/tasks/{task_id}")
def update_board_task(
    task_id: uuid.UUID, body: TaskPatch, db: Session = Depends(get_db)
) -> dict:
    try:
        task = admin_team.update_task(
            db, task_id, status=body.status, title=body.title, body=body.body
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    if task is None:
        raise HTTPException(status_code=404, detail="Aufgabe nicht gefunden.")
    return admin_team.task_view(db, task)


@router.delete("/board/tasks/{task_id}", status_code=204)
def delete_board_task(task_id: uuid.UUID, db: Session = Depends(get_db)) -> Response:
    if not admin_team.delete_task(db, task_id):
        raise HTTPException(status_code=404, detail="Aufgabe nicht gefunden.")
    return Response(status_code=204)
