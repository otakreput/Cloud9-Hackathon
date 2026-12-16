# Operator Scout

A local VALORANT scouting console for reviewing match aggregates, comparing six Operator scenarios and testing a hypothetical round. The layout follows the selected [Analyst Console mockup](../docs/mockups/mockup-1-analyst-console.png). The [UI/UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) dashboard guidance informed chart focus, scan order and responsive testing. [Frontend Design](https://github.com/anthropics/claude-plugins-official/blob/main/plugins/frontend-design/skills/frontend-design/SKILL.md) informed the map-first composition and visual review. The app uses the project’s Barlow typefaces, red selection states and heat ramp. Secondary text is slightly lighter for contrast.

## Run locally

Use Node 24 and npm from this folder. The included sample data and assets work without the Python pipeline.

```powershell
npm ci
npm run dev
```

Open the local address Vite prints. To use a remote or local model server at a different address, set `VITE_API_URL` in `.env.local` before starting Vite. The default is `http://localhost:8000`. Only pressing **Run simulation** sends the editable round to that server. A slow or unavailable server falls back to the saved barrier-drop view after at most eight seconds.

| Action | Control |
| --- | --- |
| Select a side | A for attack, D for defence |
| Select a scenario | 1–3 for attack and 4–6 for defence, in phase order |
| Inspect an area | Hover or focus its marker, then click or press Enter for advice |
| Inspect the chart | Focus a bar and use the left and right arrows |
| Open a profile | Select a qualifying player or use Open profile |
| Share a view | Copy the browser URL. It records the map, side, phase, circuit, season and team. |
| Read the sample limitations | Click the sample-data notice under the map |
| Export | Download a viewport PNG or one-page landscape PDF from Export report |

Screens up to 1000 px wide put the map first and group the controls under Filters. The Utility and Both layers are reserved for future data.

## Data and assumptions

The [project contract](../AGENTS.md) defines the files in `public/data/`. The loader fetches the index once, then caches maps, opponents and player profiles on demand. Replace the contents with the Python export when available. The following commands regenerate **sample** files and refresh images, so use them before installing a production export.

```powershell
npm run assets
npm run sample-data
```

- The sample generator reads four aggregate summaries from `../outputs/`. It uses no raw matches, caches or models. It publishes 13 maps, 138 opponents, 99 team files, 30 player rows and 26 profiles. Team names are matched by aliases. A GC suffix is a circuit hint only.
- The summaries pool seasons and circuits. Only `all_all` is available. The default selects Ascent, defence, barrier drop, 100 Thieves GC and Operator mode. Missing opponent data uses the league for that map and side.
- Missing map bounds leave the sample grids in game space. Heat, markers and sightline traces **cannot identify precise positions**. Team views reuse league grids and shares with team timing counts. Positions are smoothed from the timing histogram. Shares cover a four-cell radius around separated peaks. The rays follow strong parts of the aggregate sightline field. Null callouts use “Zone”. Advice is associated with peaks in list order because the contract provides no spatial link.
- The 0–20 s, 20–40 s and 40 s+ buckets stand in for barrier drop, mid-round and post-plant. The summaries do not contain plant times. Low samples use half-opacity heat and an amber warning. Counts below eight over a whole map-side have no team file.
- The round curve is illustrative, scaled to the observed overall rate and side share of kills. Round-win estimates weight team rows by games. Agent game counts use a denominator compatible with rounded pick rates and agent wins use a neutral placeholder. Full-buy denominators are recovered from the two observed rates and total. Duel outcomes are unavailable, so the card shows a dash.
- Player rankings span all maps. Estimated player win rates reuse the pooled full-buy win rate. Profiles require 25 Op rounds. Their timing, spots and buy drivers use team or league timing, league hotspots and global mean absolute SHAP values. The simulator starts with an editable example lineup. Simulation n counts draws. Expected counts per simulated cell are not displayed as observed kill shares.
- Counter-Op text offers illustrative phase-specific actions. Ability cast counts and utility win rates are pooled across matches. The comparison describes an association and does not isolate individual ability effects.
- Map images use local minimaps when available and the VALORANT-API display icon as a fallback. The script also fetches map tab art and playable agent portraits from VALORANT-API. Chromium scales portraits to 96 px when installed.
- Exports use browser APIs only. The PNG embeds the current viewport and falls back to a labelled map view if the browser blocks SVG rasterisation. The PDF embeds a high-resolution image, so its text is not selectable. Optional alternatives if a maintained library becomes desirable are `html-to-image` 1.11.13 for DOM capture (315,082 bytes unpacked) and `jspdf` 4.2.1 for text or vector PDFs (30,192,058 bytes unpacked). Neither was added. Sizes are npm package sizes before dependencies.

## Checks

```powershell
npm run build
npm run lint
npm test
npx playwright install chromium
npx playwright test
```

Vitest checks the data contract, caching, grid cutoff and swapped-axis projection. Playwright checks the dashboard in Chromium, including navigation, unavailable filters, keyboard use, small screens, exports and the simulator. The model tests mock requests with `../outputs/sample_monte_carlo.json` and cover offline, timeout and malformed responses.

Fan project using aggregated GRID match data. Map and agent images: Riot Games. Not endorsed by Riot Games.
