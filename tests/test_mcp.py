"""Offline tests with a synthetic two-model catalogue and temporary cache."""

import base64
import json
import os
import shutil
from pathlib import Path
from unittest.mock import patch

import anyio
from mcp import ClientSession, StdioServerParameters, stdio_client

import mcp_server
from simready_assets import ROOT, catalog
from test_library import LibraryFixture, Response


class ServerTests(LibraryFixture):
    def setUp(self):
        super().setUp()
        self.key = self.item["asset"]
        self.enterContext(patch.dict(os.environ, {
            "SIMREADY_CACHE_DIR": str(self.root), "SIMREADY_MCP_MAX_MB": "50",
        }))
        connect = catalog.connect
        self.enterContext(patch.object(catalog, "connect", lambda: connect(self.db)))

    def call(self, name, error=False, **kwargs):
        reply = mcp_server.execute(name, kwargs)
        self.assertEqual(reply.is_error, error, reply.content[0].text)
        data = json.loads(reply.content[0].text)
        self.assertEqual(reply.structured_content, None if error else data)
        return data

    def test_pagination_filters_and_revision(self):
        first = self.call("search_assets", keywords="apple", limit=1)
        last = self.call("search_assets", limit=1, offset=first["next_offset"])
        self.assertIsNone(last["next_offset"])
        self.assertNotEqual(first["assets"][0]["asset"], last["assets"][0]["asset"])
        hit = self.call("search_assets", category="HANDTOOL", max_mb=1, variant="lod3", max_triangles=40)
        self.assertEqual([r["triangles"] for r in hit["assets"]], [37])
        info = self.call("asset_info", asset_id=self.key)
        self.assertEqual(hit["revision"], info["revision"])
        self.assertEqual(info["license"], "CC-BY-4.0")
        self.assertEqual(self.call("catalogue_stats", include_categories=True)["by_category"]["food"], 1)
        self.http.assert_not_called()

    def test_reject_untrusted_inputs_and_unknown_tools(self):
        bad = [
            ("asset_info", {"asset_id": "../example"}),
            ("download_asset", {"asset_id": self.key, "url": "https://example.invalid/model"}),
            ("download_asset", {"asset_id": self.key, "cache_dir": "/tmp"}),
            ("download_asset", {"asset_id": self.key, "variant": "preview"}),
            ("download_asset", {"asset_id": self.key, "offline": "false"}),
            ("download_asset", {"asset_id": self.key, "max_mb": float("nan")}),
            ("preview_asset", {"asset_id": self.key, "open": True}),
            ("search_assets", {"limit": 51}),
            ("search_assets", {"offset": -1}),
            ("search_assets", {"min_triangles": 100, "max_triangles": 1}),
            ("search_assets", {"min_mb": 1, "max_mb": .2}),
            ("asset_attribution", {"items": []}),
            ("refresh_catalogue", {"url": "https://example.invalid/data"}),
            ("delete_asset", {}),
        ]
        for tool, args in bad:
            with self.subTest(tool=tool, args=args):
                self.assertIn("error", self.call(tool, error=True, **args))
        self.assertFalse((self.root / "objects").exists())
        self.http.assert_not_called()

    def test_server_and_call_limits_apply_before_transfer(self):
        self.call("download_asset", error=True, asset_id=self.key, max_mb=0)
        for cap in ("0.000001", "-1", "nan", "inf", "typo"):
            with patch.dict(os.environ, {"SIMREADY_MCP_MAX_MB": cap}):
                self.call("download_asset", error=True, asset_id=self.key, max_mb=50)
        self.http.assert_not_called()

    def test_offline_policy_cannot_be_relaxed(self):
        with patch.dict(os.environ, {"SIMREADY_OFFLINE": "1"}):
            for name in ("preview_asset", "download_asset"):
                err = self.call(name, asset_id=self.key, offline=False, error=True)
                self.assertIn("Offline", err["error"])
            self.assertIn("Offline", self.call("refresh_catalogue", error=True)["error"])
        self.http.assert_not_called()

    def test_cached_variants_and_exact_attribution(self):
        self.http.side_effect = [Response(self.data), Response(self.data)]
        got = self.call("download_asset", asset_id=self.key)
        other = self.call("download_asset", asset_id=self.key, variant="lod2")
        self.assertFalse(got["cached"])
        self.assertTrue(self.call("download_asset", asset_id=self.key, offline=True)["cached"])
        page = self.call("list_cached_assets", limit=1, category="food")
        self.assertEqual((page["total"], page["next_offset"]), (2, 1))
        self.assertEqual(self.call("catalogue_stats")["cached_models"], 2)
        selected = {"asset_id": self.key, "variant": "lod2", "sha256": other["sha256"]}
        credit = self.call("asset_attribution", items=[selected, selected], changes="Reglazed.")
        self.assertEqual(credit["count"], 1)
        for text in (other["url"], other["sha256"], "Reglazed.", "creativecommons.org"):
            self.assertIn(text, credit["markdown"])
        self.assertNotIn(got["url"], credit["markdown"])
        self.call("asset_attribution", error=True, items=[dict(selected, sha256="0"*64)])
        self.assertEqual(self.http.call_count, 2)

    def test_metadata_refresh_and_failure(self):
        with patch.object(catalog, "refresh", side_effect=self.build) as refresh:
            self.assertEqual(self.call("refresh_catalogue")["assets"], 2)
            refresh.assert_called_once_with()
            self.gpu.pop()
            self.call("refresh_catalogue", error=True)
        self.assertEqual(self.call("catalogue_stats")["assets"], 2)
        self.http.assert_not_called()

    def test_chatgpt_preserves_previews_and_urls_without_local_paths(self):
        self.http.side_effect = [Response(self.thumb), Response(self.data)]
        for name, args in [("preview_asset", {"asset_id": self.key}), ("download_asset", {"asset_id": self.key}),
                           ("list_cached_assets", {}), ("list_cached_assets", {"variant": "preview"}),
                           ("catalogue_stats", {})]:
            remote = mcp_server.execute(name, args, chatgpt=True)
            self.assertFalse(remote.is_error)
            self.assertNotIn("local_path", remote.model_dump_json())
            self.assertNotIn(str(self.root), remote.model_dump_json())
            if name == "preview_asset":
                self.assertEqual(base64.b64decode(remote.content[1].data), self.thumb)
            if name == "download_asset":
                self.assertEqual(remote.structured_content["url"], self.item["variants"]["glb"]["url"])
                local = self.call(name, **args)
                self.assertTrue(Path(local["local_path"]).is_file())
                self.assertEqual(local["sha256"], remote.structured_content["sha256"])
        self.assertEqual(self.http.call_count, 2)

    def test_chatgpt_redacts_mount_and_catalogue_errors(self):
        with patch.dict(os.environ, {"SIMREADY_CACHE_DIR": str(self.root / "absent-mount")}):
            reply = mcp_server.execute("list_cached_assets", {}, chatgpt=True)
            self.assertTrue(reply.is_error)
            self.assertNotIn("absent-mount", reply.model_dump_json())
        with patch.object(catalog, "connect", side_effect=mcp_server.AssetError("Missing catalogue at /tmp/test.db")):
            reply = mcp_server.execute("catalogue_stats", {}, chatgpt=True)
            self.assertTrue(reply.is_error)
            self.assertNotIn("/tmp", reply.model_dump_json())
        self.http.assert_not_called()

    def test_real_stdio_offline_client(self):
        self.http.side_effect = [Response(self.thumb), Response(self.data)]
        self.call("preview_asset", asset_id=self.key)
        self.call("download_asset", asset_id=self.key)
        # Use the real launcher against only the synthetic catalogue and cache.
        (self.root / "data").mkdir()
        self.db.rename(self.root / "data" / "catalog.duckdb")
        for name in ("mcp_server.py", "simready-mcp"):
            shutil.copy2(ROOT / name, self.root)
        shutil.copytree(ROOT / "simready_assets", self.root / "simready_assets",
                        ignore=shutil.ignore_patterns("__pycache__"))
        (self.root / ".venv").symlink_to(ROOT / ".venv", target_is_directory=True)
        anyio.run(self.client_check)

    async def client_check(self):
        opts = StdioServerParameters(command=str(self.root / "simready-mcp"), args=["--offline"],
                                     env={"SIMREADY_CACHE_DIR": str(self.root), "SIMREADY_OFFLINE": "0"})
        async with stdio_client(opts) as pipes, ClientSession(*pipes, read_timeout_seconds=10) as client:
            self.assertEqual((await client.initialize()).server_info.name, "simready-glb-tools")
            tools = {t.name: t for t in (await client.list_tools()).tools}
            self.assertEqual(set(tools), set(mcp_server.TOOLS))
            self.assertEqual(len(tools), 8)
            for name, tool in tools.items():
                self.assertFalse(tool.input_schema["additionalProperties"])
                writes = name in ("download_asset", "preview_asset", "refresh_catalogue")
                self.assertEqual(tool.annotations.read_only_hint, not writes)
                self.assertEqual(tool.annotations.open_world_hint, writes)
            args = {"asset_id": self.key}
            image = await client.call_tool("preview_asset", args)
            self.assertEqual(image.content[1].mime_type, "image/webp")
            self.assertEqual(base64.b64decode(image.content[1].data), self.thumb)
            self.assertTrue(image.structured_content["cached"])
            self.assertTrue((await client.call_tool("refresh_catalogue", {})).is_error)
            self.assertTrue((await client.call_tool("download_asset", dict(args, variant="lod3"))).is_error)
            self.assertTrue((await client.call_tool("asset_info", {"asset_id": "missing"})).is_error)
            model = await client.call_tool("download_asset", args)
            self.assertTrue(model.structured_content["cached"])
            self.assertEqual(Path(model.structured_content["local_path"]).read_bytes(), self.data)
            self.assertEqual(len(model.content), 1)
