"""Check delivery from source or launch both modes of an installed Colophon."""

import argparse
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import closing, contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from time import monotonic, sleep
from urllib.parse import urlsplit
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

from phase2_transfer_browser import (complete_entry_search, enter_workspace, fixtures,
                                    main as source_main, open_import, route_fixture_roots)
from phase4_reader_browser import action, ask, fake_model, open_pdf, ready, seed


def settings(page, section):
    action(page, 'open-settings', 'header').click()
    page.locator(f'[data-act="settings-section"][data-section="{section}"]').click()


def check_keyboard(page, ids):
    page.set_viewport_size({'width': 768, 'height': 740})
    action(page, 'open-filters', '#searchHeader').click()
    filters = page.locator('#sidebar')
    expect(filters).to_be_visible()
    filters.evaluate("el => el.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, isComposing:true}))")
    expect(filters).to_be_visible()
    page.keyboard.press('Escape')
    expect(action(page, 'open-filters', '#searchHeader')).to_be_focused()
    page.keyboard.press('/')
    search = page.locator('#search')
    expect(search).to_be_focused()
    cdp = page.context.new_cdp_session(page)
    try:
        cdp.send('Input.imeSetComposition', {'text': 'zhongwen', 'selectionStart': 8, 'selectionEnd': 8})
        cdp.send('Input.insertText', {'text': '中文'})
        expect(search).to_have_value('中文')
    finally:
        cdp.detach()

    page.set_viewport_size({'width': 1280, 'height': 900})
    search.fill('Reader Missing')
    action(page, 'select', '#papers').click()
    trigger = action(page, 'delete-paper', '#detail')
    trigger.click()
    cancel = page.locator('#deletePaperCancel')
    confirm = page.locator('#deletePaperConfirm')
    expect(cancel).to_be_focused()
    expect(page.locator('header')).to_have_attribute('inert', '')
    page.keyboard.press('Shift+Tab')
    expect(confirm).to_be_focused()
    page.keyboard.press('Tab')
    expect(cancel).to_be_focused()
    page.keyboard.press('Escape')
    expect(trigger).to_be_focused()
    requests = []

    def fail_delete(route):
        if route.request.method != 'DELETE':
            route.continue_()
            return
        requests.append(route.request.method)
        if len(requests) == 1:
            route.fulfill(status=409, json={'detail': 'Fixture deletion failure'})
        else:
            route.continue_()

    trigger.click()
    page.route(f'**/api/items/{ids["Missing"]}', fail_delete)
    try:
        confirm.click()
        expect(page.locator('.delete-paper-error')).to_have_text('Fixture deletion failure')
        assert requests == ['DELETE'], requests
        expect(confirm).to_be_enabled()
        confirm.click()
        expect(page.locator('#modal')).to_be_hidden()
        expect(page.locator('#resultsTitle')).to_be_focused()
        assert requests == ['DELETE', 'DELETE'], requests
        assert page.request.get(f'/api/items/{ids["Missing"]}').status == 404
    finally:
        page.unroute(f'**/api/items/{ids["Missing"]}', fail_delete)


def check_reconnect(page):
    # Offline takes priority even after this startup was consumed: reconnect from
    # the entry, then resume the already-established workspace without a new search.
    page.route('**/api/items', lambda route: route.fulfill(status=503), times=1)
    page.reload()
    ready(page)
    expect(page.locator('#entryTitle')).to_have_text('暂时连不上本地服务')
    retry = page.locator('#searchEntry [data-act="entry-retry"]')
    with page.expect_response('**/api/items') as response:
        retry.press('Enter')
    assert response.value.ok
    ready(page)
    expect(page.locator('#searchEntry')).to_be_hidden()
    expect(page.locator('#resultsTitle')).to_be_focused()
    expect(page.locator('#resultsTitle')).to_be_visible()


def check_list_settings_focus(page):
    page.locator('#search').fill('')
    action(page, 'multi-ai-open').click()
    opener = action(page, 'open-settings', '#multiAiPanel')
    opener.click()
    page.keyboard.press('Escape')
    expect(opener).to_be_focused()
    opener.click()
    page.locator('#setKey').fill('fixture-key')
    action(page, 'save-settings', '#modal').click()
    expect(page.locator('#chatInput')).to_be_focused()
    header = action(page, 'open-settings', '.topbar')
    header.click()
    page.keyboard.press('Escape')
    expect(header).to_be_focused()
    page.keyboard.press('Escape')


