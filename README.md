# simready-glb-tools

Search real 3D props by name, triangle count and file size. Download the models you choose, reuse them offline and generate credits for the exact files in your scene. The CLI and eight MCP tools share one DuckDB catalogue and a verified local cache.

![First Light, a brass kettle pouring tea beside pastries and fruit](docs/first-light.png)

*First Light* uses ten models from [CodePawl’s GLB conversion](https://huggingface.co/datasets/codepawl/simready-glb) of [NVIDIA SimReady](https://huggingface.co/datasets/nvidia/simready-assets). [Scene credits and changes](docs/credits.md) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

## Try it

Run these commands in the repository root. Use Python 3.12. The tested platform is macOS on Apple Silicon. Linux is unverified. This project uses POSIX file locking. The preview opener and Metal rendering path are macOS-specific. No paid API or account is required for the public catalogue.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
./simready refresh
./simready search kettle --category kitchenware --max-mb 1 --max-triangles 100000
./simready info kitchenware_kettle_w01
./simready preview kitchenware_kettle_w01
./simready download kitchenware_kettle_w01 --max-mb 1 --json
./simready download kitchenware_kettle_w01 --offline --json
./simready attribution kitchenware_kettle_w01 --variant glb
```

The first refresh downloads metadata only. It indexed 2,595 models in 192 categories at the [tested revision](https://huggingface.co/datasets/codepawl/simready-glb/tree/c8164c030c555b1fac02f4c4eebecb28e028d4d4). The catalogue can change. The first download returns a verified path. Its repeat should return `cached: true` with the same SHA-256.

## Use with an AI agent

Point your MCP client at the absolute path to `simready-mcp` in this checkout. For Codex, after installing the dependencies and refreshing the catalogue, choose a unique server name and run this once.

```sh
codex mcp add simready_glb_tools -- "$PWD/simready-mcp"
```

The server communicates over stdio. Append `--offline` to its command to block new transfers and refreshes. The optional [Codex skill](skills/simready-glb-tools/SKILL.md) gives the agent a selection and attribution workflow. To install it from this checkout without replacing another skill, run the following.

```sh
mkdir -p "$HOME/.agents/skills"
test ! -e "$HOME/.agents/skills/simready-glb-tools" &&
  cp -R skills/simready-glb-tools "$HOME/.agents/skills/"
```

Try this in a fresh session.

> Find a kettle, teacup and croissant for a Three.js breakfast scene under 1 MB combined. Show the shortlisted previews, download the selected GLBs and give me exact credits.

| Task | Tools |
| --- | --- |
| Check the local catalogue and cache | `catalogue_stats`, `list_cached_assets` |
| Find and inspect candidates | `search_assets`, `asset_info` |
| Store or verify one thumbnail or model | `preview_asset`, `download_asset` |
| Generate credits from receipts | `asset_attribution` |
| Replace the local metadata index on request | `refresh_catalogue` |

The MCP limit defaults to 50 decimal MB per model and at most 1 MB per preview. Set `SIMREADY_MCP_MAX_MB` to lower the model ceiling. Track combined budgets separately. Local results can include filesystem paths. The optional `--chatgpt` flag filters paths for a separately configured client. No tunnel, hosted app or authentication setup is included.

## Run the Three.js demo

Use Node.js 22.22 or compatible, npm and a WebGL 2 browser. Run after the metadata refresh.

```sh
cd demo
npm ci
npm run prepare-assets -- --fetch
npm run build
npm run dev
```

The [manifest](demo/assets.json) selects ten GLBs, about 3.55 MB at the tested revision. The development server binds to loopback. Open the printed local URL or use the self-contained `output/First-Light.html` from the project root. The player includes playback, seeking, fullscreen and credits.

For browser checks, install Chrome or Playwright Chromium and run `npm run qa` from `demo/` after the build. To render the 15-second, 1080p, 30 fps film, install FFmpeg with libx264 and run `npm run render`. The renderer writes `output/First-Light.mp4` and stills. Use `SIMREADY_SAMPLES=4 npm run render` for a quicker draft. Keep the generated credits alongside the film.

For your own scenes, copy the downloaded `local_path` to a static model directory and load the copy with [GLTFLoader and MeshoptDecoder](demo/src/models.ts). KTX2 variants also require KTX2Loader and local Basis files. Preserve the original cached files.

## CLI commands

| Command | Use |
| --- | --- |
| `./simready search [words...]` | Match all words, in any order, across names and categories. Results favour exact IDs, then smaller files. Omit words to browse. |
| `./simready info ID` | Inspect source links, XYZ dimensions in metres, material texture count, draw calls, joints, variants and licence. |
| `./simready preview ID` | Cache the official 512 px WebP. Print its path. Add `--open` to launch the local macOS viewer. |
| `./simready download ID` | Retrieve one model or verify a cache hit. The JSON response contains `local_path`, `cached`, `sha256`, `url`, `revision`, `extensions` and `measured_triangles`. |
| `./simready list` | Show cached model receipts and paths. Add `--previews` to include thumbnails or `-v` to select a variant. |
| `./simready stats` | Compare upstream sizes against local cached bytes. Use `--json` for the complete `by_category` map. |
| `./simready refresh` | Fetch public file metadata and three JSONL tables, validate them, then replace the local database atomically. Keeps existing cache files and receipts. |
| `./simready attribution [ID ...]` | Write Markdown credits for the matching cached files to stdout. Filter with `--variant` or add `--previews`. JSON returns the source records. |

Use `--json` or `--offline` before or after the command. Use `--help` at either level. Search accepts `--category` (`-c`, exact and case-insensitive), `--variant` (`-v`), `--limit` (default 20), `--min-mb`, `--max-mb`, `--min-triangles` and `--max-triangles`. Sizes use decimal MB. The size and triangle filters apply to the requested variant. A failed download returns a nonzero exit status. Empty search results are valid.

```sh
./simready search coffee mug --max-mb 1
./simready search --category handTool --variant lod2 --max-triangles 15000 --limit 8
./simready search orange --category food --min-mb 0.05 --max-mb 0.2
./simready download food_produce_orange_b01 --variant glb_ktx2 --timeout 30 --max-mb 1
./simready --offline attribution kitchenware_kettle_w01 kitchenware_mug_g01 -v glb
```

Use concrete words from model names. For “brass teapot” try `kettle` and compare previews. Category names such as `handTool` and `kitchenware` come from the metadata. The [CodePawl 3D viewer](https://huggingface.co/spaces/codepawl/simready-glb-viewer) is optional and online. The local preview command needs only a thumbnail.

## Variants

| CLI value | Geometry and textures | Appropriate use |
| --- | --- | --- |
| `glb` (default, alias `webp`) | Meshopt, WebP up to 1024 px | Detailed props in desktop Three.js and video |
| `glb_ktx2` (aliases `ktx2`, `lod0`) | Meshopt, KTX2 mipmaps | Smaller GPU texture footprint on supported devices |
| `lod1`, `lod2`, `lod3` | Meshopt and KTX2, roughly 50%, 20%, 6% geometry | Midground, distant or repeated props |
| `mobile` | Meshopt and KTX2 up to 512 px, roughly 25% geometry | Mobile scenes |
| `engine` | Plain geometry and JPEG | Importers without Meshopt support |

The mobile catalogue count is estimated and marked `~` or `estimated: true`. Use the measured count from `download --json` or `list` to check a strict budget. Engine uses the base triangle count. Actual bytes and upstream content IDs come from the repository file listing. The variants are separate files. Loading one never requests the others.

## Storage and troubleshooting

- `data/catalog.duckdb` holds the index. Run `./simready refresh` if it is missing. A failed refresh leaves the previous index in place.
- `cache/objects` holds files by content identity. `cache/records` stores receipts with source URLs, revision, licence and SHA-256. Use `--cache-dir` or `SIMREADY_CACHE_DIR` for an existing directory with working file locks and atomic rename. Network mounts must already be mounted.
- Set `SIMREADY_OFFLINE=1` for offline use. A missing or damaged asset returns an error. Retry without offline mode to fetch or repair it.
- Run `.venv/bin/python -m unittest discover -s tests` from the root. The tests use synthetic fixtures and include an offline stdio client.

## Licensing

The toolkit source is [MIT licensed](LICENSE). Model downloads and the illustrated scene have separate [asset credits](docs/credits.md) and [CC BY 4.0 terms](ASSET-LICENSE.txt). Keep attribution and describe edits when sharing modified assets. See [third-party software notices](demo/THIRD-PARTY-NOTICES.txt).

This is an independent project. It is unaffiliated with NVIDIA and CodePawl. The demo uses visual GLB conversions. For simulation metadata and physics requirements, consult the original OpenUSD assets.
