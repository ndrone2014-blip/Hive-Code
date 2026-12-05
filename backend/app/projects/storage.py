"""Controlled storage for project file contents.

Contents are addressed by an opaque random key, never by the user-chosen path,
so a malicious path can never escape the storage root.
"""

from __future__ import annotations

import os
import shutil
import uuid
from pathlib import Path

from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import FileBlob


class Storage:
    def read(self, db: Session, project_id: uuid.UUID, key: str) -> bytes:  # pragma: no cover - interface
        raise NotImplementedError

    def write(self, db: Session, project_id: uuid.UUID, data: bytes) -> str:  # returns new key
        raise NotImplementedError

    def delete(self, db: Session, project_id: uuid.UUID, key: str) -> None:
        raise NotImplementedError

    def delete_project(self, db: Session, project_id: uuid.UUID) -> None:
        raise NotImplementedError


class LocalStorage(Storage):
    def __init__(self, root: str) -> None:
        self.root = Path(root).resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _dir(self, project_id: uuid.UUID) -> Path:
        return self.root / str(uuid.UUID(str(project_id)))

    def _path(self, project_id: uuid.UUID, key: str) -> Path:
        if not key or not key.isalnum():
            raise ValueError("bad storage key")
        p = (self._dir(project_id) / key).resolve()
        if self.root not in p.parents:
            raise ValueError("storage path escape")
        return p

    def read(self, db, project_id, key):
        try:
            return self._path(project_id, key).read_bytes()
        except FileNotFoundError:
            return b""

    def write(self, db, project_id, data):
        key = uuid.uuid4().hex
        d = self._dir(project_id)
        d.mkdir(parents=True, exist_ok=True)
        tmp = d / f"{key}.tmp"
        tmp.write_bytes(data)
        os.replace(tmp, d / key)
        return key

    def delete(self, db, project_id, key):
        if key:
            try:
                self._path(project_id, key).unlink()
            except FileNotFoundError:
                pass

    def delete_project(self, db, project_id):
        shutil.rmtree(self._dir(project_id), ignore_errors=True)


class DatabaseStorage(Storage):
    def read(self, db, project_id, key):
        blob = db.get(FileBlob, key)
        if not blob or blob.project_id != project_id:
            return b""
        return blob.data

    def write(self, db, project_id, data):
        key = uuid.uuid4().hex
        db.add(FileBlob(key=key, project_id=project_id, data=data))
        return key

    def delete(self, db, project_id, key):
        if key:
            db.execute(delete(FileBlob).where(FileBlob.key == key, FileBlob.project_id == project_id))

    def delete_project(self, db, project_id):
        db.execute(delete(FileBlob).where(FileBlob.project_id == project_id))


_storage: Storage | None = None


def get_storage() -> Storage:
    global _storage
    if _storage is None:
        s = get_settings()
        _storage = DatabaseStorage() if s.storage_backend == "database" else LocalStorage(s.storage_dir)
    return _storage


def reset_storage() -> None:
    global _storage
    _storage = None
