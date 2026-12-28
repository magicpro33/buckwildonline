"""Buck Wild, played in the browser through Streamlit.

The game is a web page in ./static (play.html plus ./static/game). Streamlit's
own iframe element blocks mouse capture, which the camera needs, so this small
component adds the frame itself.
"""

from pathlib import Path

import streamlit as st

GAME = Path(__file__).parent / "static" / "game" / "manifest.json"

st.set_page_config(page_title="Buck Wild", page_icon="🐾", layout="wide")

st.html(
    """<style>
    header[data-testid="stHeader"], footer { display: none !important; }
    .stMainBlockContainer, .block-container { padding: 0 !important; max-width: 100% !important; }
    .stApp, .stMain { overflow: hidden !important; }
    </style>"""
)

if not GAME.exists():
    st.error("The game files are missing. Run `python tools/pack_web.py` to add them.")
    st.stop()

game_frame = st.components.v2.component(
    "buckwild_game",
    html='<div id="slot"></div>',
    css="#slot iframe { position: fixed; inset: 0; width: 100vw; height: 100vh; height: 100dvh; border: 0; background: #0d0f0c; }",
    js="""
export default function ({ parentElement }) {
  const slot = parentElement.querySelector("#slot");
  if (slot.firstChild) return;            // a rerun must not restart the game
  const base = location.pathname.replace(/[^/]*$/, "");
  const frame = document.createElement("iframe");
  frame.title = "Buck Wild";
  frame.allow = "autoplay; fullscreen; gamepad; keyboard-map";
  frame.src = new URL(base + "app/static/play.html", location.origin).href;
  frame.addEventListener("load", () => frame.focus());
  slot.appendChild(frame);
}
""",
    isolate_styles=False,
)
game_frame(key="game", height="stretch")
