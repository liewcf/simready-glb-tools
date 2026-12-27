# SimReady GLB Tools

[![Python 3.12](https://img.shields.io/badge/Python-3.12-356b93)](#quick-start)
[![MCP local stdio](https://img.shields.io/badge/MCP-local_stdio-096c60)](#connect-an-agent)
[![Code MIT](https://img.shields.io/badge/Code-MIT-555555)](LICENSE)
[![Models CC BY 4.0](https://img.shields.io/badge/Models-CC_BY_4.0-925711)](docs/credits.md)

Find 3D props for Three.js with a **Python CLI** or a local **MCP server** for your coding agent. Search **2,595 NVIDIA SimReady models** by name, file size and triangle count. Download only the GLBs you need, verify them offline and generate credits for the files you use.

**[▶ Play First Light in your browser](https://liewcf.github.io/simready-glb-tools/)** · [Get your first GLB](#quick-start) · [Connect an agent](#connect-an-agent)

> Find a kettle, a mug and a croissant for a Three.js breakfast scene. Keep all three GLBs under 1 MB combined. Show me previews and the total size before downloading the models.

[![Play First Light — a brass kettle pours tea into a turquoise mug beside a croissant and fruit](docs/first-light.png)](https://liewcf.github.io/simready-glb-tools/)

The kettle, mug and croissant total **0.85 MB** (848,444 bytes). The full scene uses ten GLBs totalling 3.55 MB. Three.js adds the lighting, steam and pour. [Scene credits and changes](docs/credits.md) · [CC BY 4.0](ASSET-LICENSE.txt)

[How it works](#how-it-works) · [Sample prompts](#sample-prompts) · [Run the demo offline](#run-the-threejs-demo) · [CLI reference](#cli-reference) · [FAQ](#faq)

## Quick start

You'll need Git, Python 3.12 and an internet connection for the first download. Tested on Apple Silicon macOS. The toolkit uses POSIX file locking. Linux is unverified. No account, API key or Node.js required for the CLI or MCP server.

### 1. Get the catalogue

Run these commands in a terminal. Keep the checkout in a writable directory.

```sh
git clone https://github.com/liewcf/simready-glb-tools.git
cd simready-glb-tools
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
./simready refresh
```

This builds a local DuckDB search index from public metadata. The models stay online until you choose one. The [tested catalogue](https://huggingface.co/datasets/codepawl/simready-glb/tree/c8164c030c555b1fac02f4c4eebecb28e028d4d4) has **2,595 models across 192 categories**. Counts can change.

Ready to use an agent? [Connect it now](#connect-an-agent). To try the CLI, stay in the repository root.

### 2. Get the kettle from the demo

```sh
./simready search kettle w01
./simready preview kitchenware_kettle_w01
./simready download kitchenware_kettle_w01 --max-mb 1
```

The search should find `kitchenware_kettle_w01` (0.539 MB, 83,211 triangles). Preview prints the path to a small WebP thumbnail. On macOS, add `--open` to the preview command to see it. The download prints `Downloaded and verified` and the local GLB path.

### 3. Reuse it offline and get credits

```sh
./simready download kitchenware_kettle_w01 --offline --json
./simready attribution kitchenware_kettle_w01 --variant glb
```

The first command verifies the cached file and returns `"cached": true`. The second prints Markdown credits with the source URL, licence and SHA-256. Add a description of any edits you make.

## How it works

[![The CLI and MCP server share a local catalogue and cache. Search and preview models, reuse or download a verified GLB, then generate credits from its receipt.](docs/how-it-works.svg)](docs/how-it-works.svg)

## Connect an agent

After [step 1](#1-get-the-catalogue), run these commands from the repository root if you use the Codex CLI. Choose another server name if `simready_glb_tools` is already taken.

```sh
codex mcp add simready_glb_tools -- "$PWD/simready-mcp"
codex mcp get simready_glb_tools
```

Check that the command points to this checkout's `simready-mcp` and the transport is `stdio`. Keep the checkout in place. For another client that supports local Model Context Protocol (MCP) servers, use the absolute path to `simready-mcp` as its command.

Start a fresh session and ask **“Use SimReady to tell me how many models are in my local catalogue. Don't download anything.”** The count should match `./simready stats`.

<details>
<summary>Optional Codex skill and all eight MCP tools</summary>

The [Codex skill](skills/simready-glb-tools/SKILL.md) guides your agent through selection, download budgets and attribution. To install it without replacing an existing skill, run this from the repository root.

```sh
mkdir -p "$HOME/.agents/skills"
test ! -e "$HOME/.agents/skills/simready-glb-tools" &&
  cp -R skills/simready-glb-tools "$HOME/.agents/skills/"
```

| Task | Tools |
| --- | --- |
| Check the local catalogue and cache | `catalogue_stats`, `list_cached_assets` |
| Find and inspect candidates | `search_assets`, `asset_info` |
| Store or verify one thumbnail or model | `preview_asset`, `download_asset` |
| Generate credits from receipts | `asset_attribution` |
| Replace the local metadata index on request | `refresh_catalogue` |

Append `--offline` to the server command to block new transfers and refreshes. MCP defaults to 50 decimal MB per model and at most 1 MB per preview. Set `SIMREADY_MCP_MAX_MB` to lower the model ceiling. Your agent must add up the bytes for a combined budget.

Local results can include filesystem paths. The optional `--chatgpt` flag filters paths for a separately configured client. No tunnel, hosted app or authentication setup is included.

</details>

## Sample prompts

Try these with a connected agent. The agent writes the scene code and places props in your project. SimReady supplies existing models from [CodePawl's GLB conversion](https://huggingface.co/datasets/codepawl/simready-glb) of [NVIDIA SimReady](https://huggingface.co/datasets/nvidia/simready-assets).

**Compare two mugs**

> Use SimReady to find two mugs with GLBs under 0.2 MB each. Show me their thumbnails and triangle counts. Wait for me to pick one before downloading a model.

**Build a breakfast scene**

> Use SimReady to check the combined size of kitchenware_kettle_w01, kitchenware_mug_g01 and food_prepared_croissant_b01. If the three default GLBs fit under 1 MB, download them and build a Three.js scene in my project. Put the mug beside the kettle in warm morning light. Let me click each prop to see its name.

**Stock a game workshop**

> Find two SimReady wrenches for a workbench in the background. Compare the lod2 variants under 5,000 triangles each. Show file sizes and previews before I choose.

**Check a mobile budget**

> Search the SimReady food category for an orange in the mobile variant under 0.1 MB. Download the smallest match and compare its measured triangle count with the estimate.

**Work offline and credit the scene**

> Use only my SimReady cache. Verify the three breakfast GLBs offline and generate Markdown credits for those exact files using their SHA-256 hashes. Mention how we arranged the props. If anything is missing, tell me instead of downloading it.

## Run the Three.js demo

[Play the 15-second scene online](https://liewcf.github.io/simready-glb-tools/) or download `First-Light.html` from [Releases](https://github.com/liewcf/simready-glb-tools/releases) and open it offline. Both need a WebGL 2 browser. Choose **Credits** to see all ten source files and save their attribution.

To **build it yourself**, complete [step 1](#1-get-the-catalogue) and start in the repository root. You'll also need Node.js 22.22 or compatible and npm.

```sh
cd demo
npm ci
npm run prepare-assets -- --fetch
npm run build
```

Open `output/First-Light.html` in the repository root (one level above `demo/`). The self-contained player works offline and includes playback, seeking, fullscreen where supported and credits. For live editing, run `npm run dev` from `demo/` and open the printed loopback URL.

To use a model in your own project, copy the file at `local_path` from `download --json` into your static model directory. See the [ten selected models](demo/assets.json) and [Three.js loader](demo/src/models.ts). The default GLBs use GLTFLoader with MeshoptDecoder. KTX2 variants also need KTX2Loader and local Basis files. Keep the original cached files intact.

<details>
<summary>Test the player or render an MP4</summary>

After the build, run `npm run qa` from `demo/` with Chrome or Playwright Chromium installed. The Metal rendering path is macOS-specific.

For a 1080p, 30 fps film, install FFmpeg with libx264 and run `npm run render` from `demo/`. Use `SIMREADY_SAMPLES=4 npm run render` for a quicker draft. The renderer writes `output/First-Light.mp4` and stills. Keep `output/First-Light-credits.md` with the film.

</details>

**Made something with SimReady?** Share a screenshot with the prompt you used so others can try it. [Star this repo](https://github.com/liewcf/simready-glb-tools) to find it again for your next scene.

## CLI reference

Run these commands from the repository root. If you're still in `demo/`, run `cd ..` first.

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
./simready info kitchenware_kettle_w01
./simready search coffee mug --max-mb 1
./simready search -c handTool -v lod2 \
  --max-triangles 15000 --limit 8
./simready search orange -c food \
  --min-mb 0.05 --max-mb 0.2
./simready download food_produce_orange_b01 \
  -v glb_ktx2 --timeout 30 --max-mb 1
./simready list --offline -v glb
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

The mobile triangle count is estimated and marked `~` or `estimated: true`. Use the measured count from `download --json` or `list` to check a strict budget. Engine uses the base triangle count. Actual bytes and upstream content IDs come from the repository file listing. The variants are separate files. Loading one never requests the others.

## Storage and troubleshooting

- **Missing .venv** — Run the two Python setup commands in [step 1](#1-get-the-catalogue) from the repository root. The launchers use this environment directly.
- `data/catalog.duckdb` holds the index. Run `./simready refresh` if it is missing. A failed refresh leaves the previous index in place.
- `cache/objects` holds files by content identity. `cache/records` stores receipts with source URLs, revision, licence and SHA-256. Use `--cache-dir` or `SIMREADY_CACHE_DIR` for an existing directory with working file locks and atomic rename. Network mounts must already be mounted.
- Set `SIMREADY_OFFLINE=1` for offline use. A missing or damaged asset returns an error. Retry without offline mode to fetch or repair it.
- Run `.venv/bin/python -m unittest discover -s tests` from the root. The tests use synthetic fixtures and include an offline stdio client.

## FAQ

**Where do the 3D models come from?**

[NVIDIA SimReady](https://huggingface.co/datasets/nvidia/simready-assets) provides the original models. [CodePawl](https://huggingface.co/datasets/codepawl/simready-glb) converted them to GLB. The toolkit downloads your selections from Hugging Face.

**Can I use them for free in commercial projects?**

Yes. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) lets you use, modify and share the models in paid projects without paying royalties.

**How do I give credit?**

When sharing your work, credit NVIDIA and CodePawl, link to the source files and licence, and describe any changes. Run `./simready attribution` to generate credits for cached models. Include only the models you used and add your edits, as in the [demo credits](docs/credits.md).

**Does Hugging Face limit downloads?**

Yes. [Hugging Face rate limits](https://huggingface.co/docs/hub/main/rate-limits) apply to API requests and file downloads in five-minute windows. If you get `429 Too Many Requests`, wait a few minutes before retrying. Local searches and verified cache hits use no requests.

## Licensing

The toolkit source is [MIT licensed](LICENSE). Model downloads and the illustrated scene have separate [asset credits](docs/credits.md) and [CC BY 4.0 terms](ASSET-LICENSE.txt). Keep attribution and describe edits when sharing modified assets. See [third-party software notices](demo/THIRD-PARTY-NOTICES.txt).

This is an independent project. It is unaffiliated with NVIDIA and CodePawl. The demo uses visual GLB conversions. For simulation metadata and physics requirements, consult the original OpenUSD assets.
