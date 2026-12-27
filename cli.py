"""Small command-line adapter over the catalogue and cache modules."""

import argparse
import json
import math
import subprocess
import sys

import duckdb

from simready_assets import AssetError, VARIANTS, cache, catalog


def variant(value):
    value = {"lod0": "glb_ktx2", "webp": "glb", "ktx2": "glb_ktx2"}.get(value, value)
    if value not in VARIANTS:
        raise argparse.ArgumentTypeError(f"Choose one of {', '.join(VARIANTS)}")
    return value


def nonnegative(value):
    n = float(value)
    if not math.isfinite(n) or n < 0:
        raise argparse.ArgumentTypeError("Expected a nonnegative number")
    return n


def parse(argv):
    common = argparse.ArgumentParser(add_help=False, argument_default=argparse.SUPPRESS)
    common.add_argument("--json", action="store_true", help="Print machine-readable output")
    common.add_argument("--offline", action="store_true", help="Never access the network")
    common.add_argument("--cache-dir", help="Existing cache directory, including a mounted share")
    parser = argparse.ArgumentParser(prog="simready", parents=[common],
                                     description="Search and reuse NVIDIA SimReady GLBs locally.")
    commands = parser.add_subparsers(dest="command", required=True)
    def add(name, description):
        return commands.add_parser(name, parents=[common], help=description, description=description)

    query = add("search", "Find models by words, category and variant-specific budgets")
    query.add_argument("keywords", nargs="*")
    query.add_argument("--category", "-c")
    query.add_argument("--variant", "-v", type=variant, default="glb")
    query.add_argument("--limit", type=int, default=20)
    for field in ("min", "max"):
        query.add_argument(f"--{field}-mb", type=nonnegative)
        query.add_argument(f"--{field}-triangles", type=int)
    add("info", "Show dimensions, geometry, variants, sources and licence").add_argument("asset")
    for name in ("preview", "download"):
        cmd = add(name, "Cache a WebP thumbnail" if name == "preview" else "Verify and cache one GLB")
        cmd.add_argument("asset")
        cmd.add_argument("--timeout", type=int, default=30, help="Socket timeout in seconds")
        cmd.add_argument("--max-mb", type=nonnegative, help="Reject a larger file before requesting it")
        if name == "download":
            cmd.add_argument("--variant", "-v", type=variant, default="glb")
        else:
            cmd.add_argument("--open", action="store_true", help="Open the local thumbnail in macOS")
    for name in ("list", "attribution"):
        cmd = add(name, "Show cached models" if name == "list" else "Generate Markdown credits for cached files")
        cmd.add_argument("--previews", action="store_true", help="Include cached WebP thumbnails")
        cmd.add_argument("--variant", "-v", type=variant)
        if name == "attribution":
            cmd.add_argument("assets", nargs="*", help="Limit credits to these asset IDs")
    add("stats", "Summarize the local catalogue and cache")
    add("refresh", "Update metadata only, preserving cached models and receipts")
    args = parser.parse_args(argv)
    for k in ("limit", "timeout"):
        if getattr(args, k, 1) < 1:
            parser.error(f"{k} must be positive")
    for key in ("mb", "triangles"):
        low, high = getattr(args, f"min_{key}", None) or 0, getattr(args, f"max_{key}", None)
        if low < 0 or (high is not None and high < low):
            parser.error(f"Invalid {key} range")
    return args


def run(args):
    command = args.command
    offline = getattr(args, "offline", False)
    if command == "refresh":
        if offline:
            raise AssetError("Offline mode prevents refreshing the catalogue")
        catalog.refresh()
    if command in ("list", "attribution", "download", "preview", "stats", "refresh"):
        root = cache.cache_root(getattr(args, "cache_dir", None))
    if command in ("list", "attribution"):
        selected = set(getattr(args, "assets", []))
        entries = [r for r in cache.records(root, previews=args.previews)
                   if (not args.variant or r["variant"] == args.variant)
                   and (not selected or r["asset"] in selected)]
        missing = selected - {r["asset"] for r in entries}
        if missing:
            raise AssetError(f"No cached credit for {', '.join(sorted(missing))}")
        return entries
    with catalog.connect() as db:
        if command == "search":
            return catalog.search(db, " ".join(args.keywords), category=args.category, variant=args.variant,
                                  min_mb=args.min_mb or 0, max_mb=args.max_mb, limit=args.limit,
                                  min_triangles=args.min_triangles or 0, max_triangles=args.max_triangles)
        if command in ("stats", "refresh"):
            stats = catalog.stats(db)
            stats.update(cache.summary(root))
            return stats
        item = catalog.info(db, args.asset)
    if command == "info":
        return item
    result = cache.retrieve(item, getattr(args, "variant", "preview"), root, offline=offline,
                            timeout=args.timeout, max_bytes=None if args.max_mb is None else args.max_mb * 1e6)
    if getattr(args, "open", False):
        subprocess.run(["open", result["local_path"]], check=True)
    return result


def line(row):
    count = row.get("measured_triangles", row.get("triangles"))
    prefix = "~" if row.get("estimated") and "measured_triangles" not in row else ""
    triangles = f"{prefix}{count:,} tris" if count is not None else "thumbnail"
    return f"{row['variant']:<9} {row['bytes'] / 1e6:8.3f} MB  {triangles:>16}"


def show(command, data):
    if command == "attribution":
        print(cache.attribution(data))
    elif command in ("search", "list"):
        for row in data:
            print(f"{row['asset']:<48} {row['category']:<18} {line(row)}", row.get("local_path", ""))
        if not data:
            print("No matching models.")
    elif command in ("download", "preview"):
        print("Verified cache hit" if data["cached"] else "Downloaded and verified", line(data))
        print(data["local_path"])
    elif command == "info":
        print(data["asset"], "·", data["category"], "·", data["license"], data["license_url"])
        print("XYZ metres", *data["dimensions_m"], "·", data["draw_calls"], "draws ·",
              data["textures"], "textures ·", data["joints"], "joints")
        print("NVIDIA", data["original_url"], "· observed", data["nvidia_observed_revision"])
        print("CodePawl", data["dataset_url"], "· revision", data["revision"])
        print("Viewer", data["viewer_url"])
        for name, row in data["variants"].items():
            print(line({**row, "variant": name}), row["url"])
    else:
        print(f"{data['assets']:,} assets · {data['categories']} categories · {data['revision']}")
        print("Refreshed", data["refreshed_utc"])
        for row in data["variants"]:
            print(f"{row['variant']:<9} {row['files']:>6,} files {row['bytes']/1e6:>11,.2f} MB upstream")
        print(f"{data['cache']} · {data['cached_models']} models · {data['cached_previews']} previews · "
              f"{data['cached_bytes'] / 1e6:.3f} MB cached")


def main(argv=None):
    args = parse(argv)
    try:
        result = run(args)
        if getattr(args, "json", False):
            print(json.dumps(result, indent=2))
        else:
            show(args.command, result)
        return 0
    except (AssetError, OSError, ValueError, KeyError, IndexError, TypeError,
            duckdb.Error, subprocess.CalledProcessError) as exc:
        print(f"simready: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
