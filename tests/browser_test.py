"""Chromium integration test with a fake GitHub API; no live account or token needed."""
import base64
import hashlib
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ORIGINAL = (ROOT / 'pokemon_moves.txt').read_text(encoding='utf-8')


def main():
    url = 'https://test-owner.github.io/test-repo/'
    state = {'text': ORIGINAL, 'sha': 'initial', 'writes': 0}

    def api(route):
        request = route.request
        auth = request.headers.get('authorization')
        headers = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS'}

        def respond(payload, status=200):
            route.fulfill(status=status, headers=headers, content_type='application/json', body=json.dumps(payload))

        if request.method == 'OPTIONS':
            route.fulfill(status=204, headers=headers)

        elif request.url.endswith('/user'):
            respond({'login': 'test-owner' if auth == 'Bearer owner-token' else 'other-user'})

        elif request.method == 'PUT':
            payload = request.post_data_json

            if auth != 'Bearer owner-token':
                respond({'message': 'Forbidden'}, 403)
                return

            if payload['sha'] != state['sha']:
                respond({'message': 'Conflict'}, 409)
                return

            state['text'] = base64.b64decode(payload['content']).decode()
            state['sha'] = hashlib.sha1(state['text'].encode()).hexdigest()
            state['writes'] += 1
            respond({'content': {'sha': state['sha']}})

        else:
            respond({'type': 'file', 'encoding': 'base64', 'sha': state['sha'], 'content': base64.b64encode(state['text'].encode()).decode()})

    def config(route):
        route.fulfill(content_type='text/javascript', body="export const config={owner:'test-owner',repo:'test-repo',branch:'main',path:'pokemon_moves.txt',pollMs:90000,debounceMs:150,minimumCommitIntervalMs:0};")

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        context = browser.new_context(viewport={'width': 1600, 'height': 1000}, accept_downloads=True)
        def site(route):
            name = route.request.url.removeprefix(url).split('?')[0] or 'index.html'
            path = ROOT / name

            if name == 'config.js':
                config(route)

            elif path.is_file():
                route.fulfill(path=str(path))

            else:
                route.fulfill(status=404, body='Missing file')

        context.route(f'{url}**', site)
        context.route('https://api.github.com/**', api)
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(url)
        page.wait_for_function("document.querySelector('#status').textContent.includes('latest published')")

        def select(name):
            page.locator('#search').fill(name)
            page.locator('.result').filter(has=page.get_by_text(name, exact=True)).first.click()

        select('Charmander')
        select('Pikachu')
        select('Mew')
        assert page.locator('.workspace h2').all_text_contents() == ['Mew', 'Pikachu', 'Charmander']
        assert page.locator('.entry input').count() == 0
        page.locator('#search').fill('Psywave')
        page.locator('.result').filter(has=page.get_by_text('Psywave', exact=True)).click()
        assert page.locator('#filter').is_visible()
        assert page.locator('.result').count() >= 1
        page.locator('#clear-filter').click()

        def unlock(token):
            page.locator('#unlock').click()
            page.locator('#token').fill(token)
            page.locator('#submit-auth').click()

        unlock('other-token')
        page.wait_for_function("document.querySelector('#auth-error').textContent.includes('repository owner')")
        page.locator('#cancel-auth').click()
        unlock('owner-token')
        page.wait_for_function("document.querySelector('#mode').textContent.includes('Editing')")
        charm = page.locator('[data-pokemon="Charmander"]')
        moves = charm.locator('.list-panel').nth(0)
        moves.locator('.list-heading button').click()
        # Input value is a property; find the blank row directly by its current value.
        blank = moves.locator('input.move').evaluate_all('(els) => els.findIndex(e => e.value === "")')
        assert blank >= 0
        row = moves.locator('.entry').nth(blank)
        assert row.locator('.level').input_value() == '1'
        row.locator('.move').fill('Thunder Punch')
        row.locator('.move').press('Enter')
        assert row.locator('.move').input_value() == 'Thunderpunch'
        row.locator('.level').fill('22')
        row.locator('.level').press('Enter')
        levels = [int(s) for s in moves.locator('.level').evaluate_all('(els) => els.map(e => e.value)')]
        assert levels == sorted(levels)
        idx = levels.index(22)
        moved = moves.locator('.entry').nth(idx)
        old_prev = levels[idx - 1]
        moved.locator('.up').click()
        assert moves.locator('.entry').nth(idx - 1).locator('.move').input_value() == 'Thunderpunch'
        assert int(moves.locator('.entry').nth(idx - 1).locator('.level').input_value()) == old_prev
        # Exercise actual drag-and-drop in the opposite direction.
        moves.locator('.entry').nth(idx - 1).locator('.drag-handle').drag_to(moves.locator('.entry').nth(idx))
        assert moves.locator('.entry').nth(idx).locator('.move').input_value() == 'Thunderpunch'
        page.wait_for_function("document.querySelector('#status').textContent === 'Published to GitHub.'", timeout=10000)
        assert state['writes'] >= 1 and 'Thunderpunch' in state['text'].split('\n\n')[3]
        with page.expect_download() as download:
            page.locator('#export').click()
        assert download.value.suggested_filename == 'pokemon_moves.txt'
        assert Path(download.value.path()).read_text(encoding='utf-8') == state['text']
        page.locator('#unlock').click()
        assert page.locator('.entry input').count() == 0
        page.reload()
        page.wait_for_function("document.querySelector('#status').textContent.includes('latest published')")
        assert page.locator('.workspace h2').all_text_contents() == ['Mew', 'Pikachu', 'Charmander']
        assert page.locator('.entry input').count() == 0
        assert 'owner-token' not in page.evaluate('JSON.stringify(localStorage)')
        # Conflict: modify remote after unlocking, then make local change and assert it is retained.
        unlock('owner-token')
        page.wait_for_function("document.querySelector('#mode').textContent.includes('Editing')")
        state['sha'] = 'external-change'
        state['text'] = state['text'].replace('1 Tackle', '1 Scratch', 1)
        writes = state['writes']
        page.locator('[data-pokemon="Charmander"] .entry .level').first.fill('2')
        page.locator('[data-pokemon="Charmander"] .entry .level').first.press('Enter')
        page.wait_for_function("document.querySelector('#status').textContent.includes('Conflict:')", timeout=10000)
        assert state['writes'] == writes
        assert page.locator('#publish').is_disabled()
        page.locator('#unlock').click()
        unlock('owner-token')
        page.wait_for_function("document.querySelector('#status').textContent.includes('older file')")
        assert page.locator('#publish').is_disabled()
        assert not errors, errors
        browser.close()
    print('Browser integration passed: search, workspace order, read-only, owner authentication, add/edit, sorting, drag, publishing, export, persistence, conflict handling.')


if __name__ == '__main__':
    main()
