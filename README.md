# PMD Move Editor

A dependency-free static editor for Pokémon Mystery Dungeon Blue Rescue Team's custom `pokemon_moves.txt`. It comes with your supplied 451 Pokémon/form blocks and the corrected Psywave-era `moves.json` catalog (415 records, 409 selectable named moves).

## Deploy for free on GitHub Pages

1. Sign in to GitHub in your browser. Create a **personal public** repository at https://github.com/new called `pmd-moves`. Initialize it with a README to create the `main` branch. Do not add collaborators with write access if you want to be the only publisher.
2. Extract the ZIP. In the repository's **Code > Add file > Upload files**, upload these seven files from the extracted directory (not the ZIP itself): `index.html`, `style.css`, `app.js`, `model.js`, `config.js`, `pokemon_moves.txt`, and `moves.json`. You may also upload `README.md`, `package.json`, and `tests/` if desired. Commit directly to `main`.
3. Go to **Settings > Pages** and, under **Build and deployment > Source**, choose **GitHub Actions**.
4. Upload the included `.github/workflows/pages.yml`. If the browser upload does not preserve hidden directories, use **Code > Add file > Create new file** and enter `.github/workflows/pages.yml` as the filename. Open the extracted YAML file in a text editor, copy its entire contents into GitHub's editor, and commit to `main`.
5. Open **Actions > Deploy PMD Move Editor**. The workflow should run when the file is committed; if needed, click **Run workflow**, choose `main`, and run it. After a successful deployment, the URL appears in **Settings > Pages** and on the deployment job, normally `https://YOUR-USERNAME.github.io/pmd-moves/`.

The included workflow only deploys on website-code or move-catalog changes (or a manual run). Publishing edits to `pokemon_moves.txt` does not trigger a new site deployment; the site reads the current file directly from the GitHub API. This avoids unnecessary builds. The Pages artifact contains a fallback snapshot for API outages.

If using a different branch or a custom domain, edit `config.js` (owner, repo, branch) and adjust the workflow's branch trigger. Default GitHub Pages project URLs detect owner and repository automatically. This implementation is intended for repositories owned by a personal GitHub account, not organizations.

## Enable owner editing

1. Open https://github.com/settings/personal-access-tokens/new (fine-grained personal access token).
2. Name the token, e.g. `PMD Move Editor`. Choose an expiration. Resource owner: your personal GitHub account. Repository access: **Only select repositories**, select `pmd-moves`.
3. Under repository permissions, set **Contents: Read and write**. Metadata read access is automatically included. Leave all other optional permissions at No access. Generate the token, then copy it to a secure password manager. Do not use a broad classic token or commit the token to the repo.
4. Visit the deployed Pages site and click **Unlock editing**. Paste the token. The editor checks the authenticated GitHub login against the repository owner and reads the latest file. GitHub enforces write access when the editor submits changes. A token without Contents write access will fail to publish even if it can unlock local editing.
5. Edit normally. The token is held only in the current tab's JavaScript memory; refreshing, closing or locking requires entering it again. Never embed a secret in `config.js`, HTML, cookies, localStorage, repository files, or the URL. Revoke the token from GitHub if it leaks. A repository Contents write token can change other repository files too, so keep this repository dedicated to the editor. Only use the token on your trusted deployed site.

No SSH keys, database, backend hosting or custom password system is required. The GitHub login used during repository/token setup is your normal account login. Anyone can view, search and export the published file, but they cannot publish changes without GitHub write authorization. Since the repository is public, anyone can copy or fork its contents. The site cannot prevent someone from altering their own browser's display.

## Using the site

