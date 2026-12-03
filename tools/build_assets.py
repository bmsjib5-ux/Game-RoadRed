"""Build web-ready game assets from the design files.

- Re-encodes each GLB's textures as smaller JPEGs (separate files) and writes a
  geometry-only GLB plus a <name>.model.json wrapper (base64 of that GLB) that
  the page loads, so it never needs blob: URLs or a .glb content type.
- Crops driver portraits from the character art.

Run from anywhere:  python game/tools/build_assets.py
"""
import base64
import io
import json
import struct
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
DESIGN = ROOT / "design"
OUT = ROOT / "game" / "assets"

# (source glb, output name, max texture size per role)
MODELS = [
    (DESIGN / "vehicles" / "roadred-gt07.glb", "car", {"color": 2048, "normal": 1024, "mr": 1024}),
    (DESIGN / "characters" / "racer-male.glb", "driver-male", {"color": 1024, "normal": 1024, "mr": 512}),
    (DESIGN / "characters" / "racer-female.glb", "driver-female", {"color": 1024, "normal": 1024, "mr": 512}),
]

# (source image, output name, crop box, output size)
PORTRAITS = [
    (DESIGN / "characters" / "racer-male.png", "portrait-male.jpg", (440, 0, 880, 440), (256, 256)),
    (DESIGN / "characters" / "racer-female.png", "portrait-female.jpg", (460, 10, 900, 450), (256, 256)),
    (DESIGN / "characters" / "racer-male.png", "card-male.jpg", (200, 0, 1160, 1280), (480, 640)),
    (DESIGN / "characters" / "racer-female.png", "card-female.jpg", (220, 0, 1180, 1280), (480, 640)),
]


def read_glb(path):
    data = path.read_bytes()
    magic, version, _ = struct.unpack("<III", data[:12])
    assert magic == 0x46546C67 and version == 2, path
    clen, ctype = struct.unpack("<II", data[12:20])
    gltf = json.loads(data[20:20 + clen])
    off = 20 + clen
    blen, _ = struct.unpack("<II", data[off:off + 8])
    return gltf, data[off + 8: off + 8 + blen]


def write_glb(path, gltf, bin_):
    js = json.dumps(gltf, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    bin_ += b"\0" * (-len(bin_) % 4)
    total = 12 + 8 + len(js) + 8 + len(bin_)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(js), 0x4E4F534A))
        f.write(js)
        f.write(struct.pack("<II", len(bin_), 0x004E4942))
        f.write(bin_)


def texture_roles(gltf):
    """Map image index -> role using the first material's texture slots."""
    roles = {}
    for mat in gltf.get("materials", []):
        pbr = mat.get("pbrMetallicRoughness", {})
        slots = {
            "color": pbr.get("baseColorTexture"),
            "mr": pbr.get("metallicRoughnessTexture"),
            "normal": mat.get("normalTexture"),
        }
        for role, ref in slots.items():
            if ref is not None:
                roles[gltf["textures"][ref["index"]]["source"]] = role
    return roles


def build_model(src, name, sizes):
    gltf, bin_ = read_glb(src)
    roles = texture_roles(gltf)
    image_views = set()
    report = {}
    for i, img in enumerate(gltf.get("images", [])):
        bv = gltf["bufferViews"][img["bufferView"]]
        o = bv.get("byteOffset", 0)
        raw = bin_[o:o + bv["byteLength"]]
        image_views.add(img["bufferView"])
        role = roles.get(i)
        if role is None:
            continue
        im = Image.open(io.BytesIO(raw)).convert("RGB")
        im.thumbnail((sizes[role], sizes[role]), Image.LANCZOS)
        out = OUT / f"{name}-{role}.jpg"
        im.save(out, "JPEG", quality=90 if role == "normal" else 85, optimize=True)
        report[role] = (im.size, out.stat().st_size)

    # Drop images/textures/samplers and every texture reference.
    for key in ("images", "textures", "samplers"):
        gltf.pop(key, None)
    for mat in gltf.get("materials", []):
        mat.get("pbrMetallicRoughness", {}).pop("baseColorTexture", None)
        mat.get("pbrMetallicRoughness", {}).pop("metallicRoughnessTexture", None)
        for k in ("normalTexture", "occlusionTexture", "emissiveTexture"):
            mat.pop(k, None)

    # Repack the remaining buffer views.
    new_views, remap, chunks, pos = [], {}, [], 0
    for i, bv in enumerate(gltf["bufferViews"]):
        if i in image_views:
            continue
        o = bv.get("byteOffset", 0)
        raw = bin_[o:o + bv["byteLength"]]
        pad = -pos % 4
        chunks.append(b"\0" * pad)
        pos += pad
        nbv = dict(bv, byteOffset=pos)
        chunks.append(raw)
        pos += len(raw)
        remap[i] = len(new_views)
        new_views.append(nbv)
    gltf["bufferViews"] = new_views
    for acc in gltf.get("accessors", []):
        if "bufferView" in acc:
            acc["bufferView"] = remap[acc["bufferView"]]
    new_bin = b"".join(chunks)
    gltf["buffers"] = [{"byteLength": len(new_bin) + (-len(new_bin) % 4)}]
    out = OUT / f"{name}.glb"
    write_glb(out, gltf, new_bin)
    report["glb"] = out.stat().st_size
    # The page loads the same bytes from a JSON wrapper (hosts that serve data
    # files but not .glb can still deliver it).
    wrapped = OUT / f"{name}.model.json"
    wrapped.write_text(json.dumps({"format": "glb", "bytes": report["glb"], "base64": base64.b64encode(out.read_bytes()).decode()}), encoding="utf-8")
    report["model.json"] = wrapped.stat().st_size
    return report


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for src, name, sizes in MODELS:
        print(name, build_model(src, name, sizes))
    for src, name, box, size in PORTRAITS:
        im = Image.open(src).convert("RGB").crop(box).resize(size, Image.LANCZOS)
        im.save(OUT / name, "JPEG", quality=86, optimize=True)
        print(name, (OUT / name).stat().st_size)


if __name__ == "__main__":
    main()
