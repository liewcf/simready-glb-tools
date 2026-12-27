"""Import a consistent metadata snapshot and query it without network access."""

import json
import os
import re
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import duckdb

from . import AssetError, DATASET, HUB, LICENSE, LICENSE_URL, ORIGINAL, ROOT, offline_mode
from .transfer import identity, metadata

CATALOG = ROOT / "data" / "catalog.duckdb"
TABLES = ("metadata.jsonl", "manifest.jsonl", "glb_ktx2/gpu_variants.jsonl")
OPTIONS = {"threads": 2, "memory_limit": "384MB"}


def _index(raw, field):
    rows = {}
    for line in raw.splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        key = row[field]
        if key in rows:
            raise AssetError(f"Duplicate metadata key {key}")
        rows[key] = row
    return rows


def _revision(repo, name):
    if (repo["id"] != name or not re.fullmatch("[0-9a-f]{40}", repo["sha"])
            or repo["cardData"]["license"].upper() != LICENSE):
        raise AssetError(f"Unexpected repository, revision or licence for {name}")
    return repo["sha"]


def refresh(path=CATALOG):
    """Fetch repository listings and three text tables, never meshes or thumbnails."""
    if offline_mode():
        raise AssetError("Offline mode prevents refreshing the catalogue")
    repo = json.loads(metadata(f"{HUB}/api/datasets/{DATASET}?blobs=true"))
    rev = _revision(repo, DATASET)
    nvidia = json.loads(metadata(f"{HUB}/api/datasets/{ORIGINAL}?expand=sha&expand=cardData"))
    original = _revision(nvidia, ORIGINAL)
    files = {f["rfilename"]: f for f in repo["siblings"]}
    base = f"{HUB}/datasets/{DATASET}/resolve/{rev}"
    raw = [metadata(f"{base}/{p}", files[p]) for p in TABLES]
    build(path, rev, original, files, *raw)


def build(path, rev, original, files, metadata_raw, manifest_raw, gpu_raw):
    meta = _index(metadata_raw, "asset")
    manifest = _index(manifest_raw, "asset")
    gpu = _index(gpu_raw, "id")
    if not meta or meta.keys() != manifest.keys() or meta.keys() != gpu.keys():
        raise AssetError("Incomplete metadata snapshot")
    if {f"glb/{k}.glb" for k in meta} != {p for p in files if p.startswith("glb/") and p.endswith(".glb")}:
        raise AssetError("Metadata does not match the model listing")
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        assets, variants = Path(tmp) / "assets.jsonl", Path(tmp) / "files.jsonl"
        with assets.open("w") as a, variants.open("w") as v:
            for key, item in meta.items():
                model = manifest[key]
                if (not re.fullmatch(r"[A-Za-z0-9_-]+", key)
                        or item["license"] != LICENSE or model["license"] != LICENSE):
                    raise AssetError(f"Unexpected ID or licence for {key}")
                bounds = model["bounds"]
                dims = [round(high - low, 6) for low, high in zip(bounds["min"], bounds["max"])]
                if len(dims) != 3 or min(dims) < 0:
                    raise AssetError(f"Invalid bounds for {key}")
                row = {k: item[k] for k in ("asset", "category", "draw_calls", "textures",
                                            "rigid_bodies", "joints", "license")}
                row["dimensions_m"] = dims
                print(json.dumps(row), file=a)
                tri = item["triangles"]
                levels = gpu[key]["levels"]
                paths = {
                    "glb": (f"glb/{key}.glb", tri),
                    "glb_ktx2": (f"glb_ktx2/{key}.glb", levels["lod0"]["triangles"]),
                    **{l: (f"lods/{key}/{key}_{l}.glb", levels[l]["triangles"])
                       for l in ("lod1", "lod2", "lod3")},
                    "mobile": (f"mobile/{key}/{key}.glb", round(tri / 4)),
                    "engine": (f"engine/{key}/{key}.glb", tri),
                    "preview": (f"thumbs/{key}.webp", None),
                }
                if (item["glb"], item["file_name"], item["thumbnail"]) != tuple(
                        paths[k][0] for k in ("glb", "engine", "preview")):
                    raise AssetError(f"Unrecognized paths for {key}")
                for order, (variant, (name, count)) in enumerate(paths.items()):
                    entry = files[name]
                    digest = identity(entry)
                    if not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", digest) or entry["size"] <= 0:
                        raise AssetError(f"Missing upstream integrity data for {name}")
                    print(json.dumps(dict(asset=key, variant=variant, position=order, path=name,
                                          bytes=entry["size"], digest=digest, triangles=count,
                                          estimated=variant == "mobile")), file=v)
        out = Path(tmp) / path.name
        with duckdb.connect(str(out), config=OPTIONS) as db:
            db.execute("CREATE TABLE assets AS SELECT * FROM read_json_auto(?, sample_size=-1)", [str(assets)])
            db.execute("CREATE TABLE files AS SELECT * FROM read_json_auto(?, sample_size=-1)", [str(variants)])
            db.execute("CREATE TABLE provenance AS SELECT ? AS revision, ? AS nvidia_observed_revision, ? AS refreshed_utc",
                       [rev, original, datetime.now(timezone.utc).isoformat()])
        os.replace(out, path)


