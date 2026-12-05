from app.runtime.jobs import _hint


def test_install_failure_gets_a_download_hint():
    logs = "ERROR: Could not find a version that satisfies the requirement discord.py\nERROR: No matching distribution found for discord.py"
    assert "download" in _hint(logs)


def test_bad_token_hint_still_wins_for_login_errors():
    assert "token" in _hint("discord.errors.LoginFailure: Improper token has been passed.").lower()


def test_unknown_error_has_no_hint():
    assert _hint("everything is fine") is None
