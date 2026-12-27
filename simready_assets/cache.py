"""Content-addressed local or mounted cache, with independent source receipts."""

import fcntl
import json
import os
import struct
import tempfile
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from . import AssetError, LICENSE_URL, ROOT, offline_mode
from .transfer import IntegrityError, fetch, verify


def cache_root(directory=None):
    custom = directory or os.environ.get("SIMREADY_CACHE_DIR")
    if not custom:
        return ROOT / "cache"
    root = Path(custom).expanduser().resolve()
    if not root.is_dir():
        raise AssetError(f"Cache directory {root} is missing. Check the mount or unset SIMREADY_CACHE_DIR.")
    return root


def _inspect(path, preview):
    with path.open("rb") as stream:
        header = stream.read(20)
        if preview:
            if header[:4] != b"RIFF" or header[8:12] != b"WEBP":
                raise IntegrityError("Invalid WebP thumbnail")
            return {}
        if len(header) != 20:
            raise IntegrityError("Truncated GLB header")
        magic, version, length, size, kind = struct.unpack("<4sIII4s", header)
        if (magic != b"glTF" or version != 2 or length != path.stat().st_size
                or kind != b"JSON" or size > min(length - 20, 32_000_000)):
            raise IntegrityError("Invalid GLB 2.0 header or length")
        doc = json.loads(stream.read(size))
    if doc["asset"]["version"] != "2.0" or not doc.get("meshes"):
        raise IntegrityError("Expected a GLB 2.0 model with meshes")
    for resource in doc.get("buffers", []) + doc.get("images", []):
        if "uri" in resource and not resource["uri"].startswith("data:"):
            raise IntegrityError("GLB depends on external resources")
    count = 0
    for node in doc["nodes"]:
        if "mesh" not in node:
            continue
        for prim in doc["meshes"][node["mesh"]]["primitives"]:
            access = prim["indices"] if "indices" in prim else prim["attributes"]["POSITION"]
            vertices = doc["accessors"][access]["count"]
            mode = prim.get("mode", 4)
            count += vertices // 3 if mode == 4 else max(0, vertices - 2) if mode in (5, 6) else 0
    return {"measured_triangles": count, "extensions": doc.get("extensionsUsed", [])}


@contextmanager
def _atomic(path):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, suffix=".part") as stream:
        tmp = Path(stream.name)
        try:
            yield stream
            stream.close()
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def _paths(root, item, variant):
    digest = item["variants"][variant]["digest"]
    suffix = "webp" if variant == "preview" else "glb"
    path = root / "objects" / f"{digest}.{suffix}"
    receipt = root / "records" / f"{item['asset']}.{variant}.{digest}.json"
    return path, receipt


def _record(receipt, root):
    try:
        data = json.loads(receipt.read_text())
        variant, digest = data["variant"], data["digest"]
        filename = digest + (".webp" if variant == "preview" else ".glb")
        if (data["file"] != filename or Path(filename).name != filename
                or receipt.name != f"{data['asset']}.{variant}.{digest}.json"
                or not {"sha256", "bytes", "url", "category", "revision", "license"} <= data.keys()):
            raise ValueError("Receipt does not match the object")
    except (ValueError, KeyError, TypeError) as exc:
        raise ValueError(f"Invalid receipt {receipt.name}. Run download or preview again to repair it.") from exc
    path = root / "objects" / filename
    if path.is_file():
        return {**data, "local_path": str(path)}
    return None


def records(root, *, previews=False):
    for receipt in sorted((root / "records").glob("*.json")):
        row = _record(receipt, root)
        if row and (previews or row["variant"] != "preview"):
            yield row


def summary(root):
    cached = list(records(root, previews=True))
    objects = {r["file"]: r["bytes"] for r in cached}
    return dict(cache=str(root), cached_models=sum(r["variant"] != "preview" for r in cached),
                cached_previews=sum(r["variant"] == "preview" for r in cached),
                cached_bytes=sum(objects.values()))


def retrieve(item, variant, root, *, offline=False, timeout=30, max_bytes=None):
    offline = offline or offline_mode()
    spec = item["variants"][variant]
    path, receipt = _paths(root, item, variant)
    preview = variant == "preview"
    if max_bytes is not None and spec["bytes"] > max_bytes:
        raise AssetError(f"{item['asset']} exceeds the requested byte limit")
    if path.exists() and receipt.exists():
        try:
            sha = verify(path, spec["bytes"], spec["digest"])
            record = _record(receipt, root)
            if record and record["sha256"] == sha and record["file"] == path.name:
                return {**record, "cached": True}
        except IntegrityError:
            if offline:
                raise
        except ValueError:
            # Regenerate a damaged receipt from the catalogue and verified object under lock.
            pass
    if offline and not path.exists():
        raise AssetError(f"Offline cache miss for {item['asset']} ({variant})")
    for folder in (path.parent, receipt.parent, root / "locks"):
        folder.mkdir(parents=True, exist_ok=True)
    with (root / "locks" / (spec["digest"] + ".lock")).open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        sha = None
        if path.exists():
            try:
                sha = verify(path, spec["bytes"], spec["digest"])
            except IntegrityError:
                if offline:
                    raise
        cached = sha is not None
        if cached:
            details = _inspect(path, preview)
        elif offline:
            raise AssetError("Cached file is no longer available")
        else:
            with _atomic(path) as stream:
                sha = fetch(spec["url"], stream, size=spec["bytes"], digest=spec["digest"],
                            limit=spec["bytes"], timeout=timeout)
                stream.flush()
                details = _inspect(Path(stream.name), preview)
        data = {k: item[k] for k in ("asset", "category", "license", "license_url", "original_url",
                                     "dataset_url", "revision", "nvidia_observed_revision")}
        data.update(spec, variant=variant, sha256=sha, file=path.name,
                    recorded_utc=datetime.now(timezone.utc).isoformat(), **details)
        with _atomic(receipt) as stream:
            stream.write((json.dumps(data, indent=2) + "\n").encode())
        return {**data, "local_path": str(path), "cached": cached}


def attribution(entries, changes=None):
    lines = ["# Asset credits", "", "Original models by [NVIDIA SimReady](https://huggingface.co/datasets/nvidia/simready-assets).",
             "GLB conversion, compression and previews by [CodePawl](https://huggingface.co/datasets/codepawl/simready-glb).",
             f"Licensed under [Creative Commons Attribution 4.0 International]({LICENSE_URL}).",
             changes or "Files in this cache are unmodified. Describe any further changes when sharing your work.", ""]
    for entry in entries:
        lines.append(f"- [`{entry['asset']}` · {entry['variant']}]({entry['url']}) · SHA-256 `{entry['sha256']}`")
    return "\n".join(lines)
