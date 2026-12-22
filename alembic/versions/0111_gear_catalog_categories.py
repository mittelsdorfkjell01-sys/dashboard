"""The gear catalogue also knows foil boards, masts, booms and fins."""

from alembic import op

revision = "0111_gear_catalog_categories"
down_revision = "0110_gear_sports_and_lists"
branch_labels = None
depends_on = None

OLD = (
    "kite", "surfboard", "kiteboard", "bar", "line_set", "harness", "wetsuit", "wing", "windsurf",
    "windsurf_sail", "windsurf_board", "foil", "foil_component", "pump", "accessory",
)
ADDED = ("foil_board", "mast", "boom", "fin")


def _in(values: tuple[str, ...]) -> str:
    return ",".join(f"'{value}'" for value in values)


def upgrade() -> None:
    op.drop_constraint("ck_gear_products_category", "gear_products", type_="check")
    op.create_check_constraint(
        "ck_gear_products_category", "gear_products", f"category IN ({_in(OLD + ADDED)})"
    )


def downgrade() -> None:
    # Riders keep their gear; only its link to a product the old schema cannot hold goes.
    op.execute(f"""
        UPDATE gear_items SET catalog_size_variant_id = NULL, catalog_color_variant_id = NULL
        WHERE catalog_size_variant_id IN (
            SELECT s.id FROM gear_size_variants s
            JOIN gear_product_versions v ON v.id = s.product_version_id
            JOIN gear_products p ON p.id = v.product_id
            WHERE p.category IN ({_in(ADDED)})
        )
    """)
    op.execute(f"DELETE FROM gear_products WHERE category IN ({_in(ADDED)})")
    op.drop_constraint("ck_gear_products_category", "gear_products", type_="check")
    op.create_check_constraint(
        "ck_gear_products_category", "gear_products", f"category IN ({_in(OLD)})"
    )
