# Frontend refactor baseline

This baseline is for phase 1 of [the frontend refactor](frontend-refactor-plan.md). Keep the sample library separate from the development library.

## Reproducible inputs

- `tests/fixtures/frontend-refactor/sample.pdf`: valid, one-page PDF for reader and import checks.
- `tests/fixtures/frontend-refactor/sample-share.colophon.json`: minimal share package for preview, cancel, and confirmed import checks.
- Python test data is created in temporary directories by the test suite; Node tests use their fixed in-memory fixtures.

## Start with an empty temporary library

From the repository root in PowerShell:

```powershell
$env:COLOPHON_LIBRARY = Join-Path $env:TEMP 'colophon-frontend-baseline'
python run.py --browser
```

Open the local URL printed by `run.py`. To rerun against an empty library, use a new directory name; do not remove a library that may contain user data.

## Recorded behavior and operation order

1. **Empty library:** the search view has no papers, shows its empty state and import action, and remains usable without sample/demo data.
2. **Search → organize → search:** use the organize action, then return to search. The search workspace is restored; browser Back/Forward and a direct `#organize` URL select the corresponding workspace.
3. **Reader:** import `sample.pdf`, open its item, then open and close the reader. The PDF page and text layer appear; closing returns focus to the initiating reader control or item action.
4. **Settings:** open General Settings, switch Appearance and Model Configuration, then close. The selected appearance is stored under `colophon:theme`; closing returns focus to the opener. Workspace and update sections show their browser-mode availability message.
5. **Share package:** open Import, choose `sample-share.colophon.json`, inspect the preview, cancel, then repeat and confirm. Preview/cancel leaves the library unchanged; confirmation adds one item.

Record viewport width, theme, focused control, and any deviation alongside a future comparison run. Check both light and dark themes at a narrow viewport as well as the normal desktop viewport.

## Baseline test commands

```powershell
python -m unittest discover -s tests -q
node --test tests/group_logic.test.mjs tests/retrieval.test.mjs tests/library_writes.test.mjs tests/tag_library.test.mjs
```

On the initial run before the compatibility fix, Python ran 93 tests with one failure: the updater used `hashlib.file_digest`, which is unavailable in the configured Python 3.10 interpreter. The two Node suites passed (625 retrieval assertions plus the group logic tests). The compatibility fix replaces that call with chunked SHA-256 while retaining streaming verification.

## Resource delivery checks

The page loads `/static/styles/base.css`, `/static/workspace.css`, `/static/vendor/pdfjs/pdf.min.js`, `/static/retrieval.mjs`, `/static/legacy.mjs`, `/static/app.mjs`, `/static/library/writes.mjs`, `/static/library/tags.mjs`, `/static/features/reader/tag-picker.mjs`, `/static/features/search/tag-query.mjs`, `/static/features/settings/update.mjs`, and `/static/vendor/pdfjs/pdf.worker.min.js`. Check successful responses and content types for CSS and ES-module entries in the browser and packaged WebView2. The development interpreter resolves `.mjs` as `application/javascript`; the browser check also verifies the PDF.js worker request.

## Windows installer upgrade check

Use two installer builds with sequential versions and the same test public key. With an isolated library and WebView2 profile, install and open the older build, import both fixtures, add a note, and change the theme. Run Check for Updates, Download, and Restart and Update. An offline fixture can supply the release metadata, signed manifest, and installer bytes at the updater's transport boundary. Keep signature verification, file verification, SQLite backup, and the actual Inno Setup installation in the test path. After the restart, verify the new version in About and Updates, open the original PDF, check the saved note and theme, and run `PRAGMA quick_check` on the pre-update SQLite backup.
