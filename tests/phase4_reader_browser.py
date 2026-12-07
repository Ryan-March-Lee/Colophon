"""Verify the PDF reader and AI panels in Edge/Chromium with an isolated library and model."""

import json
import re
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Thread

import pymupdf
from playwright.sync_api import expect

from phase2_transfer_browser import complete_entry_search, fixtures, items, main


@contextmanager
def fake_model():
    release = Event()

    class Model(BaseHTTPRequestHandler):
        def do_POST(self):
            assert self.path == '/v1/chat/completions'
            payload = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            prompt = payload['messages'][-1]['content']
            if 'delayed model answer' in prompt:
                release.wait(timeout=12)
            citation = re.search(r'^\[(\d+)\] Reader Alpha[^\n]* · 第 3 页$', prompt, re.M)
            answer = 'Fixture citation answer [' + citation[1] + ']' if citation else 'Fixture single answer'
            if 'delayed model answer' in prompt:
                answer = 'Fixture single answer\n' + '\n'.join(f'Answer line {n}' for n in range(100))
            status, data = (200, {'choices': [{'message': {'content': answer}}]})
            if 'fixture model failure' in prompt:
                status, data = (503, {'error': {'message': 'Intentional fixture error'}})
            content = json.dumps(data).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(('127.0.0.1', 0), Model) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}/v1', release
        finally:
            release.set()
            server.shutdown()
            thread.join()


def seed(page, files):
    package = json.loads((fixtures / 'sample-share.colophon.json').read_text(encoding='utf-8'))
    seed_item = package['items'][0]
    package['tags'] = [{'id': 'phase4-tag', 'name': 'Reader fixture', 'group_id': None}]
    package['items'] = [dict(seed_item, id=label, title='Reader ' + label, doi='10.1234/reader-' + label,
                            orgs=['Test Lab'], tag_ids=['phase4-tag'])
                        for label in ('Alpha', 'Beta', 'Missing')]
    path = files / 'phase4.colophon.json'
    path.write_text(json.dumps(package), encoding='utf-8')
    url = '/api/share/import'
    headers = {'X-Colophon-Import': '1'}
    preview = page.request.post(url, data={'path': str(path)}, headers=headers)
    assert preview.ok, preview.text()
    result = page.request.post(url, data={'path': str(path), 'token': preview.json()['token']}, headers=headers)
    assert result.ok, result.text()
    ids = {paper['title'].split()[-1]: paper['id'] for paper in items(page)}
    assert set(ids) == {'Alpha', 'Beta', 'Missing'}, ids
    for label, count in (('Alpha', 4), ('Beta', 2)):
        with pymupdf.open() as pdf:
            for number in range(1, count + 1):
                pdf.new_page(width=600, height=800).insert_text((70, 100),
                    f'{label} Page {number}: ' + ('Citation marker gamma. ' if number == 3 else 'Ordinary page. ')
                    + 'This fixture has enough text for a searchable passage in the local library.', fontsize=11)
            data = pdf.tobytes()
        result = page.request.post(f'/api/items/{ids[label]}/file', multipart={
            'file': {'name': label + '.pdf', 'mimeType': 'application/pdf', 'buffer': data},
        })
        assert result.ok, result.text()
    return ids


def ready(page):
    expect(page.locator('html')).to_have_attribute('data-app-startup', 'ready')


def action(page, name, scope=''):
    return page.locator(f'{scope} [data-act="{name}"]'.strip())


def open_pdf(page, ids, label, *, filter_results=True):
    if filter_results:
        page.locator('#search').fill('Reader ' + label)
    item = page.locator(f'#papers [data-act="select"][data-id="{ids[label]}"]')
    expect(item).to_be_visible()
    item.click()
    action(page, 'open-pdf', '#detail').click()


