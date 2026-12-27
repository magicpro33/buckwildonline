# Buck Wild online

Buck Wild in the browser, served by Streamlit.

**Play on this PC:** double-click `Play in browser.bat`. The first run sets itself up and needs the internet and Python 3.10 or newer.

**Update the game:** put a new Godot web export in `web_export`, then run `python tools/pack_web.py`. If big files arrived in pieces in `web_export_parts`, run `python tools/join_parts.py` first.

**Host it on Streamlit Community Cloud:** put this folder in a GitHub repository, including `static`, and choose `app.py` as the main file. Streamlit's hosting page stops games from capturing the mouse, so the start screen there offers "Play in its own tab".

| File | What it does |
|---|---|
| `app.py` | The Streamlit app; shows the game across the whole page |
| `static/play.html` | Start screen, download bar and mouse handling |
| `static/game` | The packed game (made by `tools/pack_web.py`, don't edit) |
| `.streamlit/config.toml` | Streamlit settings |
