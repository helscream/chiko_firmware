import concurrent.futures
import datetime
import pathlib
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "scripts"))
import build_version


class BuildVersionTest(unittest.TestCase):
    def test_shared_daily_counter_with_concurrent_builders(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            remote = root / "remote.git"
            subprocess.run(["git", "init", "--bare", str(remote)], check=True, capture_output=True)
            repos = []
            for index in range(4):
                repo = root / str(index)
                subprocess.run(["git", "init", str(repo)], check=True, capture_output=True)
                repos.append(repo)
            day = datetime.date(2026, 12, 6)
            with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
                versions = list(executor.map(
                    lambda repo: build_version.allocate_version(repo, str(remote), "b", day),
                    repos))
            self.assertEqual(sorted(versions), [f"b20261206{number:04d}" for number in range(1, 5)])
            self.assertEqual(build_version.allocate_version(
                repos[0], str(remote), "r", day + datetime.timedelta(days=1)), "r202612070001")
            tip = subprocess.check_output(
                ["git", "--git-dir", str(remote), "rev-parse", "refs/heads/chiko-build-counter/20261206"],
                text=True).strip()
            self.assertEqual(subprocess.check_output(
                ["git", "--git-dir", str(remote), "ls-tree", tip], text=True), "")

    def test_invalid_channel_and_failed_remote_do_not_fall_back(self):
        with self.assertRaisesRegex(ValueError, "custom_release_channel"):
            build_version.allocate_version(".", "origin", "x")
        with tempfile.TemporaryDirectory() as directory:
            subprocess.run(["git", "init", directory], check=True, capture_output=True)
            with self.assertRaisesRegex(RuntimeError, "Shared build counter"):
                build_version.allocate_version(directory, "missing-remote", "a")

    def test_overflow_is_rejected(self):
        result = subprocess.CompletedProcess([], 0, stdout="")
        with mock.patch.object(build_version, "_remote_tip", return_value="a" * 40), \
             mock.patch.object(build_version, "_git") as git:
            git.return_value = result
            git.side_effect = [
                subprocess.CompletedProcess([], 0, stdout="tree\n"),
                result, result,
                subprocess.CompletedProcess([], 0, stdout=(
                    "Chikobot build counter 20261206 9999\nnonce " + "b" * 32 + "\n")),
            ]
            with self.assertRaisesRegex(RuntimeError, "9999"):
                build_version.allocate_version(".", "origin", "a", datetime.date(2026, 12, 6))

    def test_invalid_remote_counter_is_rejected(self):
        success = subprocess.CompletedProcess([], 0, stdout="")
        with mock.patch.object(build_version, "_remote_tip", return_value="a" * 40), \
             mock.patch.object(build_version, "_git") as git:
            git.side_effect = [
                subprocess.CompletedProcess([], 0, stdout="tree\n"),
                success, success,
                subprocess.CompletedProcess([], 0, stdout="not a counter\n"),
            ]
            with self.assertRaisesRegex(RuntimeError, "invalid counter"):
                build_version.allocate_version(".", "origin", "a", datetime.date(2026, 12, 6))


if __name__ == "__main__":
    unittest.main()
