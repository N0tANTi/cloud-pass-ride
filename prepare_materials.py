"""Prepare offline JPEGs from the pinned CC0 source photographs."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import subprocess
from tempfile import NamedTemporaryFile

from PIL import Image

SOURCE = Path(__file__).resolve().parent
CACHE = SOURCE / ".cache" / "materials"


def prepare(item):
    name, record = item
    original = CACHE / (name + ".jpg")
    if not original.exists() or sha256(original.read_bytes()).hexdigest() != record["sha256"]:
        with NamedTemporaryFile(dir=CACHE, delete=False) as temp:
            partial = Path(temp.name)
        try:
            subprocess.run(["curl", "--fail", "--silent", "--show-error", "--location",
                            "--retry", "2", "--max-time", "120", "--output", str(partial),
                            record["url"]], check=True)
            if sha256(partial.read_bytes()).hexdigest() != record["sha256"]:
                raise ValueError(f"Checksum mismatch for {name}")
            partial.replace(original)
        finally:
            partial.unlink(missing_ok=True)
    with Image.open(original) as im:
        im = im.convert("RGB")
        im.thumbnail((3584, 1792) if name.startswith("sky_") else (1024, 1024),
                     Image.Resampling.LANCZOS)
        stream = BytesIO()
        im.save(stream, "JPEG", quality=92 if name == "rock_normal" else 87,
                subsampling=0 if name == "rock_normal" else 2, optimize=True)
    (CACHE / "packed" / (name + ".jpg")).write_bytes(stream.getvalue())


if __name__ == "__main__":
    (CACHE / "packed").mkdir(parents=True, exist_ok=True)
    materials = json.loads((SOURCE / "materials.json").read_text("utf-8"))
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(prepare, materials.items()))
