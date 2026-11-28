# VictoriaDesk Plus (userscript)

A ResultsDesk-style live results app for the 28 November 2026 Victorian state election. It adds a **VictoriaDesk** button to the Victorian Electoral Commission's results pages (`vec.vic.gov.au/results/2026-results/...`) and opens a full-screen app: statewide party table and seats, a district map (margin shading, click to zoom), a district panel with first preferences and two-candidate-preferred, a sortable Districts table, a Trends chart, light/dark mode, and a phone layout.

## Install
1. Install Tampermonkey.
2. Open https://raw.githubusercontent.com/Ethan-TK/victoria-plus/main/victoria-plus.user.js and choose **Install**.
3. Open https://www.vec.vic.gov.au/results/2026-results/district-election-page and tap **VictoriaDesk** (bottom right).

## How it works
- Everything runs in your browser. The numbers are read from the VEC's own district result pages (same site, no cross-site requests, no server): one page per district, gently spaced, a full pass every 2.5 minutes while the app is open. If the VEC starts limiting requests the app backs off for 5 minutes. Results are provisional, as published. The Trends chart covers the time the app has been open on this browser.
- Leaders use two-candidate-preferred once it has votes, first preferences until then.
- Boundaries are embedded: Vicmap Admin *State Assembly* polygons, Victorian Electoral Commission, CC BY 4.0, thinned for display (`tools/convert_boundaries.py`).
- Build: `node build.js` (bump `VERSION` for every update).

Not affiliated with the Victorian Electoral Commission.
