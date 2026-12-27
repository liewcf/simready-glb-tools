"""Stage only the film's named GLBs and local Basis runtime. Offline by default."""

import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path

DEMO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DEMO.parent))
from simready_assets import AssetError, cache, catalog  # noqa: E402


def prepare(fetch):
    manifest = json.loads((DEMO / "assets.json").read_text())
    public = DEMO / "public"
    (public / "models").mkdir(parents=True, exist_ok=True)
    (public / "basis").mkdir(exist_ok=True)
    basis = DEMO / "node_modules/three/examples/jsm/libs/basis"
    for file in ("basis_transcoder.js", "basis_transcoder.wasm"):
        shutil.copyfile(basis / file, public / "basis" / file)
    root = cache.cache_root()
    records = []
    with catalog.connect() as db:
        for name, (key, variant) in manifest.items():
            item = catalog.info(db, key)
            r = cache.retrieve(item, variant, root, offline=not fetch, max_bytes=12_000_000)
            dest = public / "models" / f"{name}.glb"
            if not dest.exists() or hashlib.sha256(dest.read_bytes()).hexdigest() != r["sha256"]:
                shutil.copyfile(r["local_path"], dest)
            records.append(r)
    credits = cache.attribution(records,
        "First Light stages, lights and animates these models. The mug is reglazed, material response "
        "is adjusted, and the fruit is instanced. The scene adds tea, steam, cloth and a timber table.")
    notices = (DEMO.parent / "LICENSE").read_text() + "\n" + (DEMO / "THIRD-PARTY-NOTICES.txt").read_text()
    (public / "credits.md").write_text(credits + "\n\n## Player software notices\n\n" + notices)
    print(f"Verified {len(records)} models, {sum(r['bytes'] for r in records):,} bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--fetch", action="store_true", help="Allow downloading missing models")
    try:
        prepare(parser.parse_args().fetch)
    except AssetError as e:
        sys.exit(f"{e}. To fetch missing models run npm run prepare-assets -- --fetch")