def check_resources(resources):
    expected = {'app.mjs', 'retrieval.mjs', 'ui/modal.mjs', 'ui/keyboard.mjs', 'styles/base.css', 'workspace.css',
                'vendor/pdfjs/pdf.worker.min.js', 'features/reader/reader.css', 'features/ai/panel.css',
                'features/transfer/dialog.css', 'features/detail/panel.css', 'features/clean/panel.css',
                'features/tags/panel.css', 'features/settings/panel.css', 'features/metadata/dialog.css'}
    assert expected <= resources.keys(), expected - resources.keys()
    assert 'legacy.mjs' not in resources
    for path, (status, mime) in resources.items():
        assert status == 200, (path, status)
        if path.endswith(('.mjs', '.js')):
            assert 'javascript' in mime, (path, mime)
        if path.endswith('.css'):
            assert 'text/css' in mime, (path, mime)


def check_transfer(page, files, mode):
    desktop = files.parent / 'desktop'
    desktop.mkdir(exist_ok=True)
    roots = route_fixture_roots(page, desktop, files, 'Fixture files')
    try:
        check_transfer_ui(page, files, mode)
    finally:
        page.unroute('**/api/fs/list?*', roots)


def check_transfer_ui(page, files, mode):
    title = f'Phase 6 {mode} share fixture'
    shared = json.loads((fixtures / 'sample-share.colophon.json').read_text(encoding='utf-8'))
    shared['items'][0].update(id=f'phase6-{mode}', title=title, doi=f'10.1234/phase6-{mode}')
    for name in ('radio-a', 'radio-b'):
        (files / f'{name}.colophon.json').write_text(json.dumps(shared), encoding='utf-8')
    open_import(page, 'share')
    action(page, 'import-enter', '.importnav').filter(has_text='Fixture files').click()
    radios = page.locator('#modal input[type="radio"]')
    expect(radios).to_have_count(3)
    close = action(page, 'import-close', '#modal')
    close.focus()
    page.keyboard.press('Shift+Tab')
    expect(radios.last).to_be_focused()
    radios.first.focus()
    page.keyboard.press('Tab')
    expect(close).to_be_focused()
    radios.first.check()
    radios.first.press('ArrowUp')
    expect(radios.last).to_be_checked()
    page.keyboard.press('Escape')

    open_import(page, 'share')
    page.locator('#modal label[title="radio-a.colophon.json"] input').check()
    action(page, 'import-selected', '#modal').click()
    check_committed_import(page, 'share-commit', '/api/share/import', title, 'added')

    pdf_name = f'phase6-{mode}.pdf'
    (files / pdf_name).write_bytes((fixtures / 'sample.pdf').read_bytes() + f'\n% {mode}\n'.encode())
    open_import(page, 'pdf')
    action(page, 'import-enter', '.importnav').filter(has_text='Fixture files').click()
    page.locator(f'label[title="{pdf_name}"] input').check()
    check_committed_import(page, 'import-selected', '/api/import/paths', Path(pdf_name).stem, 'imported')

    page.locator('#search').fill('Reader Alpha')
    action(page, 'export-share', 'header').click()
    page.locator('#shareResults input').check()
    action(page, 'share-confirm').click()
    with page.expect_download() as downloaded:
        action(page, 'share-download').click()
    package = json.loads(downloaded.value.path().read_text(encoding='utf-8'))
    assert [item['title'] for item in package['items']] == ['Reader Alpha']


def check_committed_import(page, submit, endpoint, title, count_field):
    writes = []

    def record_import(request):
        if request.method == 'POST' and urlsplit(request.url).path == endpoint:
            writes.append(request)

    button = action(page, submit, '#modal')
    expect(button).to_be_enabled()
    page.on('request', record_import)
    page.route('**/api/items', lambda route: route.fulfill(status=503), times=1)
    try:
        with page.expect_response('**' + endpoint) as imported:
            button.click()
        assert imported.value.ok and imported.value.json()[count_field] == 1
        retry = action(page, 'retry-library-sync')
        expect(retry).to_be_visible()
        with page.expect_response('**/api/items') as reread:
            retry.click()
        assert reread.value.ok and reread.value.request.method == 'GET'
        assert any(item['title'] == title for item in reread.value.json()['items'])
        expect(retry).to_be_hidden()
        assert len(writes) == 1, writes
    finally:
        page.remove_listener('request', record_import)
    expect(page.locator('#modal')).to_be_hidden()


