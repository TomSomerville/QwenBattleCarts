"""Blender (headless) stage of the BattleCarts pipeline.

blender --background --factory-startup --python n64ify.py -- job.json

Takes a dense mesh (Hunyuan3D output or your own model) and turns it into an
N64-style game asset:
  join -> normalise -> voxel remesh (watertight, uniform) -> decimate to a triangle
  budget -> drop debris -> flat per-face colours projected from the concept cutout
  (15-bit, like N64 RGBA16) -> orient so the front faces glTF +Z (Blender -Y)
  -> GLB + preview PNG.
Hunyuan3D output keeps the camera frame of the input image: image plane = Blender
X/Z, camera looking along +Y, so colours are projected along Y before re-orienting.
"""
import json
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector


def log(*a):
    print("[n64ify]", *a, flush=True)


job = json.load(open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8"))
keep = bool(job.get("keep_materials"))

# ------------------------------------------------------------------ clean scene + import
bpy.ops.wm.read_factory_settings(use_empty=True)
src = job["src"]
ext = os.path.splitext(src)[1].lower()
if ext in (".glb", ".gltf"):
    bpy.ops.import_scene.gltf(filepath=src)
elif ext == ".obj":
    bpy.ops.wm.obj_import(filepath=src)
elif ext == ".fbx":
    bpy.ops.import_scene.fbx(filepath=src)
elif ext == ".blend":
    with bpy.data.libraries.load(src) as (data_from, data_to):
        data_to.objects = data_from.objects
    for o in data_to.objects:
        if o is not None:
            bpy.context.scene.collection.objects.link(o)
else:
    raise SystemExit(f"unsupported format {ext}")

meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
if not meshes:
    raise SystemExit("no mesh objects found in input")
for o in meshes:  # bake world transforms
    o.data = o.data.copy()
    o.data.transform(o.matrix_world)
    o.parent = None
    o.matrix_world = Matrix.Identity(4)
for o in list(bpy.context.scene.objects):
    if o.type != "MESH":
        bpy.data.objects.remove(o, do_unlink=True)
bpy.ops.object.select_all(action="DESELECT")
for o in meshes:
    o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1:
    bpy.ops.object.join()
obj = bpy.context.view_layer.objects.active
me = obj.data


def tri_count():
    me.calc_loop_triangles()
    return len(me.loop_triangles)


def verts():
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    return co.reshape(-1, 3)


def apply_mod(mod):
    bpy.ops.object.modifier_apply(modifier=mod.name)


log(f"input: {len(me.vertices)} verts, {tri_count()} tris")

# ------------------------------------------------------------------ normalise to a 2-unit box
co = verts()
mn, mx = co.min(0), co.max(0)
me.transform(Matrix.Scale(2.0 / (mx - mn).max(), 4) @ Matrix.Translation(Vector(-(mn + mx) / 2)))
me.update()

# ------------------------------------------------------------------ remesh + decimate
target = int(job["tris"])
if not keep:
    # Voxel remesh makes the marching-cubes soup watertight and uniform so the
    # collapse decimator can actually reach low budgets.
    mod = obj.modifiers.new("remesh", "REMESH")
    mod.mode = "VOXEL"
    mod.voxel_size = job.get("voxel", 0.018)
    mod.adaptivity = 0.0
    apply_mod(mod)
    log(f"voxel remesh -> {tri_count()} tris")
tris = tri_count()
if not keep and tris > target * 1.05:
    # QuadriFlow gives clean, even low-poly topology (much less spiky than collapse).
    try:
        mod = obj.modifiers.new("smooth", "SMOOTH")
        mod.factor, mod.iterations = 0.5, 4
        apply_mod(mod)
        bpy.ops.object.quadriflow_remesh(target_faces=max(60, target // 2), use_preserve_sharp=True, use_mesh_symmetry=False, seed=0)
        log(f"quadriflow {tris} -> {tri_count()} tris")
    except Exception as e:
        log(f"quadriflow unavailable ({e}); falling back to collapse decimation")
tris = tri_count()
if tris > target * 1.15:
    for _ in range(3):  # collapse sometimes undershoots the ratio; iterate
        mod = obj.modifiers.new("decimate", "DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = max(0.0005, target / tri_count())
        mod.use_collapse_triangulate = True
        apply_mod(mod)
        if tri_count() <= target * 1.1:
            break
    log(f"decimated {tris} -> {tri_count()} tris")

# drop floating debris islands
bm = bmesh.new()
bm.from_mesh(me)
bm.faces.ensure_lookup_table()
seen, islands = set(), []
for f in bm.faces:
    if f.index in seen:
        continue
    stack, isl = [f], []
    seen.add(f.index)
    while stack:
        cur = stack.pop()
        isl.append(cur)
        for e in cur.edges:
            for nf in e.link_faces:
                if nf.index not in seen:
                    seen.add(nf.index)
                    stack.append(nf)
    islands.append(isl)
if len(islands) > 1:
    biggest = max(len(i) for i in islands)
    junk = [f for isl in islands if len(isl) < biggest * 0.03 for f in isl]
    if junk:
        bmesh.ops.delete(bm, geom=junk, context="FACES")
        log(f"removed {len(junk)} debris faces")
bm.to_mesh(me)
bm.free()
me.update()

# ------------------------------------------------------------------ flat face colours from the concept cutout
if job.get("colors_from") and not keep:
    img = bpy.data.images.load(job["colors_from"])
    w, h = img.size
    px = np.array(img.pixels[:], np.float32).reshape(h, w, 4)  # bottom-up rows
    if img.channels == 4 and px[..., 3].min() < 0.5:
        fg = px[..., 3] > 0.5
    else:  # no alpha: key out near-white
        fg = ~((px[..., :3].min(2) > 0.89) & ((px[..., :3].max(2) - px[..., :3].min(2)) < 0.11))
    col = px[..., :3].copy()
    ys, xs = np.nonzero(fg)
    if len(xs):
        x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
        mask = fg.copy()
        for _ in range(32):  # bleed edge colours outward
            if mask.all():
                break
            acc = np.zeros_like(col)
            cnt = np.zeros(mask.shape, np.float32)
            for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                m2 = np.roll(np.roll(mask, dy, 0), dx, 1)
                acc += np.roll(np.roll(col, dy, 0), dx, 1) * m2[..., None]
                cnt += m2
            grow = (~mask) & (cnt > 0)
            col[grow] = acc[grow] / cnt[grow][:, None]
            mask |= grow
        co = verts()
        mn, mx = co.min(0), co.max(0)
        nf = len(me.polygons)
        centres = np.empty(nf * 3, np.float32)
        me.polygons.foreach_get("center", centres)
        centres = centres.reshape(-1, 3)
        u = (centres[:, 0] - mn[0]) / max(mx[0] - mn[0], 1e-6)
        v = (centres[:, 2] - mn[2]) / max(mx[2] - mn[2], 1e-6)
        pxs = np.clip((x0 + u * (x1 - x0)).astype(int), 0, w - 1)
        pys = np.clip((y0 + v * (y1 - y0)).astype(int), 0, h - 1)
        # average a small neighbourhood so faces get a representative colour
        fcol = np.zeros((nf, 3), np.float32)
        r = max(1, int(min(w, h) / 256))
        for dy in (-r, 0, r):
            for dx in (-r, 0, r):
                fcol += col[np.clip(pys + dy, 0, h - 1), np.clip(pxs + dx, 0, w - 1)]
        fcol /= 9
        fcol = np.round(fcol * 31) / 31  # 5 bits per channel
        loop_face = np.empty(len(me.loops), np.int32)
        for p in me.polygons:
            loop_face[p.loop_start:p.loop_start + p.loop_total] = p.index
        rgba = np.ones((len(me.loops), 4), np.float32)
        rgba[:, :3] = fcol[loop_face] ** 2.2  # stored linear, exported/viewed as sRGB
        attr = me.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
        attr.data.foreach_set("color", rgba.ravel())
        me.color_attributes.active_color = attr
        try:
            me.color_attributes.render_color_index = me.color_attributes.active_color_index
        except Exception:
            pass
        log(f"projected flat face colours from {os.path.basename(job['colors_from'])}")

# ------------------------------------------------------------------ orientation
# orient=length: principal horizontal axis -> forward. The end nearer the camera (-Y in the
# raw frame) is taken as the front, since concepts are "three-quarter front" views.
if job.get("orient") == "length" and job.get("auto_orient", True):
    co = verts()
    xy = co[:, :2] - co[:, :2].mean(0)
    evals, evecs = np.linalg.eigh(np.cov(xy.T))
    a = evecs[:, np.argmax(evals)]
    proj = xy @ a
    # pick the sign whose far end is closer to the camera
    end_pos = co[proj > np.percentile(proj, 90), 1].mean()
    end_neg = co[proj < np.percentile(proj, 10), 1].mean()
    if end_neg < end_pos:
        a = -a
    phi = math.atan2(a[1], a[0])
    angle = -math.pi / 2 - phi
    me.transform(Matrix.Rotation(angle, 4, "Z"))
    log(f"auto-oriented: rotated {math.degrees(angle):.0f} deg about Z (front -> game forward)")
co = verts()
mn, mx = co.min(0), co.max(0)
me.transform(Matrix.Translation(Vector((-(mn[0] + mx[0]) / 2, -(mn[1] + mx[1]) / 2, -mn[2]))))

# ------------------------------------------------------------------ material + flat shading
for p in me.polygons:
    p.use_smooth = False
if not keep and me.color_attributes:
    mat = bpy.data.materials.new("N64VertexColour")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    vc = nt.nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Col"
    nt.links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 1.0
    for name in ("Specular IOR Level", "Specular"):
        if name in bsdf.inputs:
            bsdf.inputs[name].default_value = 0.0
    me.materials.clear()
    me.materials.append(mat)

dims = verts().max(0) - verts().min(0)
log(f"final: {len(me.vertices)} verts, {tri_count()} tris, size x{dims[0]:.2f} y{dims[1]:.2f} z{dims[2]:.2f}")

# ------------------------------------------------------------------ export
bpy.ops.object.select_all(action="DESELECT")
obj.select_set(True)
bpy.context.view_layer.objects.active = obj
kw = dict(filepath=job["dest"], export_format="GLB", use_selection=True, export_apply=True, export_yup=True)
for extra in ({"export_vertex_color": "ACTIVE"}, {"export_colors": True}, {}):
    try:
        bpy.ops.export_scene.gltf(**kw, **extra)
        break
    except TypeError:
        continue
log(f"exported {job['dest']}")

# ------------------------------------------------------------------ preview render
try:
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    shading = scene.display.shading
    shading.light = "STUDIO"
    for ct in ("ATTRIBUTE", "VERTEX", "MATERIAL"):
        try:
            shading.color_type = ct
            break
        except TypeError:
            continue
    scene.render.resolution_x = scene.render.resolution_y = 512
    scene.world = bpy.data.worlds.new("w")
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    scene.collection.objects.link(cam)
    scene.view_settings.view_transform = "Standard"
    cam.data.lens = 40
    cam.location = (2.3, -2.9, 1.7)  # front-right three-quarter view (front = -Y)
    cam.rotation_euler = (Vector((0, 0, 0.4)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    scene.render.filepath = job["preview"]
    bpy.ops.render.render(write_still=True)
    log(f"preview {job['preview']}")
except Exception as e:  # preview is optional
    log(f"preview skipped: {e}")