def check_pdf(page, ids):
    body = page.locator('#readerBody')
    status = page.locator('#readerPage')
    open_pdf(page, ids, 'Missing')
    expect(action(page, 'reader-attach')).to_be_visible()
    expect(page.locator('#readerNote')).to_be_hidden()
    page.keyboard.press('Escape')
    expect(action(page, 'open-pdf', '#detail')).to_be_focused()

    alpha_file = f'**/api/items/{ids["Alpha"]}/file'
    for response, text in [({'status': 404}, '这条文献缺少 PDF'),
                           ({'body': b'not a PDF', 'content_type': 'application/pdf'}, '这个 PDF 打不开')]:
        page.route(alpha_file, lambda route: route.fulfill(**response), times=1)
        open_pdf(page, ids, 'Alpha')
        expect(body).to_contain_text(text)
        expect(page.locator('#readerNote')).to_be_hidden()
        page.keyboard.press('Escape')

    page.context.grant_permissions(['clipboard-read', 'clipboard-write'])
    open_pdf(page, ids, 'Alpha')
    expect(status).to_have_text('1 / 4')
    expect(body.locator('.rpage-wrap canvas').first).to_be_visible()
    text_layer = body.locator('.rpage-wrap[data-page="1"] .rtext span').first
    expect(text_layer).to_contain_text('Alpha Page 1')
    text_layer.evaluate('el => { const range = document.createRange(); range.selectNodeContents(el); '
                        'const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); }')
    page.keyboard.press('Control+c')
    assert 'Alpha Page 1' in page.evaluate('navigator.clipboard.readText()')
    page.evaluate('getSelection().removeAllRanges()')

    body.press('ArrowRight')
    expect(status).to_have_text('2 / 4')
    page.wait_for_function("Math.abs(document.querySelector('#readerBody').scrollTop - "
                           "(document.querySelector('[data-page=\"2\"]').offsetTop - 8)) <= 1")
    body.evaluate('el => el.scrollTop = el.querySelector(\'[data-page="3"]\').offsetTop')
    expect(status).to_have_text('3 / 4')
    body.dispatch_event('wheel', {'ctrlKey': True, 'deltaY': -100, 'clientX': 200, 'clientY': 280})
    expect(page.locator('#readerZoom')).to_have_text('115%')
    tag_library = action(page, 'rt-open-lib', '#reader')
    reader = page.locator('#reader')
    scroll_top = body.evaluate('el => el.scrollTop')
    pdf_page = body.locator('.rpage-wrap[data-page="3"]').element_handle()
    for dismiss in (action(page, 'close-settings').click, lambda: page.keyboard.press('Escape')):
        tag_library.click()
        expect(page.locator('#settings-tags')).to_be_visible()
        expect(reader).to_be_visible()
        expect(reader).to_have_attribute('inert', '')
        expect(status).to_have_text('3 / 4')
        expect(page.locator('#readerZoom')).to_have_text('115%')
        assert body.evaluate('el => el.scrollTop') == scroll_top
        dismiss()
        expect(page.locator('#modal')).to_be_hidden()
        expect(reader).not_to_have_attribute('inert', '')
        expect(tag_library).to_be_focused()
        expect(status).to_have_text('3 / 4')
        expect(page.locator('#readerZoom')).to_have_text('115%')
        assert body.evaluate('el => el.scrollTop') == scroll_top
        assert pdf_page.evaluate('el => el.isConnected')
    action(page, 'reader-fit').click()
    expect(page.locator('#readerZoom')).to_have_text('适应宽度')
    action(page, 'reader-rotate').click()
    expect(body.locator('.rtext').first).to_have_attribute('data-main-rotation', '90')
    width = body.locator('.rpage-wrap').first.evaluate('el => el.offsetWidth')
    page.set_viewport_size({'width': 940, 'height': 720})
    page.wait_for_function('(width) => document.querySelector(".rpage-wrap").offsetWidth !== width', arg=width)
    page.set_viewport_size({'width': 1280, 'height': 720})
    # A note is a sidebar control; reader shortcuts must not consume its arrow keys.
    note = page.locator('#readerNote')
    note.fill('Saved while reading')
    current = status.inner_text()
    note.press('ArrowLeft')
    expect(note).to_be_focused()
    expect(status).to_have_text(current)
    action(page, 'reader-next').click()
    saved = page.evaluate('(id) => localStorage.getItem("colophon:pos:" + id)', ids['Alpha'])
    canvas = body.locator('canvas').first.element_handle()
    action(page, 'reader-close', '#reader').click()
    assert canvas.evaluate('el => !el.isConnected && el.width === 0 && el.height === 0')
    expect(body.locator('.rpage-wrap')).to_have_count(0)
    open_pdf(page, ids, 'Alpha')
    expect(status).to_have_text(f'{saved} / 4')
    expect(note).to_have_value('Saved while reading')
    action(page, 'reader-close', '#reader').click()
    print('PDF: missing and corrupt files, pages, text copy, zoom, rotation, resize, position and canvas release passed')


