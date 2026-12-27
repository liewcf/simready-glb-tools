import hashlib
import io
import json
import os
import struct
import tempfile
import unittest
import urllib.error
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import cli
from simready_assets import AssetError, DATASET, LICENSE, ORIGINAL, VARIANTS, cache, catalog, transfer


def tiny_glb(external=False):
    doc = {"asset": {"version": "2.0"}, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
           "meshes": [{"primitives": [{"attributes": {"POSITION": 0}}]}],
           "accessors": [{"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3"}],
           "bufferViews": [{"buffer": 0, "byteLength": 36}], "buffers": [{"byteLength": 36}]}
    if external:
        doc["images"] = [{"uri": "https://example.invalid/resource"}]
    body = json.dumps(doc).encode()
    body += b" " * (-len(body) % 4)
    data = struct.pack("<I4s9f", 36, b"BIN\0", 0, 0, 0, 1, 0, 0, 0, 1, 0)
    return struct.pack("<4sIII4s", b"glTF", 2, len(body) + 20 + len(data), len(body), b"JSON") + body + data


def git_hash(content):
    return hashlib.sha1(f"blob {len(content)}\0".encode() + content).hexdigest()


def lines(rows):
    return b"\n".join(json.dumps(row).encode() for row in rows)


class Response(io.BytesIO):
    def geturl(self):
        return "https://example.invalid/file"


