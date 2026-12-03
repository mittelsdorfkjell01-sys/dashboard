from app.admin.content_review import content_consistency_warnings


def _spot(editorial: dict) -> dict:
    return {"slug": "test-spot", "level": ["advanced"], "editorial": editorial}


def test_missing_english_texts_are_flagged() -> None:
    warnings = content_consistency_warnings(
        _spot({"description": "Sandiger Beachbreak.", "safety_notice": "Starke Strömung."})
    )
    assert "content.translation.description_en_missing" in warnings
    assert "content.translation.safety_notice_en_missing" in warnings


def test_complete_english_texts_raise_no_translation_warning() -> None:
    warnings = content_consistency_warnings(
        _spot(
            {
                "description": "Sandiger Beachbreak.",
                "description_en": "Sandy beach break.",
                "safety_notice": "Starke Strömung.",
                "safety_notice_en": "Strong current.",
            }
        )
    )
    assert not [w for w in warnings if w.startswith("content.translation.")]


def test_no_german_text_means_nothing_to_translate() -> None:
    assert content_consistency_warnings(_spot({})) == []
