"""Extract the fitted head, eyes and facial textures from the CC0 character."""
from io import BytesIO
import json
from math import cos, pi, sin
from pathlib import Path
import struct
import sys
from zipfile import ZipFile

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
    with ZipFile(path.with_name("skins01.zip")) as archive:
        skin_color = archive.read("skins/toigo_light_skin_female_freckles/young_lightskinned_female_diffuse_freckles.png")

    def read_view(index):
        view = src["bufferViews"][index]
        start = view.get("byteOffset", 0)
        return binary[start:start+view["byteLength"]]

    def unpack(index, fmt):
        a = src["accessors"][index]
        return list(struct.iter_unpack(fmt, read_view(a["bufferView"])[a.get("byteOffset", 0):][:a["count"]*struct.calcsize(fmt)]))

    def morph(mesh, prim, name):
        target = mesh["extras"]["targetNames"].index(name)
        a = src["accessors"][prim["targets"][target]["POSITION"]]
        # The pinned authoring file stores millimetre-sized offsets as
        # normalized signed shorts, with sparse indices for facial features.
        delta = {}
        if "bufferView" in a:
            delta.update(enumerate(unpack(prim["targets"][target]["POSITION"], "<3h")))
        if "sparse" in a:
            sp = a["sparse"]
            fmt = {5121:"<B",5123:"<H",5125:"<I"}[sp["indices"]["componentType"]]
            ids = struct.iter_unpack(fmt, read_view(sp["indices"]["bufferView"]))
            offsets = struct.iter_unpack("<3h", read_view(sp["values"]["bufferView"]))
            delta.update((i, v) for (i,), v in zip(ids, offsets))
        return {i:tuple(x/32767 for x in offset) for i,offset in delta.items()}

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

    def knit_collar(skin, tris):
        # Build a rolled knit edge on the fitted neck's actual cross-sections.
        # The two hems dip slightly below the overshirt at the back.
        levels = [(1.328,.002),(1.351,.005),(1.373,.005),(1.395,.005),
                  (1.410,.004),(1.416,.004),(1.419,.0055),(1.422,.004),(1.423,.0004)]
        vertices, faces = [], []
        samples = 192
        for row,(height, allowance) in enumerate(levels):
            segments = []
            for k in range(0,len(tris),3):
                p,q,r = (skin[i] for i in tris[k:k+3])
                crossings=[]
                for a,b in ((p,q),(q,r),(r,p)):
                    if (a[1] <= height) != (b[1] <= height):
                        t=(height-a[1])/(b[1]-a[1])
                        crossings.append((a[0]+t*(b[0]-a[0]),a[2]+t*(b[2]-a[2])))
                if len(crossings)==2:
                    segments.append(crossings)
            t=max(0.,min(1.,(1.444-height)/.135))
            center=.027-.147*t*t*(3-2*t)
            for j in range(samples):
                theta=2*pi*j/samples
                dx,dz=cos(theta),sin(theta)
                radius=.032
                for ((ax,az),(bx,bz)) in segments:
                    ex,ez=bx-ax,bz-az
                    denom=dx*ez-dz*ex
                    if abs(denom)<1e-10:
                        continue
                    s=(ax*dz-(az-center)*dx)/denom
                    if 0<=s<=1:
                        radius=max(radius,(ax*ez-(az-center)*ex)/denom)
                radius+=allowance+.00055*cos(48*theta)
                vertices.append((dx*radius,height,center+dz*radius))
                if row:
                    a=(row-1)*samples+j
                    b=(row-1)*samples+(j+1)%samples
                    faces.extend((a,a+samples,b,b,a+samples,b+samples))
        primitive={"attributes":{"POSITION":attribute(vertices,"<3f","VEC3",True)},
                   "indices":attribute([(i,) for i in faces],"<H","SCALAR"),"material":len(out["materials"])}
        # A separate node lets the loader generate normals independently from the facial morphs.
        out["nodes"].append({"name":"Ribbed base layer","mesh":len(out["meshes"])})
        out["scenes"][0]["nodes"].append(len(out["nodes"])-1)
        out["meshes"].append({"primitives":[primitive]})
        out["materials"].append({"name":"Charcoal knit","doubleSided":True,"pbrMetallicRoughness":{
            "baseColorFactor":[.052,.041,.040,1],"roughnessFactor":.96,"metallicFactor":0}})

    def texture(info, crop):
        original = src["textures"][info["index"]]["source"]
        key = (original, crop)
        if key not in texture_ids:
            im = Image.open(BytesIO(skin_color)).convert("RGB") if src["images"][original]["name"]=="skin_albedo" else Image.open(BytesIO(read_view(src["images"][original]["bufferView"])))
            if crop:
                im = im.crop(tuple(round(k*n) for k,n in zip(crop, im.size*2)))
            im.thumbnail((1536, 1536) if crop else (1024,1024), Image.Resampling.LANCZOS)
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
                    return y >= 1.305 and (y > 1.40 or abs(x) < .167)
                ids = [i for k in range(0, len(ids), 3) if all(keep(j) for j in ids[k:k+3]) for i in ids[k:k+3]]
            used = list(dict.fromkeys(ids))
            for name, amount in (("face_cheekbones_incr",.43),("face_jaw_width_decr",.35),
                                 ("face_chin_incr",.18),("face_nose_width_decr",.20)):
                for i, delta in morph(mesh,prim,name).items():
                    pos[i]=tuple(v+amount*d for v,d in zip(pos[i],delta))
            if is_skin:
                # The torso leans over the tank. Guide the buried end of the
                # neck back along the shirt opening, keeping the jaw rigid.
                for i in used:
                    x, y, z = pos[i]
                    t = max(0., min(1., (1.444-y)/.135))
                    ease = t*t*(3-2*t)
                    pos[i] = (x*(1-.70*ease), y, .025+(z-.025)*(1-.68*ease)-.147*ease)
                knit_collar(pos,ids)
                for i in used:
                    x,y,z=pos[i]
                    if y < 1.423:
                        t=max(0.,min(1.,(1.444-y)/.135))
                        center=.027-.147*t*t*(3-2*t)
                        taper=max(.24,1-26*(1.423-y))
                        pos[i]=(x*taper,y,center+(z-center)*taper)
            left,right_eye = morph(mesh,prim,"blink_left"),morph(mesh,prim,"blink_right")
            zero=(0.,0.,0.)
            blink = [tuple(a+b for a,b in zip(left.get(i,zero),right_eye.get(i,zero))) for i in used]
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
            if is_skin:
                pbr.update(baseColorFactor=[1,1,1,1],roughnessFactor=.69)
            if "normalTexture" in mat:
                material["normalTexture"] = texture(mat["normalTexture"], crop)
            out["meshes"][0]["primitives"].append({
                "attributes": {"POSITION": attribute([pos[i] for i in used], "<3f", "VEC3", True),
                               "NORMAL": attribute([norm[i] for i in used], "<3f", "VEC3"),
                               "TEXCOORD_0": attribute(coords, "<2f", "VEC2")},
                "indices": attribute([(remap[i],) for i in ids], "<H", "SCALAR"), "material": len(out["materials"]),
                "targets": [{"POSITION":attribute(blink,"<3f","VEC3",True)}]})
            out["materials"].append(material)
    out["meshes"][0].update(weights=[0],extras={"targetNames":["blink"]})
    out["buffers"] = [{"byteLength": len(packed)}]
    meta = json.dumps(out, separators=(",", ":")).encode()
    meta += b" " * (-len(meta) % 4)
    return (struct.pack("<4sIII4s", b"glTF", 2, 28+len(meta)+len(packed), len(meta), b"JSON") + meta
            + struct.pack("<I4s", len(packed), b"BIN\0") + packed)


if __name__ == "__main__":
    sys.stdout.buffer.write(pack_head(Path(sys.argv[1])))
