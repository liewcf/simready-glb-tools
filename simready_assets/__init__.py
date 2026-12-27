"""Offline-first SimReady catalogue and verified object cache."""

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATASET = "codepawl/simready-glb"
ORIGINAL = "nvidia/simready-assets"
HUB = "https://huggingface.co"
LICENSE = "CC-BY-4.0"
LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/"
VARIANTS = ("glb", "glb_ktx2", "lod1", "lod2", "lod3", "mobile", "engine")


class AssetError(Exception):
    """An actionable library error, safe to show at the command line."""


def offline_mode():
    return os.environ.get("SIMREADY_OFFLINE", "").lower() in ("1", "true", "yes")
