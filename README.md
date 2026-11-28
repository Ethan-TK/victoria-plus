# Victoria 2026 results map (userscript)

A live map of the 88 Victorian Legislative Assembly districts for the 28 November 2026 state election. It adds a **Results map** button to the Victorian Electoral Commission's results pages (`vec.vic.gov.au/results/2026-results/...`). Tap a district for its first preferences and two-candidate-preferred count.

## Install
1. Install Tampermonkey.
2. Tampermonkey → Create a new script → replace everything with the contents of `victoria-plus.user.js` → Save.
3. Open https://www.vec.vic.gov.au/results/2026-results/district-election-page and tap **Results map** (bottom right).

## How it works
- Boundaries are embedded (Vicmap Admin *State Assembly* polygons, Victorian Electoral Commission, CC BY 4.0, thinned for display). Rebuild with `python -I tools/convert_boundaries.py <folder with the .shp/.dbf> && node build.js`.
- Results are read from the VEC's own district result pages (same site, so no cross-site requests): one page per district, about four a second, a full pass every 2.5 minutes while the map is open. Leaders use two-candidate-preferred once it has votes, first preferences before that. Results are provisional, as published.
- Bump `VERSION` in `build.js` for every update.

Not affiliated with the Victorian Electoral Commission.
