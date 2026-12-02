# Duncan Hall Room Pick

A static site that shows Duncan Hall in 3D and tracks the room-pick lottery: who picks in what order, which room each group picked or plans to pick, and who their roommates are.

There's no build step and no framework. It's plain HTML, CSS, and ES modules. three.js is vendored in `/vendor`, so the page doesn't load it from a CDN. Only the fonts come from Google Fonts, and the page still works without them.

```
index.html          page shell + import map
style.css           all styling
js/config.js        SHEET_CSV_URL, REFRESH_SECONDS, TITLE
js/rooms.js         floor plans (source of truth for rooms)
js/app.js           data loading, derived state, 3D scene, sidebar
data/picks.json     lottery data (used when no sheet is configured)
data/sample-sheet.csv  example sheet export (deliberately includes bad rows)
vendor/             three.js r170 (three.module.js, OrbitControls, CSS2DRenderer)
```

## Run it locally

ES modules need a web server, so opening the file directly won't work:

```
python -m http.server 8000
```

Then open http://localhost:8000.

## Deploy to GitHub Pages

1. Create an empty repository on GitHub, for example `duncan-room-pick`. Don't add a README or license.
2. Push this folder to it:
   ```
   git remote add origin https://github.com/<you>/duncan-room-pick.git
   git branch -M main
   git push -u origin main
   ```
3. On GitHub, go to **Settings → Pages**. Under **Build and deployment**, set **Source** to **Deploy from a branch**, **Branch** to `main`, and the folder to `/ (root)`, then click **Save**.
4. After a minute or so, the site is live at `https://<you>.github.io/duncan-room-pick/`.

All paths are relative, so the site works from that sub-path. The `.nojekyll` file tells Pages to serve the files as-is.

## Edit the floor plan (`js/rooms.js`)

Each room is one line: `[label, kind, x, y, w, h]`, on a grid where `x` is the column and `y` is the row.

- **Change a room type:** edit its `kind`. For example, `"Q"` becomes `"D"`.
- **Fix a position or size:** edit `x, y, w, h`. Rooms that touch are drawn with a small gap so the walls show.
- **Floors 1–3 share most rooms:** they come from `wings(f, { kinds: {...} })`. To change a room on only one floor, add an override, e.g. `wings("2", { kinds: { "04": "FY" } })`.
- **Room types and colors:** these live in `KINDS`. `cap` is the number of people the room holds, and `pickable: false` takes the room out of the lottery.
- **Quirky notes:** `QUIRKY` holds notes like "Super Double" that show in the room detail panel.

Room numbers in the pick data are matched against these labels. The match ignores case, so `146a` matches `146A`.

## Update the picks (`data/picks.json`)

```json
{ "title": "Duncan Hall Room Pick 2027", "updated": "2026-12-02T19:30:00-05:00",
  "groups": [
    { "pick": 7, "members": ["Name", "Name"], "status": "planning", "room": "146A", "backups": ["148"] }
  ] }
```

- `status` is `picked`, `planning`, or `waiting`.
- `room` holds the room a group picked, or the room it plans to pick. Leave it as `""` if there's no plan yet.
- After you commit and push, GitHub Pages redeploys in about a minute. Open pages pick up the change on their next refresh (every `REFRESH_SECONDS`).

The site works out the rest:

- **Room status:** taken / planned / conflict / open / unavailable.
- **On the clock:** the lowest pick number that hasn't picked yet.
- **Conflicts:** when two groups want the same room, the earlier pick is first in line and later picks are at risk.
- **Rooms left:** a count by room type.
- **Data warnings:** shown in the console and as a ⚠ badge. These cover a group too big for its room, a room number that isn't in `rooms.js`, and duplicate pick numbers.

## Hook up a Google Sheet (live updates without commits)

1. Make a sheet with a header row of `pick, members, status, room, backups`. Put each group on its own row. Separate members and backups with `;`, e.g. `Liam Carter; Owen Brooks`. See `data/sample-sheet.csv`.
2. In Google Sheets, open **File → Share → Publish to web**. Choose the tab, pick **Comma-separated values (.csv)**, click **Publish**, and copy the link. It looks like `https://docs.google.com/spreadsheets/d/e/.../pub?gid=0&single=true&output=csv`.
3. Paste that link into `js/config.js`:
   ```js
   export const SHEET_CSV_URL = "https://docs.google.com/spreadsheets/d/e/.../pub?output=csv";
   ```
4. Commit and push.

The page re-fetches the sheet every `REFRESH_SECONDS` without resetting the camera. Google caches published CSVs for a few minutes, so an edit can take up to about 5 minutes to show up. If the sheet can't be reached, the page falls back to `data/picks.json` and shows a warning badge.

## Using the site

- **Toolbar:**
  - Floor: All / 1 / 2 / 3.
  - Color: Availability or Room type.
  - Camera: 3D orbit or top-down. Top-down view pans with drag.
- **Rooms:** hover a room for a quick summary, or click it for details. Click empty space or press Esc to clear.
- **Lottery list:** click a group to fly to its room. Its backup rooms get a light gold footprint.
- **Deep links:** `?room=146A` or `?group=6`. The URL updates as you select things.
- **Console:** `window.duncan` exposes the parsed state for debugging.