def connect(path=CATALOG):
    if not path.is_file():
        raise AssetError(f"Missing catalogue at {path}. Run simready refresh while online.")
    return duckdb.connect(str(path), read_only=True, config=OPTIONS)


def rows(db, sql, params=()):
    cursor = db.execute(sql, params)
    names = [c[0] for c in cursor.description]
    return [dict(zip(names, row)) for row in cursor.fetchall()]


def search(db, keywords="", *, variant="glb", category=None, min_mb=0, max_mb=None,
           min_triangles=0, max_triangles=None, limit=20, offset=0):
    filters = ["variant = ?", "bytes >= ?", "triangles >= ?"]
    values = [variant, min_mb * 1e6, min_triangles]
    if category:
        filters.append("lower(category) = lower(?)")
        values.append(category)
    if max_mb is not None:
        filters.append("bytes <= ?")
        values.append(max_mb * 1e6)
    if max_triangles is not None:
        filters.append("triangles <= ?")
        values.append(max_triangles)
    for term in re.findall(r"[a-z0-9]+", keywords.lower()):
        filters.append("contains(lower(a.asset || ' ' || category), ?)")
        values.append(term)
    return rows(db, f"""SELECT a.asset, category, variant, bytes, triangles, estimated, joints
                       FROM assets a JOIN files USING (asset)
                       WHERE {' AND '.join(filters)}
                       ORDER BY lower(a.asset) = lower(?) DESC, bytes, a.asset LIMIT ? OFFSET ?""",
                [*values, keywords, limit, offset])


def info(db, asset):
    found = rows(db, """SELECT * FROM assets CROSS JOIN provenance
                        WHERE lower(asset) = lower(?)""", [asset])
    if not found:
        raise AssetError(f"Unknown asset {asset!r}. Try simready search <keywords>.")
    item = found[0]
    key = item["asset"]
    rev = item["revision"]
    item["license_url"] = LICENSE_URL
    item["original_url"] = f"{HUB}/datasets/{ORIGINAL}"
    item["dataset_url"] = f"{HUB}/datasets/{DATASET}"
    item["viewer_url"] = f"https://codepawl-simready-glb-viewer.static.hf.space/#/m/{key}"
    item["variants"] = {}
    for row in rows(db, """SELECT variant, bytes, path, digest, triangles, estimated
                           FROM files WHERE asset=? ORDER BY position""", [key]):
        row["url"] = f"{item['dataset_url']}/resolve/{rev}/{row['path']}"
        item["variants"][row.pop("variant")] = row
    return item


def stats(db):
    result = rows(db, "SELECT * FROM provenance")[0]
    result.update(rows(db, "SELECT count(*) AS assets, count(DISTINCT category) AS categories FROM assets")[0])
    result["variants"] = rows(db, """SELECT variant, count(*) AS files, sum(bytes) AS bytes
                                     FROM files GROUP BY variant ORDER BY min(position)""")
    result["by_category"] = dict(db.execute("SELECT category, count(*) FROM assets GROUP BY category ORDER BY lower(category)").fetchall())
    return result
