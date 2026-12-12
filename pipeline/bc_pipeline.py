"""BattleCarts local asset pipeline.

    text prompt --SDXL (ComfyUI)--> concept image --Hunyuan3D 2.1 (ComfyUI)--> raw mesh
        --Blender (n64ify.py)--> low-poly, vertex-coloured GLB --> public/assets + manifest.json

Textures, item icons and billboard sprites stop after the image stage and are
post-processed (downscaled, palette-reduced, background removed) with Pillow.

Run through pipeline.bat so it uses ComfyUI's embedded Python (has Pillow + numpy).
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.request
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # embedded python's ._pth does not add the script dir

from PIL import Image, ImageDraw, ImageFilter  # noqa: E402
import numpy as np  # noqa: E402


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


CFG = load_json(os.path.join(HERE, "pipeline.config.json"))
ASSETS = {k: v for k, v in load_json(os.path.join(HERE, "assets.json")).items() if not k.startswith("_")}
rel = lambda p: os.path.normpath(os.path.join(HERE, p))
GAME_ASSETS = rel(CFG["game_assets"])
WORK = rel(CFG["work_dir"])
MANIFEST = os.path.join(GAME_ASSETS, "manifest.json")


def log(*a):
    print("[pipeline]", *a, flush=True)


# ------------------------------------------------------------------ ComfyUI client
class Comfy:
    def __init__(self, url):
        self.url = url.rstrip("/")
        self.client_id = uuid.uuid4().hex

    def _req(self, path, data=None, headers=None, timeout=60):
        req = urllib.request.Request(self.url + path, data=data, headers=headers or {})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read()

    def alive(self):
        try:
            json.loads(self._req("/system_stats", timeout=3))
            return True
        except Exception:
            return False

    def upload_image(self, path):
        boundary = uuid.uuid4().hex
        name = f"bc_{uuid.uuid4().hex[:8]}_{os.path.basename(path)}"
        with open(path, "rb") as f:
            payload = f.read()
        body = (
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{name}\"\r\n"
            f"Content-Type: image/png\r\n\r\n"
        ).encode() + payload + f"\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"overwrite\"\r\n\r\ntrue\r\n--{boundary}--\r\n".encode()
        res = json.loads(self._req("/upload/image", body, {"Content-Type": f"multipart/form-data; boundary={boundary}"}))
        return res["name"] if not res.get("subfolder") else f"{res['subfolder']}/{res['name']}"

    def run(self, graph, timeout=900):
        body = json.dumps({"prompt": graph, "client_id": self.client_id}).encode()
        try:
            res = json.loads(self._req("/prompt", body, {"Content-Type": "application/json"}))
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"ComfyUI rejected the workflow: {e.read().decode(errors='replace')}")
        pid = res["prompt_id"]
        t0 = time.time()
        while time.time() - t0 < timeout:
            hist = json.loads(self._req(f"/history/{pid}"))
            if pid in hist:
                entry = hist[pid]
                status = entry.get("status", {})
                if status.get("status_str") == "error":
                    msgs = [m for m in status.get("messages", []) if m[0] == "execution_error"]
                    raise RuntimeError(f"ComfyUI execution error: {json.dumps(msgs)[:1500]}")
                if status.get("completed", True):
                    return entry["outputs"]
            time.sleep(1.0)
        raise TimeoutError("ComfyUI job timed out")

    def download(self, fileinfo, dest):
        q = urllib.parse.urlencode({"filename": fileinfo["filename"], "subfolder": fileinfo.get("subfolder", ""), "type": fileinfo.get("type", "output")})
        data = self._req(f"/view?{q}", timeout=300)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "wb") as f:
            f.write(data)
        return dest


def output_files(outputs, exts):
    found = []
    for node_out in outputs.values():
        for val in node_out.values():
            if isinstance(val, list):
                for item in val:
                    if isinstance(item, dict) and str(item.get("filename", "")).lower().endswith(exts):
                        found.append(item)
    return found


# ------------------------------------------------------------------ workflows (ComfyUI API format)
def sdxl_graph(prompt, negative, seed, width=1024, height=1024):
    return {
        "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": CFG["image_checkpoint"]}},
        "2": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["1", 1]}},
        "3": {"class_type": "CLIPTextEncode", "inputs": {"text": negative, "clip": ["1", 1]}},
        "4": {"class_type": "EmptyLatentImage", "inputs": {"width": width, "height": height, "batch_size": 1}},
        "5": {"class_type": "KSampler", "inputs": {
            "model": ["1", 0], "positive": ["2", 0], "negative": ["3", 0], "latent_image": ["4", 0],
            "seed": seed, "steps": CFG["image_steps"], "cfg": CFG["image_cfg"],
            "sampler_name": "dpmpp_2m", "scheduler": "karras", "denoise": 1.0}},
        "6": {"class_type": "VAEDecode", "inputs": {"samples": ["5", 0], "vae": ["1", 2]}},
        "7": {"class_type": "SaveImage", "inputs": {"images": ["6", 0], "filename_prefix": "battlecarts/concept"}},
        # BiRefNet background removal (native ComfyUI node) -> saved as a greyscale mask
        "8": {"class_type": "LoadBackgroundRemovalModel", "inputs": {"bg_removal_name": CFG["bg_removal_model"]}},
        "9": {"class_type": "RemoveBackground", "inputs": {"bg_removal_model": ["8", 0], "image": ["6", 0]}},
        "10": {"class_type": "MaskToImage", "inputs": {"mask": ["9", 0]}},
        "11": {"class_type": "SaveImage", "inputs": {"images": ["10", 0], "filename_prefix": "battlecarts/mask"}},
    }


def hunyuan_graph(image_name, seed):
    # Mirrors ComfyUI's built-in "Hunyuan3D 2.1" template (shape stage).
    return {
        "1": {"class_type": "ImageOnlyCheckpointLoader", "inputs": {"ckpt_name": CFG["model_checkpoint"]}},
        "2": {"class_type": "LoadImage", "inputs": {"image": image_name}},
        "3": {"class_type": "ModelSamplingAuraFlow", "inputs": {"model": ["1", 0], "shift": 1.0}},
        "4": {"class_type": "EmptyLatentHunyuan3Dv2", "inputs": {"resolution": 4096, "batch_size": 1}},
        "5": {"class_type": "CLIPVisionEncode", "inputs": {"clip_vision": ["1", 1], "image": ["2", 0], "crop": "center"}},
        "6": {"class_type": "Hunyuan3Dv2Conditioning", "inputs": {"clip_vision_output": ["5", 0]}},
        "7": {"class_type": "KSampler", "inputs": {
            "model": ["3", 0], "positive": ["6", 0], "negative": ["6", 1], "latent_image": ["4", 0],
            "seed": seed, "steps": CFG["mesh_steps"], "cfg": CFG["mesh_cfg"],
            "sampler_name": "euler", "scheduler": "normal", "denoise": 1.0}},
        "8": {"class_type": "VAEDecodeHunyuan3D", "inputs": {"samples": ["7", 0], "vae": ["1", 2], "num_chunks": 8000, "octree_resolution": CFG["octree_resolution"]}},
        "9": {"class_type": "VoxelToMesh", "inputs": {"voxel": ["8", 0], "algorithm": "surface net", "threshold": 0.6}},
        "10": {"class_type": "SaveGLB", "inputs": {"mesh": ["9", 0], "filename_prefix": "battlecarts/mesh"}},
    }


# ------------------------------------------------------------------ image post-processing
def remove_white_bg(img, tol=28):
    """Flood-fill near-white background from the borders into transparency."""
    rgb = np.asarray(img.convert("RGB")).astype(np.int16)
    h, w, _ = rgb.shape
    near_white = (rgb.min(axis=2) > 255 - tol) & ((rgb.max(axis=2) - rgb.min(axis=2)) < tol)
    fill = Image.fromarray(near_white.astype(np.uint8) * 255, "L")
    border = [(x, y) for x in range(0, w, 8) for y in (0, h - 1)] + [(x, y) for y in range(0, h, 8) for x in (0, w - 1)]
    for xy in border:
        if fill.getpixel(xy) == 255:
            ImageDraw.floodfill(fill, xy, 128)
    mask = np.asarray(fill) == 128
    alpha = np.where(mask, 0, 255).astype(np.uint8)
    out = img.convert("RGBA")
    out.putalpha(Image.fromarray(alpha).filter(ImageFilter.MinFilter(3)))
    return out


def n64_downscale(img, size, colors=48, keep_alpha=False):
    """Downscale like a 64x64 N64 texture: area filter, light sharpen, small palette."""
    small = img.resize(size, Image.Resampling.LANCZOS)
    if keep_alpha:
        a = small.getchannel("A").point(lambda v: 255 if v > 127 else 0)
        rgb = small.convert("RGB").quantize(colors, method=Image.Quantize.MEDIANCUT).convert("RGB")
        rgb.putalpha(a)
        return rgb
    return small.convert("RGB").filter(ImageFilter.SHARPEN).quantize(colors, method=Image.Quantize.MEDIANCUT).convert("RGB")


def make_tileable(img):
    """Cross-fade the image with a half-offset copy of itself so edges wrap."""
    w, h = img.size
    a = np.asarray(img.convert("RGB")).astype(np.float32)
    b = np.roll(np.roll(a, w // 2, axis=1), h // 2, axis=0)
    yy, xx = np.mgrid[0:h, 0:w]
    edge = np.minimum(np.minimum(xx, w - 1 - xx) / (w / 2), np.minimum(yy, h - 1 - yy) / (h / 2))
    m = np.clip(edge * 2, 0, 1)[..., None]
    return Image.fromarray((a * m + b * (1 - m)).astype(np.uint8))


# ------------------------------------------------------------------ manifest
def manifest_set(section, key, value):
    m = load_json(MANIFEST) if os.path.exists(MANIFEST) else {}
    for s in ("textures", "icons", "models"):
        m.setdefault(s, {})
    if value is None:
        m[section].pop(key, None)
    else:
        m[section][key] = value
    with open(MANIFEST, "w", encoding="utf-8") as f:
        json.dump(m, f, indent=2)
    log(f"manifest: {section}.{key} = {value}")


# ------------------------------------------------------------------ stages
def comfy():
    c = Comfy(CFG["comfy_url"])
    if not c.alive():
        sys.exit(f"ComfyUI is not reachable at {CFG['comfy_url']}. Start it with pipeline\\start-comfy.bat first.")
    return c


def stage_concept(asset_id, recipe, force=False):
    out = os.path.join(WORK, asset_id, "concept.png")
    if os.path.exists(out) and not force:
        log(f"{asset_id}: reusing concept image ({out}); use --force to regenerate")
        return out
    c = comfy()
    w, h = 1024, 1024
    if recipe["type"] == "sprite":
        w, h = 768, 1344
    elif recipe.get("aspect", 1) == 2:
        w, h = 1344, 768
    prompt = f"{recipe['prompt']}, {CFG['style_suffix']}"
    log(f"{asset_id}: generating concept image (SDXL, seed {recipe.get('seed', 0)})")
    outputs = c.run(sdxl_graph(prompt, CFG["negative"], recipe.get("seed", 0), w, h))
    imgs = output_files(outputs, (".png", ".jpg", ".webp"))
    concept = [i for i in imgs if "concept" in i["filename"]]
    mask = [i for i in imgs if "mask" in i["filename"]]
    if not concept:
        raise RuntimeError("SDXL workflow produced no image")
    c.download(concept[0], out)
    if mask:
        mpath = c.download(mask[0], os.path.join(WORK, asset_id, "mask.png"))
        rgba = Image.open(out).convert("RGBA")
        rgba.putalpha(Image.open(mpath).convert("L").resize(rgba.size))
        rgba.save(os.path.join(WORK, asset_id, "cutout.png"))
    log(f"{asset_id}: concept -> {out}")
    return out


def largest_object(img):
    """Keep only the biggest opaque blob (drops stray extra objects SDXL sometimes adds)."""
    try:
        from scipy import ndimage
    except ImportError:
        return img
    a = np.asarray(img.getchannel("A")) > 127
    labels, n = ndimage.label(a)
    if n <= 1:
        return img
    sizes = ndimage.sum(a, labels, range(1, n + 1))
    keep = labels == (int(np.argmax(sizes)) + 1)
    keep = ndimage.binary_dilation(keep, iterations=2) & a
    out = img.copy()
    out.putalpha(Image.fromarray((keep * 255).astype(np.uint8)))
    return out


def cutout(asset_id, concept):
    """RGBA subject with background removed (BiRefNet mask, or white-key fallback)."""
    p = os.path.join(WORK, asset_id, "cutout.png")
    if os.path.exists(p):
        img = Image.open(p).convert("RGBA")
        a = img.getchannel("A").point(lambda v: 255 if v > 110 else 0)
        img.putalpha(a)
        return img
    return remove_white_bg(Image.open(concept))


def stage_mesh(asset_id, recipe, concept, force=False):
    raw = os.path.join(WORK, asset_id, "raw.glb")
    if os.path.exists(raw) and not force:
        log(f"{asset_id}: reusing raw mesh ({raw})")
        return raw
    c = comfy()
    # Hunyuan3D wants the subject isolated: white background is fine, but trim it to the object.
    img = cutout(asset_id, concept)
    bbox = img.getchannel("A").getbbox()
    if bbox:
        img = img.crop(bbox)
    side = int(max(img.size) * 1.15)
    canvas = Image.new("RGBA", (side, side), (255, 255, 255, 255))
    canvas.alpha_composite(img, ((side - img.width) // 2, (side - img.height) // 2))
    prepped = os.path.join(WORK, asset_id, "mesh_input.png")
    canvas.convert("RGB").save(prepped)
    name = c.upload_image(prepped)
    log(f"{asset_id}: generating 3D mesh (Hunyuan3D 2.1) - this takes ~30-90 s")
    outputs = c.run(hunyuan_graph(name, recipe.get("seed", 0)), timeout=1800)
    glbs = output_files(outputs, (".glb",))
    if not glbs:
        raise RuntimeError(f"Hunyuan3D workflow produced no GLB. Outputs: {json.dumps(outputs)[:500]}")
    c.download(glbs[0], raw)
    log(f"{asset_id}: raw mesh -> {raw}")
    return raw


def stage_blender(asset_id, recipe, src, colors_from=None, keep_materials=False):
    dest_rel = f"models/{asset_id}.glb"
    dest = os.path.join(GAME_ASSETS, dest_rel)
    preview = os.path.join(WORK, asset_id, "preview.png")
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    os.makedirs(os.path.dirname(preview), exist_ok=True)
    job = {
        "src": os.path.abspath(src), "dest": dest, "preview": preview,
        "tris": recipe.get("tris", 1500), "orient": recipe.get("orient", "none"),
        "colors_from": os.path.abspath(colors_from) if colors_from else None,
        "keep_materials": keep_materials, "auto_orient": recipe.get("auto_orient", True),
    }
    job_path = os.path.join(WORK, asset_id, "blender_job.json")
    with open(job_path, "w", encoding="utf-8") as f:
        json.dump(job, f, indent=2)
    script = os.path.join(HERE, "blender", "n64ify.py")
    log(f"{asset_id}: Blender n64ify (target {job['tris']} tris)")
    r = subprocess.run([CFG["blender"], "--background", "--factory-startup", "--python", script, "--", job_path],
                       capture_output=True, text=True)
    tail = "\n".join((r.stdout + r.stderr).splitlines()[-25:])
    if r.returncode != 0 or not os.path.exists(dest):
        raise RuntimeError(f"Blender failed:\n{tail}")
    for line in r.stdout.splitlines():
        if line.startswith("[n64ify]"):
            print("   ", line)
    manifest_set("models", asset_id, {"file": dest_rel, "yaw": recipe.get("yaw", 0), "length": recipe.get("length", 2.8)})
    log(f"{asset_id}: model -> {dest}  (preview: {preview})")


def build(asset_id, force=False, stage=None):
    recipe = ASSETS.get(asset_id)
    if not recipe:
        sys.exit(f"Unknown asset '{asset_id}'. See: pipeline.bat list")
    t = recipe["type"]
    concept = stage_concept(asset_id, recipe, force=force and stage in (None, "concept"))
    if stage == "concept":
        return
    if t == "model":
        raw = stage_mesh(asset_id, recipe, concept, force=force and stage in (None, "mesh"))
        if stage == "mesh":
            return
        cut = os.path.join(WORK, asset_id, "cutout.png")
        stage_blender(asset_id, recipe, raw, colors_from=cut if os.path.exists(cut) else concept)
    elif t == "texture":
        size = recipe.get("size", 64)
        dims = (size * recipe.get("aspect", 1), size)
        img = Image.open(concept).convert("RGB")
        if recipe.get("tile", True):
            img = make_tileable(img)
        out = n64_downscale(img, dims)
        target = recipe.get("target", asset_id)
        dest_rel = f"textures/{target}.png"
        os.makedirs(os.path.join(GAME_ASSETS, "textures"), exist_ok=True)
        out.save(os.path.join(GAME_ASSETS, dest_rel))
        manifest_set("textures", target, dest_rel)
    elif t in ("icon", "sprite"):
        img = largest_object(cutout(asset_id, concept))
        bbox = img.getchannel("A").getbbox()
        if bbox:
            img = img.crop(bbox)
        W, H = (64, 64) if t == "icon" else (recipe.get("w", 64), recipe.get("h", 128))
        # fit inside W x H keeping aspect, anchored bottom-centre for sprites
        s = min(W / img.width, H / img.height)
        fitted = img.resize((max(1, int(img.width * s)), max(1, int(img.height * s))), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        y = (H - fitted.height) // 2 if t == "icon" else H - fitted.height
        canvas.alpha_composite(fitted, ((W - fitted.width) // 2, y))
        out = n64_downscale(canvas, (W, H), colors=40, keep_alpha=True)
        section = "icons" if t == "icon" else "textures"
        dest_rel = f"{section}/{asset_id}.png"
        os.makedirs(os.path.join(GAME_ASSETS, section), exist_ok=True)
        out.save(os.path.join(GAME_ASSETS, dest_rel))
        manifest_set(section, asset_id, dest_rel)
    log(f"{asset_id}: done")


def cmd_import(args):
    """Bring in a model you made/edited yourself (GLB/GLTF/OBJ/FBX) — e.g. from Blender."""
    asset_id = args.id
    recipe = dict(ASSETS.get(asset_id, {}))
    recipe.setdefault("tris", args.tris or 3000)
    if args.tris:
        recipe["tris"] = args.tris
    recipe["auto_orient"] = False
    recipe["yaw"] = args.yaw
    stage_blender(asset_id, recipe, args.path, keep_materials=True)


def cmd_revert(args):
    for section in ("models", "textures", "icons"):
        manifest_set(section, args.id, None)
    if args.id in ASSETS and ASSETS[args.id].get("target"):
        manifest_set("textures", ASSETS[args.id]["target"], None)
    log(f"{args.id}: reverted to the built-in procedural version")


def main():
    ap = argparse.ArgumentParser(prog="pipeline", description="BattleCarts local image + 3D model pipeline")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list", help="list asset recipes")
    sub.add_parser("status", help="check ComfyUI / Blender / models")
    b = sub.add_parser("build", help="generate an asset (or 'all', or a type: models/textures/icons/sprites)")
    b.add_argument("ids", nargs="+")
    b.add_argument("--force", action="store_true", help="regenerate even if cached work files exist")
    b.add_argument("--stage", choices=["concept", "mesh"], help="stop after this stage (or with --force, redo only it)")
    i = sub.add_parser("import", help="n64ify your own model file and install it into the game")
    i.add_argument("path")
    i.add_argument("--id", required=True, help="e.g. kart_comet, crate, missile, grenade")
    i.add_argument("--tris", type=int, default=0, help="decimate to this many triangles (default: keep up to 3000)")
    i.add_argument("--yaw", type=float, default=0, help="extra yaw (degrees) applied in-game")
    r = sub.add_parser("revert", help="remove an asset override so the game uses its built-in version")
    r.add_argument("id")
    a = ap.parse_args()

    if a.cmd == "list":
        for k, v in ASSETS.items():
            print(f"  {k:18s} {v['type']:8s} {v['prompt'][:70]}")
    elif a.cmd == "status":
        c = Comfy(CFG["comfy_url"])
        print("ComfyUI  :", CFG["comfy_url"], "OK" if c.alive() else "NOT RUNNING (pipeline\\start-comfy.bat)")
        print("Blender  :", CFG["blender"], "OK" if os.path.exists(CFG["blender"]) else "MISSING")
        ck = os.path.join(rel(CFG["comfy_dir"]), "ComfyUI", "models", "checkpoints")
        for m in (CFG["image_checkpoint"], CFG["model_checkpoint"]):
            print(f"Model    : {m}", "OK" if os.path.exists(os.path.join(ck, m)) else "MISSING (run setup.ps1)")
        print("Assets   :", GAME_ASSETS)
    elif a.cmd == "build":
        ids = []
        groups = {"models": "model", "textures": "texture", "icons": "icon", "sprites": "sprite"}
        for x in a.ids:
            if x == "all":
                ids += list(ASSETS)
            elif x in groups:
                ids += [k for k, v in ASSETS.items() if v["type"] == groups[x]]
            else:
                ids.append(x)
        failed = []
        for x in ids:
            try:
                build(x, force=a.force, stage=a.stage)
            except Exception as e:  # keep going with the rest of the batch
                log(f"{x}: FAILED - {e}")
                failed.append(x)
        if failed:
            sys.exit(f"failed: {', '.join(failed)}")
    elif a.cmd == "import":
        cmd_import(a)
    elif a.cmd == "revert":
        cmd_revert(a)


if __name__ == "__main__":
    main()
