"""Gear for several sports with free-text products; named lists of saved spots.

`gear_items.sport` becomes the array `sports` (a foil can serve kite and wing;
protective gear belongs to no sport). Rows keep their sport.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0110_gear_sports_and_lists"
down_revision = "0109_remove_manual_trips"
branch_labels = None
depends_on = None

OLD_KINDS = (
    "kite", "board", "foil", "surfboard", "kiteboard", "bar", "harness",
    "wetsuit", "windsurf", "foil_component",
)
NEW_KINDS = OLD_KINDS + (
    "wing", "sail", "mast", "boom", "fin", "helmet", "vest", "shoes", "other",
)
BODY_KINDS = ("harness", "wetsuit", "helmet", "vest", "shoes", "other")


def _in(values: tuple[str, ...]) -> str:
    return ",".join(f"'{value}'" for value in values)


def upgrade() -> None:
    op.add_column("gear_items", sa.Column(
        "sports", postgresql.ARRAY(sa.String()), nullable=False,
        server_default=sa.text("'{}'::varchar[]"),
    ))
    op.execute("UPDATE gear_items SET sports = ARRAY[sport]::varchar[]")
    op.drop_index("ix_gear_items_profile_sport", table_name="gear_items")
    op.drop_constraint("ck_gear_items_sport", "gear_items", type_="check")
    op.drop_column("gear_items", "sport")
    op.add_column("gear_items", sa.Column("brand_text", sa.String(80)))
    op.add_column("gear_items", sa.Column("model_text", sa.String(120)))
    op.add_column("gear_items", sa.Column("size_text", sa.String(40)))
    op.add_column("gear_items", sa.Column("note", sa.String(500)))
    op.drop_constraint("ck_gear_items_kind", "gear_items", type_="check")
    op.create_check_constraint("ck_gear_items_kind", "gear_items", f"kind IN ({_in(NEW_KINDS)})")
    op.create_check_constraint(
        "ck_gear_items_sports", "gear_items",
        "sports <@ ARRAY['kitesurf','windsurf','wing','surf']::varchar[]",
    )
    op.create_check_constraint(
        "ck_gear_items_sports_required", "gear_items",
        f"cardinality(sports) > 0 OR kind IN ({_in(BODY_KINDS)})",
    )
    op.create_index("ix_gear_items_profile", "gear_items", ["rider_profile_id", "sort_order"])

    op.create_table(
        "favorite_lists",
        sa.Column("id", postgresql.UUID(as_uuid=True), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("app_user_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(60), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["app_user_id"], ["app_users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "uq_favorite_lists_user_name", "favorite_lists",
        ["app_user_id", sa.text("lower(name)")], unique=True,
    )
    op.create_table(
        "favorite_list_items",
        sa.Column("list_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("favorite_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(["list_id"], ["favorite_lists.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["favorite_id"], ["favorites.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("list_id", "favorite_id"),
    )
    op.create_index("ix_favorite_list_items_favorite", "favorite_list_items", ["favorite_id"])


def downgrade() -> None:
    op.drop_table("favorite_list_items")
    op.drop_table("favorite_lists")
    op.drop_index("ix_gear_items_profile", table_name="gear_items")
    op.drop_constraint("ck_gear_items_sports_required", "gear_items", type_="check")
    op.drop_constraint("ck_gear_items_sports", "gear_items", type_="check")
    # The old shape knows neither gear without a sport nor the new kinds.
    op.execute(
        f"DELETE FROM gear_items WHERE cardinality(sports) = 0 OR kind NOT IN ({_in(OLD_KINDS)})"
    )
    op.drop_constraint("ck_gear_items_kind", "gear_items", type_="check")
    op.create_check_constraint("ck_gear_items_kind", "gear_items", f"kind IN ({_in(OLD_KINDS)})")
    for column in ("note", "size_text", "model_text", "brand_text"):
        op.drop_column("gear_items", column)
    op.add_column("gear_items", sa.Column("sport", sa.String(40)))
    op.execute("UPDATE gear_items SET sport = sports[1]")
    op.alter_column("gear_items", "sport", nullable=False)
    op.create_check_constraint(
        "ck_gear_items_sport", "gear_items", "sport IN ('kitesurf','windsurf','wing','surf')"
    )
    op.create_index(
        "ix_gear_items_profile_sport", "gear_items", ["rider_profile_id", "sport", "sort_order"]
    )
    op.drop_column("gear_items", "sports")
