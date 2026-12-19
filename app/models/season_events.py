"""Keep the season index in step with ORM writes.

After every flush, collect the spots whose climatology or season inputs
(editorial, variant_conditions, facing) changed. Just before the commit,
rebuild their ``spot_season_index`` rows in the same transaction. A rebuild
error never fails the commit: the rows stay stale, readers fall back to the
histograms, and the scheduled ``scripts.rebuild_season_index`` repairs them.
Raw-SQL writes are not seen here; the scheduled rebuild covers them as well.
"""

from __future__ import annotations

from sqlalchemy import event, inspect
from sqlalchemy.orm import Session

_DIRTY = "season_index_dirty"
_INPUTS = ("editorial", "variant_conditions", "facing")


def _changed(obj, names) -> bool:
    state = inspect(obj)
    return any(state.attrs[name].history.has_changes() for name in names)


@event.listens_for(Session, "after_flush")
def _collect(session: Session, _flush_context) -> None:
    from app.models.spot import Spot
    from app.models.spot_climatology import SpotClimatology

    # Cached index lookups may predate this flush's edits.
    session.info.pop("season_index_reader", None)
    dirty: set = session.info.setdefault(_DIRTY, set())
    for obj in session.new:
        if isinstance(obj, SpotClimatology):
            dirty.add(obj.spot_id)
    for obj in session.dirty:
        if isinstance(obj, SpotClimatology) and _changed(obj, ("data",)):
            dirty.add(obj.spot_id)
        elif isinstance(obj, Spot) and _changed(obj, _INPUTS):
            dirty.add(obj.id)
    for obj in session.deleted:
        if isinstance(obj, SpotClimatology):
            dirty.add(obj.spot_id)
    if not dirty:
        session.info.pop(_DIRTY, None)


@event.listens_for(Session, "before_commit")
def _rebuild(session: Session) -> None:
    # before_commit runs before the commit's own flush; flush now so pending
    # objects are collected too.
    if session.in_nested_transaction():
        return  # The outer commit rebuilds after all successful savepoints.
    if session.new or session.dirty or session.deleted:
        session.flush()
    dirty = session.info.pop(_DIRTY, None)
    if not dirty:
        return
    from app.config import get_settings

    if not get_settings().season_index_auto_rebuild:
        return
    from app.models.spot import Spot
    from app.scoring.season_index import rebuild_spot_safely

    for spot_id in sorted(dirty, key=str):
        spot = session.get(Spot, spot_id)
        if spot is not None:
            rebuild_spot_safely(session, spot)
    # The rebuild's own flushes touch no Spot/SpotClimatology rows.
    session.info.pop(_DIRTY, None)


@event.listens_for(Session, "after_transaction_create")
def _remember_savepoint(session: Session, transaction) -> None:
    if transaction.nested:
        transaction._season_dirty_before = set(session.info.get(_DIRTY, ()))


@event.listens_for(Session, "after_soft_rollback")
def _forget(session: Session, transaction) -> None:
    session.info.pop("season_index_reader", None)
    if transaction.nested:
        session.info[_DIRTY] = transaction._season_dirty_before
    elif transaction.parent is None:
        session.info.pop(_DIRTY, None)


@event.listens_for(Session, "after_transaction_end")
def _end_reader(session: Session, transaction) -> None:
    if transaction.parent is None:
        session.info.pop("season_index_reader", None)
        session.info.pop(_DIRTY, None)