def ask(page, input_selector, question):
    composer = page.locator(input_selector)
    composer.fill(question)
    with page.expect_request('**/api/ai/ask') as sent:
        composer.press('Enter')
    return sent.value.post_data_json


def check_reader_focus(page, ids):
    open_pdf(page, ids, 'Alpha')
    expect(page.locator('#readerPage')).to_have_text('1 / 4')
    app = page.locator('#app')
    reader = page.locator('#reader')
    close_reader = action(page, 'reader-close', '#reader')
    launch_ai = action(page, 'reader-ai-open')
    expect(app).to_have_attribute('inert', '')
    expect(page.locator('.topbar')).to_have_attribute('inert', '')
    close_reader.focus()
    page.keyboard.press('Shift+Tab')
    expect(launch_ai).to_be_focused()
    page.keyboard.press('Tab')
    expect(close_reader).to_be_focused()
    launch_ai.click()
    configure = action(page, 'open-settings', '#readerAiPanel')
    close_ai = action(page, 'reader-ai-close')
    expect(configure).to_be_focused()
    page.keyboard.press('Tab')
    expect(close_ai).to_be_focused()
    page.keyboard.press('Shift+Tab')
    expect(configure).to_be_focused()
    configure.press('Enter')
    expect(reader).to_have_attribute('inert', '')
    expect(page.locator('.settings-nav [data-section="model"]')).to_be_focused()
    page.keyboard.press('Escape')
    expect(reader).not_to_have_attribute('inert', '')
    expect(configure).to_be_focused()
    page.keyboard.press('Escape')
    expect(launch_ai).to_be_focused()
    page.keyboard.press('Escape')
    expect(reader).to_be_hidden()
    expect(app).not_to_have_attribute('inert', '')
    expect(page.locator('.topbar')).not_to_have_attribute('inert', '')
    expect(action(page, 'open-pdf', '#detail')).to_be_focused()
    print('Keyboard: both tab directions and settings, question panel, and reader focus restoration passed')


