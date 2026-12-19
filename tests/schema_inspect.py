"""Inspector for migration tests that walk revisions across migration 0107.

Before 0107 the research and ops tables live in ``public``; from 0107 on in
their own schema. This wrapper finds a table wherever the current revision
keeps it, so down-and-up tests stay schema-agnostic.
"""

from __future__ import annotations

from sqlalchemy import inspect as sa_inspect

from app.db.base import schema_of

_PER_TABLE = (
    "get_columns",
    "get_indexes",
    "get_unique_constraints",
    "get_foreign_keys",
    "get_check_constraints",
    "get_pk_constraint",
)


class AppInspector:
    def __init__(self, bind):
        self._inspector = sa_inspect(bind)

    def _schema(self, table: str) -> str | None:
        home = schema_of(table)
        if home and self._inspector.has_table(table, schema=home):
            return home
        return None

    def has_table(self, table: str, schema: str | None = None) -> bool:
        if schema is not None:
            return self._inspector.has_table(table, schema=schema)
        return self._inspector.has_table(table) or self._schema(table) is not None

    def get_table_names(self, schema: str | None = None) -> list[str]:
        if schema is not None:
            return self._inspector.get_table_names(schema=schema)
        names = set(self._inspector.get_table_names())
        for extra in ("research", "ops"):
            if extra in self._inspector.get_schema_names():
                names.update(self._inspector.get_table_names(schema=extra))
        return sorted(names)

    def __getattr__(self, name):
        method = getattr(self._inspector, name)
        if name not in _PER_TABLE:
            return method

        def per_table(table, schema=None, **kwargs):
            return method(table, schema=schema or self._schema(table), **kwargs)

        return per_table


def inspect(bind):
    return AppInspector(bind)


def qualified(connection, table: str) -> str:
    """Return ``schema.table`` for raw SQL at whatever revision is current."""
    schema = AppInspector(connection)._schema(table)
    return f"{schema}.{table}" if schema else table
