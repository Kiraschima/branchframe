# Branchframe

**Turn Git history into an interactive replay you can share as a single HTML file.**

[Русская версия](README.ru.md) · [MIT License](LICENSE)

![Branchframe replay of Fieldnotes with a commit timeline, a folder activity map, and the files changed in the selected commit.](demo/preview.png)

## Try the demo

Download the [Fieldnotes demo HTML](demo/index.html) using GitHub’s download button. Open the file in your browser and press **Play**. Search for `search index` to see which commit added full-text search and which files it changed.

## Replay your own repository

You need Python 3.10+ and Git 2.35+. Branchframe uses the Python standard library.

```sh
git clone https://github.com/Kiraschima/branchframe.git
cd branchframe
python branchframe.py "/path/to/your/repository" --output replay.html
```

Open `replay.html` in your browser. The report works offline and includes everything it needs in the HTML file.

| Action | How |
| --- | --- |
| Replay or jump to a commit | Press **Play**, use the arrow keys, or drag the timeline slider. |
| Explore a folder’s history | Select a folder on the change map to see the commits that touched it. |
| Find a commit | Press `/` and search by subject, author, hash, or file path. |
| Share a still image | Select **Export frame** to save the current view as a 1200 × 630 PNG. |

## CLI examples

```sh
# Show the last 100 commits leading up to a release tag.
python branchframe.py /path/to/repository --ref v1.0.0 --limit 100 -o release.html

# Export a replay with names and paths replaced by aliases.
python branchframe.py /path/to/repository --redact -o redacted.html
```

## What goes into a report

By default, Branchframe exports up to 500 commits from the first-parent history of `HEAD`. A merge shows what changed relative to its first parent. Use `--ref` to choose another branch, tag or commit and `--limit` to adjust the cap up to 5,000. A shallow clone can only show the history available locally.

The HTML contains commit subjects, hashes, author names, dates, paths and line counts. The export omits file contents and the Git author email field. The `--redact` option replaces names, subjects, hashes and paths with stable aliases within the export while retaining dates, folder structure and counts. Check those remaining details before sharing a report from a private repository.

## Development

```sh
python -m unittest discover -s tests -v
python branchframe.py --demo --output local-demo.html
```

The generator is in `branchframe.py`. The inlined viewer template and the demo fixture live in `assets/`. The demo fixture is fictional and the checked-in demo can be regenerated with `--demo`.

## License

Branchframe is licensed under the [MIT License](LICENSE).