def install_checks(page, files, version):
    settings(page, 'workspace')
    expect(page.locator('#settings-workspace dd').first).to_be_visible()
    expect(action(page, 'workspace-choose')).to_be_enabled()
    status = page.evaluate('window.pywebview.api.workspace_info()')
    if Path(status['path']).resolve() != (files.parent / 'library').resolve():
        raise RuntimeError(f'WebView2 is connected to the wrong library: {status["path"]}')
    page.locator('[data-section="update"]').click()
    expect(page.locator('#update-version')).to_have_text(version)
    page.keyboard.press('Escape')


def run(page, files, version=None, *, mode='source', base_url=''):
    resources = {}
    errors = []
    startup_reads = []

    def record(response):
        if '/static/' in response.url:
            resources[response.url.split('/static/', 1)[1]] = (response.status, response.headers.get('content-type', ''))

    page.on('response', record)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('request', lambda request: startup_reads.append(request.url)
            if request.method == 'GET' and request.url.endswith('/api/items') else None)
    page.goto(base_url + '/')
    if base_url and page.url != base_url + '/':
        raise RuntimeError(f'Unexpected installed page: {page.url}')
    ready(page)
    assert len(startup_reads) == 1, startup_reads
    enter_workspace(page, allow_empty=True)
    if mode == 'desktop':
        install_checks(page, files, version)
        response = page.request.get(base_url + '/api/items')
        assert response.ok
        ids = {paper['title'].split()[-1]: paper['id'] for paper in response.json()['items'] if paper['title'].startswith('Reader ')}
        assert set(ids) == {'Alpha', 'Beta', 'Missing'}, ids
        expect(page.locator('html')).to_have_attribute('data-theme', 'light')
    else:
        settings(page, 'workspace')
        expect(page.locator('#settings-workspace')).to_contain_text('请在 Windows 桌面版管理工作区')
        page.keyboard.press('Escape')
        if page.request.get(base_url + '/api/items').json()['items'] != []:
            raise RuntimeError('Expected a fresh fixture library')
        ids = seed(page, files)
        page.reload()
        ready(page)
        complete_entry_search(page)
        if mode == 'source':
            check_reconnect(page)
            check_keyboard(page, ids)
            check_list_settings_focus(page)

    with fake_model() as (url, _):
        response = page.request.put(base_url + '/api/settings/ai',
                                    data={'baseUrl': url, 'model': 'fixture', 'apiKey': 'fixture-key'})
        assert response.ok, response.text()
        page.reload()
        ready(page)
        open_pdf(page, ids, 'Alpha')
        expect(page.locator('.rtext').first).to_contain_text('Alpha Page 1')
        note = page.locator('#readerNote')
        if mode == 'desktop':
            expect(note).to_have_value('Phase 6 browser note')
        with page.expect_response(lambda r: f'/api/items/{ids["Alpha"]}' in r.url and r.request.method == 'PATCH') as saved:
            note.fill('Phase 6 desktop note' if mode == 'desktop' else 'Phase 6 browser note')
        assert saved.value.ok
        page.keyboard.press('Escape')
        page.keyboard.press('Escape')
        page.locator('#search').fill('')
        action(page, 'multi-ai-open').click()
        ask(page, '#chatInput', 'Citation marker gamma')
        page.locator('#multiAiPanel .aitext [data-act="cite"]').click()
        expect(page.locator('#readerPage')).to_have_text('3 / 4')
        action(page, 'reader-close', '#reader').click()

    check_transfer(page, files, mode)
    check_resources(resources)
    assert not errors, errors
    print(f'{mode}: startup, MIME, settings, note, citation, import recovery, and export passed')


@contextmanager
def occupied_port():
    requests = []

    class OtherInstance(BaseHTTPRequestHandler):
        def reject(self):
            requests.append((self.command, self.path))
            self.send_error(503)

        do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = reject

    with ThreadingHTTPServer(('127.0.0.1', 0), OtherInstance) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield server.server_port
        finally:
            server.shutdown()
            thread.join()
            if requests:
                raise RuntimeError(f'Unexpected requests to the occupied port: {requests}')


def read_json(url):
    with urlopen(url, timeout=1) as response:
        return json.load(response)


