"""Extract the fitted head, eyes and facial textures from the CC0 character."""
from io import BytesIO
import json
from pathlib import Path
import struct
import sys

from PIL import Image


def pack_head(path):
    raw = path.read_bytes()
    size = struct.unpack_from("<I", raw, 12)[0]
    src = json.loads(raw[20:20+size])
    binary = memoryview(raw)[28+size:]
    out = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}],
           "nodes": [{"name": "MakeHuman rider head", "mesh": 0}], "meshes": [{"primitives": []}],
           "extensionsUsed": ["EXT_texture_webp"], "materials": [], "textures": [], "images": [],
           "accessors": [], "bufferViews": []}
    packed = bytearray()

    def read_view(index):
        view = src["bufferViews"][index]
        start = view.get("byteOffset", 0)
        return binary[start:start+view["byteLength"]]

    def unpack(index, fmt):
        a = src["accessors"][index]
        return list(struct.iter_unpack(fmt, read_view(a["bufferView"])[a.get("byteOffset", 0):][:a["count"]*struct.calcsize(fmt)]))

    def add_view(data):
        out["bufferViews"].append({"buffer": 0, "byteOffset": len(packed), "byteLength": len(data)})
        packed.extend(data)
        packed.extend(bytes(-len(packed) % 4))
        return len(out["bufferViews"])-1

    def attribute(values, fmt, kind, position=False):
        data = b"".join(struct.pack(fmt, *v) for v in values)
        a = {"bufferView": add_view(data), "componentType": 5123 if fmt == "<H" else 5126,
             "type": kind, "count": len(values)}
        if position:
            a.update(min=list(map(min, zip(*values))), max=list(map(max, zip(*values))))
        out["accessors"].append(a)
        return len(out["accessors"])-1

    def texture(info, crop):
        original = src["textures"][info["index"]]["source"]
        key = (original, crop)
        if key not in texture_ids:
            im = Image.open(BytesIO(read_view(src["images"][original]["bufferView"])))
            if crop:
                im = im.crop(tuple(round(k*n) for k,n in zip(crop, im.size*2)))
            im.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
            stream = BytesIO()
            im.save(stream, "WEBP", quality=95, method=4)
            image_index = len(out["images"])
            out["images"].append({"bufferView": add_view(stream.getvalue()), "mimeType": "image/webp"})
            texture_ids[key] = len(out["textures"])
            out["textures"].append({"extensions": {"EXT_texture_webp": {"source": image_index}}})
        return {**info, "index": texture_ids[key]}

    texture_ids = {}
    for mesh in src["meshes"]:
        for prim in mesh["primitives"]:
            at = prim["attributes"]
            pos, norm, uv = unpack(at["POSITION"], "<3f"), unpack(at["NORMAL"], "<3f"), unpack(at["TEXCOORD_0"], "<2f")
            ids = [i for i, in unpack(prim["indices"], "<H")]
            is_skin = mesh["name"] == "base"
            if is_skin:
                def keep(i):
                    x, y, _ = pos[i]
                    return y >= 1.391 and (y > 1.425 or abs(x) < .071)
                ids = [i for k in range(0, len(ids), 3) if all(keep(j) for j in ids[k:k+3]) for i in ids[k:k+3]]
            used = list(dict.fromkeys(ids))
            remap = {j:i for i,j in enumerate(used)}
            coords = [uv[i] for i in used]
            crop = None
            if is_skin:
                u,v = zip(*coords)
                crop = max(0,min(u)-.003),max(0,min(v)-.003),min(1,max(u)+.003),min(1,max(v)+.003)
                x,y,right,bottom = crop
                coords = [((u-x)/(right-x),(v-y)/(bottom-y)) for u,v in coords]
            mat = src["materials"][prim["material"]]
            pbr = mat["pbrMetallicRoughness"].copy()
            if "baseColorTexture" in pbr:
                pbr["baseColorTexture"] = texture(pbr["baseColorTexture"], crop)
            material = {k:mat[k] for k in ("name","alphaMode","alphaCutoff","doubleSided") if k in mat}
            material["pbrMetallicRoughness"] = pbr
            if "normalTexture" in mat:
                material["normalTexture"] = texture(mat["normalTexture"], crop)
            out["meshes"][0]["primitives"].append({
                "attributes": {"POSITION": attribute([pos[i] for i in used], "<3f", "VEC3", True),
                               "NORMAL": attribute([norm[i] for i in used], "<3f", "VEC3"),
                               "TEXCOORD_0": attribute(coords, "<2f", "VEC2")},
                "indices": attribute([(remap[i],) for i in ids], "<H", "SCALAR"), "material": len(out["materials"])})
            out["materials"].append(material)
    out["buffers"] = [{"byteLength": len(packed)}]
    meta = json.dumps(out, separators=(",", ":")).encode()
    meta += b" " * (-len(meta) % 4)
    return (struct.pack("<4sIII4s", b"glTF", 2, 28+len(meta)+len(packed), len(meta), b"JSON") + meta
            + struct.pack("<I4s", len(packed), b"BIN\0") + packed)


if __name__ == "__main__":
    sys.stdout.buffer.write(pack_head(Path(sys.argv[1])))
