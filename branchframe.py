#!/usr/bin/env python3
"""Export an offline Branchframe report from local Git history."""

import argparse
import json
from pathlib import Path
import subprocess
import sys
from string import Template


ASSETS = Path(__file__).resolve().with_name("assets")
DEFAULT_LIMIT = 500
MAX_LIMIT = 5000


class ReportError(Exception):
    """An error that can be shown at the command line."""


def git(repo, *args, check=True):
    try:
        result = subprocess.run(
            ["git", "-C", str(repo), "--no-pager", *args], capture_output=True
        )
    except FileNotFoundError as error:
        raise ReportError("Git was not found on PATH.") from error
    if check and result.returncode:
        raise ReportError(result.stderr.decode("utf-8", "replace").strip())
    return result


def parse_log(raw):
    # With tformat and -z, each commit begins with an empty field and ends
    # its metadata with a NUL. Each numstat entry also ends with a NUL.
    fields = raw.decode("utf-8", "replace").split("\0")
    commits = []
    index = 0
    while index < len(fields) - 1:
        if fields[index] or index + 4 >= len(fields):
            raise ReportError("Git returned an unexpected commit header.")
        commit_id, author, timestamp, subject = fields[index + 1:index + 5]
        commit = {
            "id": commit_id, "author": author, "time": int(timestamp),
            "subject": subject, "files": [],
        }
        commits.append(commit)
        index += 5
        while index < len(fields) and fields[index]:
            added, removed, path = fields[index].lstrip("\n").split("\t", 2)
            entry = {
                "path": path,
                "added": None if added == "-" else int(added),
                "removed": None if removed == "-" else int(removed),
            }
            index += 1
            if not path:
                entry["from"], entry["path"] = fields[index:index + 2]
                index += 2
            commit["files"].append(entry)
    return commits


def read_history(repo, ref, limit):
    repo = repo.expanduser().resolve()
    bare = git(repo, "rev-parse", "--is-bare-repository").stdout.strip() == b"true"
    if not bare:
        root = git(repo, "rev-parse", "--show-toplevel", "--path-format=absolute")
        repo = Path(root.stdout.decode("utf-8", "replace").rstrip("\r\n"))
    revision = git(repo, "rev-parse", "--verify", "--end-of-options", ref + "^{commit}", check=False)
    if revision.returncode:
        if ref == "HEAD":
            raise ReportError("This repository has no commits at HEAD.")
        raise ReportError(f"Unknown commit or ref: {ref}")
    commit_id = revision.stdout.decode("ascii").strip()
    if ref == "HEAD":
        branch = git(repo, "symbolic-ref", "--short", "-q", "HEAD", check=False)
        ref = branch.stdout.decode("utf-8", "replace").rstrip("\r\n") or "HEAD"
    log = git(
        repo, "log", "--first-parent", "--diff-merges=first-parent", "--topo-order",
        "--no-show-signature", "--no-notes", "--no-color", "--no-decorate",
        "--no-ext-diff", "--no-textconv", "--find-renames=50%", "--encoding=UTF-8",
        "--numstat", "-z", "--format=tformat:%x00%H%x00%an%x00%ct%x00%s",
        f"--max-count={limit + 1}", commit_id, "--",
    )
    try:
        recent = parse_log(log.stdout)
    except (IndexError, ValueError) as error:
        raise ReportError("Could not read the Git change statistics.") from error
    return {
        "name": repo.name.removesuffix(".git"), "ref": ref, "demo": False,
        "truncated": len(recent) > limit, "redacted": False,
        "commits": list(reversed(recent[:limit])),
    }


def redact(history):
    authors, folders, paths = {}, {}, {}

    def alias_path(path):
        segments = path.split("/")
        public = []
        for depth in range(1, len(segments)):
            prefix = "/".join(segments[:depth])
            public.append(folders.setdefault(prefix, f"folder-{len(folders) + 1}"))
        public.append(paths.setdefault(path, f"file-{len(paths) + 1}"))
        return "/".join(public)

    history.update(name="Repository", ref="Ref", redacted=True)
    for index, commit in enumerate(history["commits"], 1):
        commit.update(
            id=f"#{index}", subject=f"Commit {index}",
            author=authors.setdefault(commit["author"], f"Contributor {len(authors) + 1}"),
        )
        for entry in commit["files"]:
            entry["path"] = alias_path(entry["path"])
            if "from" in entry:
                entry["from"] = alias_path(entry["from"])


def render(history):
    # Escaping angle brackets keeps Git metadata inside the JSON script.
    data = json.dumps(history, ensure_ascii=True, separators=(",", ":"))
    data = data.replace("<", "\\u003c").replace(">", "\\u003e")
    template = Template((ASSETS / "report.html").read_text(encoding="utf-8"))
    return template.substitute(
        history=data,
        css=(ASSETS / "report.css").read_text(encoding="utf-8"),
        js=(ASSETS / "report.js").read_text(encoding="utf-8"),
    )


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", nargs="?", type=Path, help="repository path (default: current folder)")
    parser.add_argument("--ref", default="HEAD", help="branch, tag or commit to replay (default: HEAD)")
    parser.add_argument("--limit", type=int, default=DEFAULT_LIMIT,
                        help=f"maximum commits to export (default: {DEFAULT_LIMIT}, max: {MAX_LIMIT})")
    parser.add_argument("-o", "--output", type=Path, default=Path("branchframe.html"),
                        help="report path (default: branchframe.html)")
    parser.add_argument("--demo", action="store_true", help="use the bundled fictional repository")
    parser.add_argument("--redact", action="store_true", help="replace names, paths, subjects and hashes")
    args = parser.parse_args(argv)
    if not 1 <= args.limit <= MAX_LIMIT:
        parser.error(f"--limit must be between 1 and {MAX_LIMIT}")
    if args.demo and (args.repo is not None or args.ref != "HEAD"):
        parser.error("--demo cannot be combined with a repository or --ref")

    output = args.output.expanduser().absolute()
    try:
        if output.exists():
            raise FileExistsError
        if args.demo:
            history = json.loads((ASSETS / "demo.json").read_text(encoding="utf-8"))
            history["truncated"] = len(history["commits"]) > args.limit
            history["commits"] = history["commits"][-args.limit:]
        else:
            history = read_history(args.repo or Path.cwd(), args.ref, args.limit)
        if args.redact:
            redact(history)
        page = render(history)
        output.parent.mkdir(parents=True, exist_ok=True)
        with output.open("x", encoding="utf-8", newline="\n") as report:
            report.write(page)
    except FileExistsError:
        parser.exit(1, f"Branchframe: {output} already exists. Choose a different --output path.\n")
    except (OSError, ReportError) as error:
        parser.exit(1, f"Branchframe: {error}\n")
    print(f"Wrote {output} ({len(history['commits'])} commits)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