def wait_until(process, check, description):
    deadline = monotonic() + 45
    while process.poll() is None and monotonic() < deadline:
        try:
            result = check()
            if result:
                return result
        except OSError:
            pass
        sleep(0.25)
    raise RuntimeError(f'{description} not ready (PID {process.pid}, exit {process.poll()})')


def owned_url(process, preferred, version):
    # Match Uvicorn's IPv4 listener to the exact process handle we started.
    for line in subprocess.check_output(['netstat', '-ano', '-p', 'TCP']).splitlines():
        parts = line.split()
        if (len(parts) != 5 or parts[0] != b'TCP' or parts[2] != b'0.0.0.0:0'
                or int(parts[-1]) != process.pid or not parts[1].startswith(b'127.0.0.1:')):
            continue
        port = int(parts[1].split(b':')[-1])
        if preferred <= port < preferred + 20:
            url = f'http://127.0.0.1:{port}'
            health = read_json(url + '/api/health')
            if health.get('app') == 'Colophon' and health.get('version') == version and health.get('ok') is True:
                return url
    return None


@contextmanager
def launched_app(executable, env, *args):
    with subprocess.Popen([str(executable), *args], cwd=executable.parent, env=env) as process:
        try:
            yield process
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=15)


def run_installed(args):
    executable = args.installed_exe.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix='colophon-phase6-installed-', dir=args.temp_dir) as temp:
        temp = Path(temp).resolve()
        library, files, appdata = temp / 'library', temp / 'inputs', temp / 'appdata'
        files.mkdir()
        env = dict(os.environ, LOCALAPPDATA=str(appdata), COLOPHON_LIBRARY=str(library))
        env.pop('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', None)
        with sync_playwright() as playwright, occupied_port() as preferred:
            port_args = ('--port', str(preferred))
            with launched_app(executable, env, *port_args, '--browser', '--no-browser') as process:
                url = wait_until(process, lambda: owned_url(process, preferred, args.version), 'Browser-mode server')
                if url == f'http://127.0.0.1:{preferred}' or not (library / 'library.db').is_file():
                    raise RuntimeError('Expected the child server to use the isolated library and a fallback port')
                browser = playwright.chromium.launch(executable_path=args.browser_path)
                try:
                    run(browser.new_page(base_url=url, accept_downloads=True), files, mode='browser', base_url=url)
                finally:
                    browser.close()

            config = appdata / 'ColophonSettings' / 'workspace.json'
            config.parent.mkdir(parents=True, exist_ok=True)
            config.write_text(json.dumps({'path': str(library)}), encoding='utf-8')
            del env['COLOPHON_LIBRARY']
            with socket.socket() as sock:
                sock.bind(('127.0.0.1', 0))
                debug_port = sock.getsockname()[1]
            env['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = f'--remote-debugging-port={debug_port}'
            cdp = f'http://127.0.0.1:{debug_port}'
            with launched_app(executable, env, *port_args) as process:
                url = wait_until(process, lambda: owned_url(process, preferred, args.version), 'Desktop server')
                wait_until(process, lambda: any(target.get('url') == url + '/' for target in read_json(cdp + '/json/list')),
                           'Desktop WebView2 page')
                browser = playwright.chromium.connect_over_cdp(cdp)
                page = next(page for context in browser.contexts for page in context.pages if page.url == url + '/')
                # Finish the native window's first navigation before counting the test navigation.
                ready(page)
                run(page, files, args.version, mode='desktop', base_url=url)
        with closing(sqlite3.connect((library / 'library.db').as_uri() + '?mode=ro', uri=True)) as connection:
            assert connection.execute('PRAGMA quick_check').fetchone() == ('ok',)
        print('Installed modes shared the isolated library; SQLite quick_check passed; no requests reached the occupied port')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--installed-exe', type=Path, help='Path to the installed Colophon.exe on Windows')
    parser.add_argument('--version', help='Expected installed version')
    parser.add_argument('--browser-path', help='Path to Chromium (defaults to Playwright Chromium)')
    parser.add_argument('--temp-dir', type=Path, help='Parent directory for the isolated temporary library')
    args = parser.parse_args()
    if args.installed_exe:
        if sys.platform != 'win32' or not args.version:
            parser.error('--installed-exe requires Windows and --version')
        run_installed(args)
    else:
        if args.version:
            parser.error('--version requires --installed-exe')
        source_main(run, phase=6, args=args)


if __name__ == '__main__':
    main()