class LibraryFixture(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        environment = patch.dict(os.environ, {"SIMREADY_OFFLINE":"0"})
        environment.start()
        self.addCleanup(environment.stop)
        self.root = Path(temp.name).resolve()
        self.db = self.root / "catalog.duckdb"
        self.data = tiny_glb()
        self.thumb = b"RIFF\x04\x00\x00\x00WEBP"
        self.files = {}
        self.meta, self.manifest, self.gpu = [], [], []
        for key, count in [("food_apple_a01", 1), ("handTool_greenApple_b01", 300)]:
            glb, engine, thumbnail = f"glb/{key}.glb", f"engine/{key}/{key}.glb", f"thumbs/{key}.webp"
            self.meta.append(dict(asset=key, category=key.split('_')[0], draw_calls=1, textures=1,
                                  rigid_bodies=1, joints=0, license=LICENSE, glb=glb, triangles=count,
                                  file_name=engine, thumbnail=thumbnail))
            self.manifest.append(dict(asset=key, license=LICENSE, bounds={"min":[0,0,0],"max":[1,2,3]}))
            self.gpu.append(dict(id=key, levels={f"lod{i}":{"triangles":max(1,count//(2**i))} for i in range(4)}))
            paths = [glb, engine, thumbnail, f"glb_ktx2/{key}.glb", f"mobile/{key}/{key}.glb",
                     *(f"lods/{key}/{key}_lod{i}.glb" for i in range(1,4))]
            for name in paths:
                content = self.thumb if name == thumbnail else self.data
                f = {"rfilename":name, "size":len(content), "blobId":git_hash(content)}
                if name == glb:
                    f["lfs"] = {"sha256":hashlib.sha256(content).hexdigest()}
                self.files[name] = f
        self.build()
        with catalog.connect(self.db) as db:
            self.item = catalog.info(db, "FOOD_APPLE_A01")
        network = patch("urllib.request.urlopen", side_effect=AssertionError("Unexpected network access"))
        self.http = network.start()
        self.addCleanup(network.stop)

    def build(self):
        catalog.build(self.db,"a"*40,"b"*40,self.files,lines(self.meta),lines(self.manifest),lines(self.gpu))


class LibraryTests(LibraryFixture):
    def test_search_terms_filters_and_order(self):
        with catalog.connect(self.db) as db:
            self.assertEqual(len(catalog.search(db, "APPLE")),2)
            self.assertEqual(catalog.search(db, "green apple", category="handtool")[0]["triangles"],300)
            self.assertEqual(catalog.search(db, "green", category="food"),[])
            self.assertEqual(catalog.search(db, "apple", max_mb=.00001),[])
            self.assertEqual(catalog.search(db, "apple", min_mb=2),[])
            self.assertEqual(catalog.search(db, "apple", min_triangles=2, max_triangles=60),[])
            hits = catalog.search(db, "apple", variant="lod3", min_triangles=2, max_triangles=60)
            self.assertEqual(hits[0]["triangles"],37)
            self.assertEqual(len(hits),1)
            self.assertTrue(catalog.search(db, "green", variant="mobile")[0]["estimated"])
            self.assertEqual(catalog.search(db, "'; DROP TABLE assets;--"),[])
            self.assertEqual(catalog.stats(db)["assets"],2)
            with self.assertRaises(AssetError):
                catalog.info(db, "../bad")

    def test_paths_revision_bounds_and_licence(self):
        self.assertEqual(self.item["dimensions_m"],[1,2,3])
        self.assertEqual(self.item["license"],LICENSE)
        self.assertEqual(set(self.item["variants"]), {*VARIANTS, "preview"})
        for spec in self.item["variants"].values():
            self.assertIn("/resolve/" + "a"*40 + "/",spec["url"])
            self.assertIn(spec["path"],self.files)

    def test_refresh_is_metadata_only(self):
        content = [lines(self.meta),lines(self.manifest),lines(self.gpu)]
        files = list(self.files.values()) + [dict(rfilename=p, blobId=git_hash(b), size=len(b))
                                               for p,b in zip(catalog.TABLES,content)]
        def card(name, revision):
            return Response(json.dumps({"id":name, "sha":revision*40,"cardData":{"license":"cc-by-4.0"},
                                        "siblings":files}).encode())
        self.http.side_effect=[card(DATASET,"c"),card(ORIGINAL,"d"),*(Response(v) for v in content)]
        catalog.refresh(self.db)
        urls=[call.args[0].full_url for call in self.http.call_args_list]
        self.assertEqual(len(urls),5)
        self.assertFalse(any(u.endswith((".webp",".glb",".parquet")) for u in urls))
        with catalog.connect(self.db) as db:
            self.assertEqual(catalog.stats(db)["revision"],"c"*40)

    def test_failed_refresh_preserves_working_catalogue(self):
        original=self.db.read_bytes()
        self.meta[1]["license"]="unknown"
        with self.assertRaises(AssetError):
            self.build()
        self.assertEqual(original,self.db.read_bytes())
        self.gpu.pop()
        with self.assertRaises(AssetError):
            self.build()
        self.assertEqual(original,self.db.read_bytes())

    def test_download_then_offline_reuse(self):
        self.http.side_effect=[Response(self.data)]
        first=cache.retrieve(self.item,"glb",self.root,timeout=13)
        self.assertFalse(first["cached"])
        self.assertEqual(first["measured_triangles"],1)
        self.assertEqual(first["sha256"],hashlib.sha256(self.data).hexdigest())
        for offline in (True,False):
            result=cache.retrieve(self.item,"glb",self.root,offline=offline)
            self.assertTrue(result["cached"])
            self.assertEqual(Path(result["local_path"]).read_bytes(),self.data)
        self.assertEqual(self.http.call_count,1)
        self.assertEqual(self.http.call_args.kwargs["timeout"],13)
        entries=list(cache.records(self.root))
        self.assertEqual(len(entries),1)
        self.assertIn(first["url"],cache.attribution(entries))
        self.assertIn("creativecommons.org/licenses/by/4.0/",cache.attribution(entries))

    def test_preview_and_non_lfs(self):
        self.http.side_effect=[Response(self.thumb),Response(self.data)]
        thumb=cache.retrieve(self.item,"preview",self.root)
        self.assertTrue(thumb["local_path"].endswith(".webp"))
        self.assertTrue(cache.retrieve(self.item,"preview",self.root,offline=True)["cached"])
        result=cache.retrieve(self.item,"mobile",self.root)
        self.assertEqual(result["digest"],git_hash(self.data))
        self.assertEqual(result["measured_triangles"],1)
        self.assertEqual(len(list(cache.records(self.root,previews=True))),2)
        self.assertEqual(len(list(cache.records(self.root))),1)

    def test_duplicates_and_parallel_readers(self):
        self.http.side_effect=[Response(self.data)]
        with ThreadPoolExecutor(max_workers=4) as threads:
            results=list(threads.map(lambda _:cache.retrieve(self.item,"glb",self.root),range(8)))
        self.assertEqual(sum(not r["cached"] for r in results),1)
        self.assertEqual(self.http.call_count,1)
        self.assertEqual(len(list((self.root/"objects").iterdir())),1)
        self.assertEqual(len(list(cache.records(self.root))),1)

    def test_missing_cache_mount_and_budget(self):
        with self.assertRaises(AssetError):
            cache.retrieve(self.item,"glb",self.root,offline=True)
        with self.assertRaises(AssetError):
            cache.retrieve(self.item,"glb",self.root,max_bytes=3)
        with patch.dict(os.environ, {"SIMREADY_CACHE_DIR":str(self.root)}):
            self.assertEqual(cache.cache_root(),self.root)
        missing=self.root/"unmounted"
        with self.assertRaises(AssetError):
            cache.cache_root(missing)
        self.assertFalse(missing.exists())
        self.http.assert_not_called()

    @patch("time.sleep")
    def test_retry_then_success(self, sleep):
        error=urllib.error.HTTPError("https://example.invalid",429,"busy",{"Retry-After":"3"},None)
        self.http.side_effect=[error,TimeoutError("timeout"),Response(self.data)]
        result=cache.retrieve(self.item,"glb",self.root)
        self.assertEqual(result["bytes"],len(self.data))
        self.assertEqual([v.args[0] for v in sleep.call_args_list],[3,2])

    @patch("time.sleep")
    def test_truncation_and_checksum_fail_closed(self, _):
        wrong=b"!"*len(self.data)
        self.http.side_effect=[Response(self.data[:5]),Response(wrong+b"!"),Response(wrong)]
        with self.assertRaisesRegex(AssetError,"checksum"):
            cache.retrieve(self.item,"glb",self.root)
        self.assertEqual(self.http.call_count,3)
        self.assertFalse(list((self.root/"objects").iterdir()))
        self.assertEqual(list(cache.records(self.root)),[])

    def test_corruption_offline_and_repair(self):
        self.http.side_effect=[Response(self.data),Response(self.data)]
        r=cache.retrieve(self.item,"glb",self.root)
        path=Path(r["local_path"])
        path.write_bytes(b"broken")
        with self.assertRaises(transfer.IntegrityError):
            cache.retrieve(self.item,"glb",self.root,offline=True)
        self.assertEqual(self.http.call_count,1)
        self.assertFalse(cache.retrieve(self.item,"glb",self.root)["cached"])
        self.assertEqual(path.read_bytes(),self.data)

    def test_interrupted_receipt_is_recovered_offline(self):
        self.http.side_effect = [Response(self.data)]
        first = cache.retrieve(self.item, "glb", self.root)
        next((self.root / "records").glob("*.json")).unlink()
        r = cache.retrieve(self.item, "glb", self.root, offline=True)
        self.assertTrue(r["cached"])
        self.assertEqual(first["sha256"], r["sha256"])
        self.assertEqual(len(list(cache.records(self.root))), 1)
        self.http.assert_called_once()

    def test_damaged_receipt_is_repaired_without_downloading(self):
        self.http.side_effect = [Response(self.data)]
        first = cache.retrieve(self.item, "glb", self.root)
        receipt = next((self.root / "records").glob("*.json"))
        for bad in ("{", "{}", json.dumps({**first, "file": "../wrong.glb"})):
            receipt.write_text(bad)
            with self.assertRaisesRegex(ValueError, "Invalid receipt"):
                list(cache.records(self.root))
            hit = cache.retrieve(self.item, "glb", self.root, offline=True)
            self.assertTrue(hit["cached"])
            self.assertEqual(list(cache.records(self.root))[0]["sha256"], first["sha256"])
        self.http.assert_called_once()

    def test_offline_environment_blocks_library_calls(self):
        with patch.dict(os.environ, {"SIMREADY_OFFLINE":"1"}):
            with self.assertRaises(AssetError):
                catalog.refresh(self.db)
            with self.assertRaises(AssetError):
                cache.retrieve(self.item, "glb", self.root)
        self.http.assert_not_called()

    def test_permanent_http_error(self):
        self.http.side_effect=urllib.error.HTTPError("https://example.invalid",404,"gone",{},None)
        with self.assertRaisesRegex(AssetError,"404"):
            cache.retrieve(self.item,"glb",self.root)
        self.http.assert_called_once()

    def test_reject_invalid_or_external_models_even_with_valid_digest(self):
        for data in (b"HTML error",tiny_glb(external=True)):
            self.item["variants"]["glb"].update(bytes=len(data),digest=git_hash(data))
            self.http.side_effect=[Response(data)]
            with self.assertRaises(transfer.IntegrityError):
                cache.retrieve(self.item,"glb",self.root)
            self.assertFalse(list((self.root/"objects").iterdir()))

    def test_cli_json_and_offline_refresh(self):
        stdout,stderr=io.StringIO(),io.StringIO()
        connect=catalog.connect
        with patch.object(catalog,"connect",lambda:connect(self.db)), redirect_stdout(stdout), redirect_stderr(stderr):
            self.assertEqual(cli.main(["--offline","search","apple","--category","food","--json"]),0)
            self.assertEqual(cli.main(["refresh","--offline"]),1)
            self.assertEqual(cli.main(["info","missing"]),1)
        self.assertEqual(json.loads(stdout.getvalue())[0]["asset"],"food_apple_a01")
        self.assertIn("Offline",stderr.getvalue())
        self.assertIn("Unknown asset",stderr.getvalue())
        self.http.assert_not_called()


if __name__ == "__main__":
    unittest.main()