def check_single(page, ids, release):
    panel = page.locator('#readerAiPanel')
    input_selector = '#readerAiInput'
    open_pdf(page, ids, 'Alpha')
    page.locator('#readerBody').press('a')
    expect(page.locator(input_selector)).to_be_focused()
    payload = ask(page, input_selector, 'delayed model answer')
    assert payload['itemIds'] == [ids['Alpha']] and payload['includeCitations']
    page.keyboard.press('Escape')
    expect(action(page, 'reader-ai-open')).to_be_focused()
    page.keyboard.press('Escape')
    expect(page.locator('#reader')).to_be_hidden()
    open_pdf(page, ids, 'Beta')
    expect(page.locator('#readerPage')).to_have_text('1 / 2')
    action(page, 'reader-ai-open').click()
    with page.expect_response('**/api/ai/ask') as response:
        release.set()
    assert response.value.ok and response.value.json()['citations'] == []
    conversation = response.value.json()['conversationId']
    expect(panel).not_to_contain_text('Fixture single answer')
    expect(page.locator(input_selector)).to_be_focused()
    action(page, 'reader-close', '#reader').click()
    open_pdf(page, ids, 'Alpha')
    action(page, 'reader-ai-open').click()
    expect(panel).to_contain_text('Fixture single answer')
    expect(panel).to_contain_text('已发送 1/1 篇')
    expect(panel.locator('[data-act="cite"]')).to_have_count(0)
    messages = page.locator('#readerAiMsgs')
    assert messages.evaluate('el => el.scrollTop > 40 && el.scrollHeight - el.clientHeight - el.scrollTop <= 1')
    messages.evaluate('el => el.scrollTop = 20')
    page.keyboard.press('Escape')
    action(page, 'reader-ai-open').click()
    assert messages.evaluate('el => el.scrollTop') == 20
    action(page, 'reader-close', '#reader').click()
    open_pdf(page, ids, 'Beta')
    expect(page.locator('#readerPage')).to_have_text('1 / 2')
    action(page, 'reader-ai-open').click()
    expect(panel).not_to_contain_text('Fixture single answer')
    action(page, 'reader-close', '#reader').click()
    open_pdf(page, ids, 'Alpha')
    action(page, 'reader-ai-open').click()
    assert messages.evaluate('el => el.scrollTop') == 20
    payload = ask(page, input_selector, 'fixture model failure')
    assert payload['conversationId'] == conversation
    expect(panel).to_contain_text('Intentional fixture error')
    expect(page.locator(input_selector)).to_be_focused()
    action(page, 'reader-ai-clear').click()
    expect(panel).not_to_contain_text('Fixture single answer')
    ask(page, input_selector, 'Citation marker gamma')
    citation = panel.locator('.aitext [data-act="cite"]')
    expect(citation).to_have_attribute('data-page', '3')
    citation.click()
    expect(page.locator('#readerPage')).to_have_text('3 / 4')
    action(page, 'reader-close', '#reader').click()
    print('Single-paper AI: captured scope, delayed response isolation, scroll recovery, retry UI and focus passed')


def check_list_draft(page):
    search = page.locator('#search')
    launch = action(page, 'multi-ai-open')
    chat = page.locator('#chatInput')
    search.fill('')
    launch.click()
    chat.fill('Question still in progress')
    page.keyboard.press('Escape')
    launch.click()
    expect(chat).to_have_value('Question still in progress')
    search.fill('Reader')
    expect(chat).to_have_value('Question still in progress')
    search.fill('Reader Alpha')
    expect(chat).to_have_value('')
    search.fill('')
    expect(chat).to_have_value('')
    page.keyboard.press('Escape')
    print('List AI draft: same-scope close and redraw preserve the draft; changing scope discards it')


