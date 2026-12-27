"""Bounded HTTPS transfers. Verify LFS SHA-256 or Git blob IDs before use."""

import hashlib
import http.client
import io
import time
import urllib.error
import urllib.request
from pathlib import Path

from . import AssetError


class IntegrityError(AssetError):
    pass


def identity(entry):
    lfs = entry.get("lfs")
    return lfs["sha256"] if lfs else entry["blobId"]


def _copy(stream, target, size, digest, limit):
    sha = hashlib.sha256()
    git = hashlib.sha1(f"blob {size}\0".encode()) if digest and len(digest) == 40 else None
    received = 0
    while chunk := stream.read(256 * 1024):
        received += len(chunk)
        if received > limit or (size is not None and received > size):
            raise IntegrityError("Response exceeds expected size")
        sha.update(chunk)
        if git:
            git.update(chunk)
        if target:
            target.write(chunk)
    if size is not None and received != size:
        raise IntegrityError(f"Expected {size} bytes, received {received}")
    if digest and (git or sha).hexdigest() != digest:
        raise IntegrityError("Upstream checksum mismatch")
    return sha.hexdigest()


def verify(path: Path, size: int, digest: str):
    with path.open("rb") as stream:
        return _copy(stream, None, size, digest, size)


def fetch(url, target, *, size=None, digest=None, limit=24_000_000, timeout=30, attempts=3):
    """Stream to an unpublished, seekable file. Never retry a permanent HTTP error."""
    request = urllib.request.Request(url, headers={"User-Agent": "simready-glb-tools/1.0"})
    for attempt in range(attempts):
        target.seek(0)
        target.truncate()
        delay = 2 ** attempt
        try:
            with urllib.request.urlopen(request, timeout=timeout) as stream:
                if not stream.geturl().startswith("https://"):
                    raise AssetError("Refusing an insecure download redirect")
                return _copy(stream, target, size, digest, limit)
        except urllib.error.HTTPError as exc:
            if exc.code not in (408, 429, 500, 502, 503, 504):
                raise AssetError(f"HTTP {exc.code} for {url}") from exc
            retry = exc.headers.get("Retry-After", "")
            if retry.isdecimal():
                delay = min(60, int(retry))
            reason = f"HTTP {exc.code}"
        except (urllib.error.URLError, TimeoutError, ConnectionError,
                http.client.HTTPException, IntegrityError) as exc:
            reason = str(exc)
        if attempt + 1 < attempts:
            time.sleep(delay)
    raise AssetError(f"{url} failed after {attempts} attempts ({reason})")


def metadata(url, entry=None):
    target = io.BytesIO()
    expected = dict(size=entry["size"], digest=identity(entry)) if entry else {}
    fetch(url, target, **expected)
    return target.getvalue()
