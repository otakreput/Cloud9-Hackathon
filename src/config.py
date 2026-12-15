"""Project paths and domain constants for the VALORANT scouting pipeline."""
import os
import pathlib

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
DATA_DIR = pathlib.Path(
    os.environ.get("STL_DATA_DIR", ROOT_DIR / "stl-hackathon-2026-grid-starter")
)
CACHE_DIR = ROOT_DIR / "data_cache"
MODELS_DIR = ROOT_DIR / "models"
OUTPUTS_DIR = ROOT_DIR / "outputs"

OP_COST = 4700
PISTOL_ROUNDS = {1, 13}
OVERTIME_START_ROUND = 25