def check_citations(page, ids):
    panel = page.locator('#multiAiPanel')
    reader = page.locator('#reader')
    status = page.locator('#readerPage')
    citation = panel.locator('.aitext [data-act="cite"]')
    page.locator('#search').fill('')
    action(page, 'multi-ai-open').click()
    payload = ask(page, '#chatInput', 'Citation marker gamma')
    assert set(payload['itemIds']) == set(ids.values()) and payload['includeCitations']
    expect(citation).to_have_attribute('data-page', '3')
    expect(page.locator('#chatInput')).to_have_value('')
    citation.click()
    expect(status).to_have_text('3 / 4')
    expect(action(page, 'open-pdf', '#detail')).to_have_attribute('data-id', ids['Alpha'])
    action(page, 'reader-close', '#reader').click()
    page.reload()
    ready(page)
    action(page, 'multi-ai-open').click()
    expect(panel).to_contain_text('Fixture citation answer')
    expect(panel).to_contain_text('已发送 3/3 篇')
    expect(citation).to_have_attribute('data-page', '3')
    saved = page.evaluate('JSON.parse(localStorage.getItem("colophon:conv"))')
    page.route('**/api/ai/ask', lambda route: route.fulfill(content_type='text/html', body='Not JSON'), times=1)
    payload = ask(page, '#chatInput', 'Malformed response')
    assert payload['conversationId'] == saved['id']
    expect(panel.locator('.aierr')).to_contain_text('问答服务返回了无效的回答')
    expect(page.locator('#chatInput')).to_be_focused()
    assert page.evaluate('JSON.parse(localStorage.getItem("colophon:conv"))') == saved

    # Invoke the list citation while the same PDF is already open, without closing the reader.
    # The reader covers the list, so invoke this event through the DOM.
    page.keyboard.press('Escape')
    open_pdf(page, ids, 'Alpha', filter_results=False)
    expect(status).to_have_text('3 / 4')
    page.locator('#readerBody').press('ArrowLeft')
    expect(status).to_have_text('2 / 4')
    first_page = page.locator('#readerBody .rpage-wrap').first.element_handle()
    action(page, 'multi-ai-open').evaluate('el => el.click()')
    citation.evaluate('el => el.click()')
    expect(status).to_have_text('3 / 4')
    assert first_page.evaluate('el => el.isConnected')
    action(page, 'reader-close', '#reader').click()
    action(page, 'multi-ai-open').click()

    # Hold the first getPage call after the real PDF has loaded, then reopen the same paper.
    # Resolve the original task only after the new reader is ready; it must not jump to page 3.
    page.evaluate('''id => {
      localStorage.setItem('colophon:pos:' + id, '1');
      const original = window.pdfjsLib;
      window.pdfjsLib = {...original, getDocument(params) {
        const task = original.getDocument(params);
        task.promise.then(doc => {
          if (!params.url.includes(id) || window.releasePage) return;
          const page = doc.getPage.bind(doc);
          doc.getPage = async n => {
            const proxy = await page(n);
            await new Promise(resolve => { window.releasePage = resolve; });
            return proxy;
          };
        }).catch(() => {});
        return task;
      }};
    }''', ids['Alpha'])
    citation.click()
    page.wait_for_function('Boolean(window.releasePage)')
    expect(status).to_have_text('– / –')
    action(page, 'reader-close', '#reader').click()
    expect(reader).to_be_hidden()
    open_pdf(page, ids, 'Beta', filter_results=False)
    expect(status).to_have_text('1 / 2')
    action(page, 'reader-close', '#reader').click()
    open_pdf(page, ids, 'Alpha', filter_results=False)
    expect(status).to_have_text('1 / 4')
    page.evaluate('async () => { window.releasePage(); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); }')
    expect(status).to_have_text('1 / 4')
    assert page.evaluate('(id) => localStorage.getItem("colophon:pos:" + id)', ids['Alpha']) == '1'
    action(page, 'reader-close', '#reader').click()
    print('List AI: real history restore, citation selection, new and open PDF jumps, and stale jump cancellation passed')


def run(page, files):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    resources = {}
    page.on('response', lambda res: resources.update({res.url.split('/static/')[-1]:
        (res.status, res.headers.get('content-type', ''))}) if '/static/' in res.url else None)
    ids = seed(page, files)
    page.goto('/')
    ready(page)
    complete_entry_search(page)
    check_reader_focus(page, ids)
    with fake_model() as (base_url, release):
        result = page.request.put('/api/settings/ai', data={'baseUrl': base_url, 'model': 'fixture', 'apiKey': 'fixture-key'})
        assert result.ok, result.text()
        page.goto('/')
        ready(page)
        check_pdf(page, ids)
        check_single(page, ids, release)
        check_list_draft(page)
        check_citations(page, ids)
    for path in ('reader', 'pdf-document', 'pdf-pages', 'navigation', 'sidebar', 'tag-picker', 'missing-pdf'):
        assert resources[f'features/reader/{path}.mjs'][0] == 200
        assert 'javascript' in resources[f'features/reader/{path}.mjs'][1]
    for path in ('conversation', 'view', 'list-questions', 'reader-questions'):
        assert resources[f'features/ai/{path}.mjs'][0] == 200
        assert 'javascript' in resources[f'features/ai/{path}.mjs'][1]
    assert resources['vendor/pdfjs/pdf.worker.min.js'][0] == 200
    assert not errors, errors


if __name__ == '__main__':
    main(run, phase=4, description=__doc__)
