import pytest

import benchmarks.chaos_test as chaos


def test_container_is_tracked_before_stop_so_ctrl_c_mid_stop_restores_it(monkeypatch):
    def interrupted_docker(*args):
        raise KeyboardInterrupt  # Ctrl-C while `docker stop` is still running

    monkeypatch.setattr(chaos, "docker", interrupted_docker)
    monkeypatch.setattr(chaos, "stopped_containers", set())
    with pytest.raises(KeyboardInterrupt):
        chaos.stop_container("postgres")
    assert chaos.stopped_containers == {"postgres"}
