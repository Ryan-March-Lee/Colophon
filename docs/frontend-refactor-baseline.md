# Frontend refactor baseline

This document records the baseline and browser checks for [the frontend refactor](frontend-refactor-plan.md). Keep the sample library separate from the development library.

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
node --test tests/*.test.mjs
```

On the initial run before the compatibility fix, Python ran 93 tests with one failure: the updater used `hashlib.file_digest`, which is unavailable in the configured Python 3.10 interpreter. The two Node suites passed (625 retrieval assertions plus the group logic tests). The compatibility fix replaces that call with chunked SHA-256 while retaining streaming verification.

## Resource delivery checks

The page loads `/static/styles/base.css`, `/static/workspace.css`, the feature stylesheets, `/static/vendor/pdfjs/pdf.min.js`, and `/static/app.mjs`. The module graph imports `/static/retrieval.mjs` directly. Opening a PDF requests `/static/vendor/pdfjs/pdf.worker.min.js`. The phase 6 check below verifies successful responses and correct CSS and JavaScript content types in both the browser and WebView2.

## Windows installer upgrade check

Use two installer builds with sequential versions and the same test public key. With an isolated library and WebView2 profile, install and open the older build, import both fixtures, add a note, and change the theme. Run Check for Updates, Download, and Restart and Update. An offline fixture can supply the release metadata, signed manifest, and installer bytes at the updater's transport boundary. Keep signature verification, file verification, SQLite backup, and the actual Inno Setup installation in the test path. After the restart, verify the new version in About and Updates, open the original PDF, check the saved note and theme, and run `PRAGMA quick_check` on the pre-update SQLite backup.

## Phase 2 transfer checks

With the application dependencies installed, install Playwright and run the browser checks from the repository root.

```powershell
python -m pip install playwright
python -m playwright install chromium
python tests/phase2_transfer_browser.py
```

To use an installed Chromium-based browser, pass `--browser-path` with its executable path in place of installing Chromium. The script copies the fixtures, starts its own local service on a random port, and cleans up the service and temporary library at the end. Use `--temp-dir` to choose the parent directory for the temporary library.

The script checks that failed navigation preserves the current location and selection, and that a later failed submission shows its own error. It also checks the dialog's first Tab and Shift+Tab, focus while busy, and fallback focus when the original button is removed. For export, it compares the ordered IDs of search and both queues, including tied and unknown years. It checks that an inherited range is editable, and that missing, inverted, out-of-bounds and noninteger bounds are ignored.

For a manual run, use a fresh temporary library as above. Copy the fixtures to a separate inputs directory. Prepare two byte-distinct copies of the PDF in that directory and a third in a subdirectory. Adding a different PDF comment after `%%EOF` is sufficient. For the share tests, work on copies of the JSON fixture.

1. **PDF import:** open Import from the empty library, close it from the backdrop, and verify focus returns. Choose PDF and verify that the first listing opens Desktop when available. Browse to the inputs directory, select both PDFs, and import. Reopen and import the directory recursively: expect one new PDF and two duplicates. On a delayed directory request, close with Escape and reopen before the response; the old response must not replace the reopened listing. A failed import should keep the selected PDFs available for retry. While an import request is in flight, Escape must not close the dialog.
2. **Share import:** select a malformed JSON package and verify the error leaves the file picker usable. Preview the valid fixture, cancel with Escape, and verify that the library is unchanged. Preview again and confirm. To test conflict and retry, give the original fixture a DOI before its first import, then create a second package with the same share ID and a different DOI plus a new item. Preview shows one conflict and one addition. Change the second package after preview, then confirm: the old token must be rejected without a write. Re-preview and confirm, and verify that only the new item is added.
3. **Share export:** import a complete tagged fixture (fill `orgs` and assign a grouped tag) with a note. Search for it, change the sort and a facet, then open Export. Check that the initial search, sort, facets and results match the search page. Change the export filters after selecting an item. Hidden selections should persist, and returning to the search page should show its original filters. Repeat from the pending-metadata and untagged queues with a search active. The initial order should match each queue, and a year sort selected in export should only affect the dialog. Download with group and note options enabled and again with both defaults, then inspect the packages for the selected items and optional fields. A failed export should keep the selection and options available for retry.

For all three flows, check Escape, Tab/Shift+Tab and focus restoration to the initiating button where applicable. When importing from the empty-library button, successful refresh removes that button and focus moves to the header Import button. Under `/static/features/transfer/`, all six loaded `.mjs` files should return HTTP 200 with a JavaScript MIME type.

## Phase 3 library checks

Use the same Playwright setup as phase 2. Run from the repository root:

```powershell
python tests/phase3_library_browser.py
```

The script seeds its own temporary SQLite library via the share API and checks tag selection and rescue, year filters, independent queue drafts, keyboard tabs, browser history, scroll and expansion recovery, detail focus at desktop and narrow widths, deletion, and PDF note/star persistence. It uses intercepted AI responses to verify that direct `#organize` navigation restores the matching conversation and that delayed responses are ignored after switching scope, even after returning to the former scope. The library and search Node tests cover the refresh/patch timing cases, stale deletions, and the update install gate.

The review regressions also cover a note-only edit that invalidates the AI scope immediately and redraws the result list when the reader closes. They release old responses before and after reverting the note, and verify that neither stale answers nor pending indicators survive. Other checks cover duplicate PDF attachments, delayed uploads after reopening the reader, author/organization cleanup with a real PDF, and fallback for stored invalid group colors. The Node tests verify color validation and alignment of topic names, IDs and groups through confirmed changes and stale refreshes.

## Phase 4 reader and AI checks

Use the same Playwright setup as phase 2. Run from the repository root:

```powershell
python tests/phase4_reader_browser.py
```

The script creates two multi-page PDFs in a temporary library and uses a local OpenAI-compatible test server, so no external model or credentials are needed. It checks missing and damaged files, canvas cleanup, text copying, page navigation, scrolling, pointer zoom, fit width, rotation, viewport resize, saved position, and note focus. The AI checks cover a delayed single-paper answer while another paper is open, model errors, focus restoration, persisted list conversation recovery, and citations to both open and unloaded PDFs. The delayed PDF test completes an old load after the same paper has been reopened and verifies that the canceled citation cannot change its page. The script also checks JavaScript MIME types and the PDF Worker response. Rerun phase 3 for scope changes during pending list requests, sidebar writes, and PDF attachment races.

The phase 4 review adds keyboard checks in both directions and verifies focus return from model settings to single-paper AI, then to the reader and its launcher. It also verifies that same-scope list drafts survive reopening and redraws, and that single-paper messages scroll to new answers and preserve their reading position when reopened. `node --test tests/ai_conversation.test.mjs` checks that malformed HTTP 200 responses preserve the conversation ID in both modes and that stale requests remove their pending turn. Separately, closing the reader while the PDF HTTP response is still pending can emit `Worker was terminated` from the bundled PDF.js worker; this differs from the citation regression, which delays page preparation after the document has loaded.

## Phase 5 management checks

Use the same Playwright setup as phase 2. Run from the repository root:

```powershell
python tests/phase5_management_browser.py
python -m unittest discover -s tests -p test_workspace_bridge.py -v
node --test tests/library_writes.test.mjs tests/library_store.test.mjs
```

The browser script uses a temporary library to check group creation, tag definitions, drag and move confirmation, merge and deletion, and live tag filters. It verifies metadata editing and refresh from the reader and details, canceled and conflicting previews, and interrupted batch fetches. It also exercises cleanup with real PDFs, nested Tab/Escape and focus restoration, single and batch writes, theme persistence, and setting and clearing a fixture model key. A simulated desktop bridge covers browser fallback, workspace selection and confirmation, bridge events, and update status polling. The Python bridge test migrates a temporary library and verifies startup confirmation and old-copy cleanup. The Node write-queue test verifies that a failed save prevents invoking the installer.

The phase 5 review adds delayed and failed requests: a failed note save blocks migration and a retry saves it, installation waits for the full metadata batch, and single-item actions cannot write the same paper concurrently. It checks that the batch progress node stays in place, a tag draft and its focus survive a background refresh, and model settings reopened during a save receive the confirmed values. It also verifies that a metadata save updates the reader without a reread, a failed tag reread can be retried with GET requests only, and a successful update status read clears a stale status error. The Node tests cover the shared exit guard and keep confirmed metadata, pending notes and topic associations intact when an older read returns.

## Phase 6 delivery checks

```powershell
python tests/phase6_delivery_browser.py
```

The source-browser check uses a disposable library. It verifies Chinese IME composition and commit, Escape during composition, reconnect and settings focus, both directions of Tab in a share picker, and native arrow-key selection. Deletion covers cancel, an injected failure, and success on retry in the same dialog, with exactly one request per confirmation. The script navigates the fixture directory through the UI and verifies that a committed PDF or share import survives a failed reread; retry sends GET requests only. It also checks MIME types, PDF citations and share export. Phases 2–5 cover the longer workflows and nested dialog focus. `node --test tests/library_sync.test.mjs` checks that a superseded retry cannot announce success or restore focus after a newer read fails.

For the installed check, build with the Windows packaging commands in the README and install to a fresh test location. Pass the installed executable and its build version to the test runner:

```powershell
python tests/phase6_delivery_browser.py --installed-exe 'C:\path\to\Colophon.exe' --version 0.1.4
```

The runner creates its own temporary root (optionally under `--temp-dir` on a local disk), isolates `LOCALAPPDATA`, and launches browser mode and WebView2 against the same library. It occupies the preferred port to exercise fallback and checks the actual listener's PID and build version before running any write. It verifies that the occupied port receives no requests. The WebView2 check also verifies the workspace path through the real bridge before mutating data, reads the browser-mode note, follows a citation to page 3 and reruns import recovery and share export. The runner stops both instances and checks SQLite integrity before removing its temporary files. It does not accept a URL for an externally started instance.
