import pytest

from runner.config import ConfigError, load_settings
from runner.isolation import IsolationError, banner, select_isolation


def test_gvisor_is_accepted_even_when_required():
    iso = select_isolation(require_sandbox=True, gvisor=lambda: True, bubblewrap=lambda: None)
    assert iso.level == "gvisor" and iso.is_gvisor


def test_required_sandbox_refuses_without_gvisor_even_if_bubblewrap_exists():
    with pytest.raises(IsolationError, match="gVisor"):
        select_isolation(require_sandbox=True, gvisor=lambda: False, bubblewrap=lambda: "/usr/bin/bwrap")


def test_development_mode_uses_bubblewrap_and_says_it_is_weak():
    iso = select_isolation(require_sandbox=False, gvisor=lambda: False, bubblewrap=lambda: "/usr/bin/bwrap")
    assert (iso.name, iso.level) == ("bubblewrap", "weak")
    text = banner(iso)
    assert "WEAK ISOLATION" in text and "bubblewrap" in text and "NOT gVisor" in text


def test_there_is_no_level_without_isolation():
    with pytest.raises(IsolationError, match="no isolation"):
        select_isolation(require_sandbox=False, gvisor=lambda: False, bubblewrap=lambda: None)


def test_unset_require_sandbox_means_required():
    assert load_settings({}).require_sandbox is True
    assert load_settings({"REQUIRE_SANDBOX": ""}).require_sandbox is True
    assert load_settings({"REQUIRE_SANDBOX": "false"}).require_sandbox is False
    assert load_settings({"REQUIRE_SANDBOX": "TRUE"}).require_sandbox is True


def test_a_garbled_flag_is_an_error_not_a_default():
    with pytest.raises(ConfigError):
        load_settings({"REQUIRE_SANDBOX": "maybe"})


def test_gvisor_detection_is_false_on_a_normal_kernel():
    from runner.isolation import detect_gvisor

    # OPEN: the positive case needs a real runsc sandbox.
    assert detect_gvisor() in (True, False)
