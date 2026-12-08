import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest


CLI = Path(__file__).resolve().parents[1] / "branchframe.py"


class BranchframeTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.repo = self.directory / "sample repo"
        self.repo.mkdir()
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "Ada Example")
        self.git("config", "user.email", "ada@example.invalid")
        self.git("config", "core.autocrlf", "false")
        self.git("config", "commit.gpgsign", "false")
        self.output = self.directory / "replay.html"

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.repo), *args], check=True,
                              capture_output=True, text=True).stdout.strip()

    def commit(self, message):
        self.git("add", ".")
        self.git("commit", "-qm", message)

    def run_cli(self, *args):
        return subprocess.run([sys.executable, str(CLI), *map(str, args),
                               "--output", str(self.output)], capture_output=True, text=True)

    def report(self, *args):
        result = self.run_cli(*args)
        self.assertEqual(result.returncode, 0, result.stderr)
        page = self.output.read_text(encoding="utf-8")
        data = re.search(r'<script type="application/json" id="history">(.*?)</script>',
                         page, re.S).group(1)
        return json.loads(data), page

    def test_reads_root_rename_binary_and_empty_commit(self):
        path = self.repo / "draft.txt"
        path.write_text("first\nsecond\n", encoding="utf-8")
        self.commit("Initial draft")
        self.git("mv", "draft.txt", "final copy.txt")
        (self.repo / "image.bin").write_bytes(b"\x00\x01\x02")
        self.commit("Rename and add an image")
        self.git("commit", "--allow-empty", "-qm", "Empty marker")

        data, _ = self.report(self.repo)
        first, second, empty = data["commits"]
        self.assertEqual(first["files"], [{"path": "draft.txt", "added": 2, "removed": 0}])
        self.assertEqual(second["files"], [
            {"path": "final copy.txt", "from": "draft.txt", "added": 0, "removed": 0},
            {"path": "image.bin", "added": None, "removed": None},
        ])
        self.assertEqual(empty["subject"], "Empty marker")
        self.assertEqual(empty["files"], [])

    def test_keeps_first_parent_and_shows_what_a_merge_brought_in(self):
        (self.repo / "README.md").write_text("hello\n", encoding="utf-8")
        self.commit("Start")
        self.git("switch", "-qc", "feature")
        (self.repo / "feature.py").write_text("hello = 1\n", encoding="utf-8")
        self.commit("Feature branch commit")
        self.git("switch", "-q", "main")
        self.git("merge", "-q", "--no-ff", "-m", "Merge feature", "feature")

        data, _ = self.report(self.repo, "--limit", "1")
        self.assertTrue(data["truncated"])
        self.assertEqual([commit["subject"] for commit in data["commits"]], ["Merge feature"])
        self.assertEqual(data["commits"][0]["files"], [
            {"path": "feature.py", "added": 1, "removed": 0},
        ])

    def test_keeps_special_text_in_json_without_creating_markup(self):
        (self.repo / "file&name.txt").write_text("example\n", encoding="utf-8")
        subject = "Document </script><h1>Unicode π</h1>"
        self.commit(subject)

        data, page = self.report(self.repo)
        self.assertEqual(data["commits"][0]["subject"], subject)
        self.assertEqual(data["commits"][0]["files"][0]["path"], "file&name.txt")
        self.assertNotIn(subject, page)

    def test_redact_replaces_identifying_metadata_consistently(self):
        path = self.repo / "confidential.txt"
        path.write_text("one\n", encoding="utf-8")
        self.commit("Internal codename")
        path.write_text("one\ntwo\n", encoding="utf-8")
        self.commit("Roadmap milestone")
        commit_id = self.git("rev-parse", "HEAD")

        data, page = self.report(self.repo, "--redact")
        first, second = data["commits"]
        self.assertTrue(data["redacted"])
        self.assertEqual(first["author"], second["author"])
        self.assertEqual(first["files"][0]["path"], second["files"][0]["path"])
        for value in ("sample repo", "Ada Example", "Internal codename", "Roadmap milestone",
                      "confidential.txt", commit_id):
            self.assertNotIn(value, page)

    def test_refuses_to_replace_an_existing_report(self):
        self.output.write_text("keep this", encoding="utf-8")
        result = self.run_cli("--demo")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.output.read_text(encoding="utf-8"), "keep this")

    def test_reports_empty_repository_without_creating_a_file(self):
        result = self.run_cli(self.repo)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("no commits", result.stderr.lower())
        self.assertFalse(self.output.exists())


if __name__ == "__main__":
    unittest.main()