- Main search: type a Pokémon or move name. Up to five results fit in the scrollable popup; arrows and Enter work as well. Select a move to filter to Pokémon that learn it; click a Pokémon to open a workspace. Matching moves are highlighted.
- Workspaces open at the front. Reopening one moves it to the front. Three columns on wide desktop windows, two on medium windows and one on narrow windows. Each workspace has a close button and independent level-up and TM lists.
- Unlock editing to add, remove, rename or reorder entries. A new level-up entry starts at level 1. Move fields offer browser autocomplete from `moves.json`. A completed move name is normalized to the catalog spelling (`Thunder Punch` becomes `Thunderpunch`, for example). Existing spelling is preserved unless edited.
- Level-up entries sort stably after finishing the level input (Enter or blur). Drag via the handle to another row. A downward move takes the previous entry's level and an upward move takes the subsequent entry's level. Equal-level rows retain their order. Up/down buttons offer equivalent reordering, including on touch devices. TM reordering does not change move names. Repeated level-up moves are allowed; duplicate TMs are rejected.
- All draft edits, open workspaces and list scroll positions save in browser localStorage. Tokens never go into localStorage. The owner draft survives a refresh but is only restored after unlocking again. Browser storage is not encrypted and clearing site data removes local drafts.
- Valid edits automatically publish after five seconds of inactivity (and at least 15 seconds between automatic commits). **Publish now** requests an immediate commit. A blank or unknown move, an invalid level, or a duplicate TM blocks the whole draft from publishing until corrected. A new blank row is therefore never published by itself. An actively focused entry is not published until its input is completed.
- Visitors load the latest GitHub file on open and check again every 90 seconds while the page is visible. **Refresh** requests it immediately. If the API fails, the site shows the last loaded data with an error; the initial fallback snapshot may be older. GitHub limits unauthenticated API calls, so excessively frequent polling or several tabs can hit that limit.
- The SHA of the last-read GitHub file is sent with every commit. If the file changes elsewhere, publication stops rather than overwriting those changes. Export the local draft before using **Discard local draft / reload**, then merge manually. Drafts are not automatically merged across browsers or devices. For a failed network request, use **Publish now** to retry. You can recover published versions from the file's GitHub commit history.
- **Export File** downloads the complete valid `pokemon_moves.txt` using the original species order, indented `Moves` and `TMs` headings, unindented entries and blank lines between species. It includes closed workspaces and all unmodified Pokémon. When unlocked, export uses your current local draft even if it has not published; when locked, it exports the last loaded published file. Export the file into your PMD project when rebuilding the ROM. The editor changes compatibility, not the available TM items or move definitions.

## Update game data

To update `moves.json`, replace that file in the repository and commit it; the workflow redeploys the catalog. To import a newer `pokemon_moves.txt`, first finish/publish or export local drafts, then replace the repository file through GitHub. Subsequent refreshes read the new version. Ensure move names in both files correspond to the same ROM build. The file API uses Base64 and supports this file while it stays under 1 MB.

## Preview locally

In the extracted directory, run `py -m http.server 8000` on Windows (or `python3 -m http.server 8000` elsewhere), and open http://localhost:8000/. Without a configured owner/repo, this is a read-only preview. Fill `config.js` with the repository details if you deliberately want the local preview to edit live GitHub data. Do not open `index.html` through a file:// URL; browser module and fetch restrictions will prevent loading.

## Tests and limitations

Run `npm test` with Node.js 20+ to test the data model; no npm install is needed. Tests verify exact byte-for-byte round-trip of the supplied source, matching all existing move names, stable sorting, both drag directions, TM duplicate validation and search. `node --check app.js` checks JavaScript syntax. Both passed in the creation environment.

Optional browser integration: `py -m pip install playwright`, `py -m playwright install chromium`, then `py tests/browser_test.py` (use `python3` instead of `py` as appropriate). The script intercepts requests to a fictional GitHub site and API; it does not use a real token or repository. You can also specify `CHROMIUM_PATH` to use an installed Chromium executable. Browser navigation was blocked by the creation environment's browser policy, so this test has not completed successfully. Actual Pages deployment, live GitHub writes and browser interaction remain to be verified. The data model tests passed; no remote site was created or modified.

GitHub documentation: https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site and https://docs.github.com/en/rest/repos/contents .
