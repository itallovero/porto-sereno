# Extrai props individuais (árvores, postes, bancos, lixeiras...) do modelo do Centro, que vem
# mesclado por material. Separa partes soltas, agrupa por proximidade, identifica tipos únicos
# pela assinatura geométrica e exporta um GLB por tipo (base em y=0, centrado).
# Uso: blender -b --python extract_props.py -- <centro.glb> <saida> <regex_materiais> <prefixo>
import bpy, sys, os, re, json, math
import numpy as np
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT, RX, PREFIX = argv[0], argv[1], re.compile(argv[2], re.I), argv[3]
GAP = float(argv[4]) if len(argv) > 4 else 0.35
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)

def sel(objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]

meshes = [o for o in bpy.data.objects if o.type == 'MESH' and any(m and RX.search(m.name) for m in o.data.materials)]
print('PROP meshes', [o.name for o in meshes][:20])
for o in meshes:
    mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
for o in list(bpy.data.objects):
    if o not in meshes: bpy.data.objects.remove(o, do_unlink=True)
for o in meshes:
    if o.data.users > 1: o.data = o.data.copy()
sel(meshes); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
if len(meshes) > 1: bpy.ops.object.join()
big = bpy.context.view_layer.objects.active
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.separate(type='LOOSE'); bpy.ops.object.mode_set(mode='OBJECT')
parts = [o for o in bpy.data.objects if o.type == 'MESH']
print('PROP parts', len(parts))

def bb(o):
    n = len(o.data.vertices); co = np.empty(n * 3, np.float32); o.data.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    return co.min(0), co.max(0), n
info = [(o, *bb(o)) for o in parts]
# união por proximidade em XY (Blender Z-up)
parent = list(range(len(info)))
def find(i):
    while parent[i] != i: parent[i] = parent[parent[i]]; i = parent[i]
    return i
order = sorted(range(len(info)), key=lambda i: info[i][1][0])
for a_i, a in enumerate(order):
    amn, amx = info[a][1], info[a][2]
    for b in order[a_i + 1:]:
        bmn, bmx = info[b][1], info[b][2]
        if bmn[0] > amx[0] + GAP: break
        if bmn[1] < amx[1] + GAP and bmx[1] > amn[1] - GAP and bmn[2] < amx[2] + GAP and bmx[2] > amn[2] - GAP:
            parent[find(a)] = find(b)
clusters = {}
TRUNK = os.environ.get('TRUNK_RX')
if TRUNK:
    trx = re.compile(TRUNK, re.I)
    is_trunk = [any(m and trx.search(m.name) for m in info[i][0].data.materials) for i in range(len(info))]
    parent = list(range(len(info)))
    tr = [i for i in range(len(info)) if is_trunk[i]]
    for a in tr:
        for b in tr:
            if b <= a: continue
            amn, amx, bmn, bmx = info[a][1], info[a][2], info[b][1], info[b][2]
            if bmn[0] < amx[0] + 0.3 and bmx[0] > amn[0] - 0.3 and bmn[1] < amx[1] + 0.3 and bmx[1] > amn[1] - 0.3: parent[find(a)] = find(b)
    roots = {}
    for i in tr: roots.setdefault(find(i), []).append(i)
    centers = {r: ((np.min([info[i][1] for i in l], 0) + np.max([info[i][2] for i in l], 0)) / 2) for r, l in roots.items()}
    for i in range(len(info)):
        if is_trunk[i]: continue
        c = (info[i][1] + info[i][2]) / 2
        best = min(centers, key=lambda r: (centers[r][0] - c[0]) ** 2 + (centers[r][1] - c[1]) ** 2) if centers else None
        if best is not None and (centers[best][0] - c[0]) ** 2 + (centers[best][1] - c[1]) ** 2 < 49: parent[i] = best
for i in range(len(info)): clusters.setdefault(find(i), []).append(i)
print('PROP clusters', len(clusters))
types = {}
for k, idxs in clusters.items():
    mn = np.min([info[i][1] for i in idxs], 0); mx = np.max([info[i][2] for i in idxs], 0)
    nv = sum(info[i][3] for i in idxs)
    size = mx - mn
    if size[2] < 0.25 and max(size[0], size[1]) < 0.4: continue  # migalhas
    sig = (nv, round(float(size[2]), 0), round(float(max(size[0], size[1])), 0))
    types.setdefault(sig, []).append((idxs, mn, mx))
report = []
ti = 0
for sig, insts in sorted(types.items(), key=lambda kv: -len(kv[1])):
    idxs, mn, mx = insts[0]
    objs = [info[i][0] for i in idxs]
    sel(objs)
    if len(objs) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    c = Vector(((mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, mn[2]))
    o.data.transform(Matrix.Translation(-c)); o.location = (0, 0, 0)
    name = '%s%02d' % (PREFIX, ti); o.name = name
    sel([o])
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, name + '.glb'), use_selection=True, export_format='GLB', export_yup=True)
    report.append({'id': name, 'pos': [[round(float((i_mn[0]+i_mx[0])/2),2), round(float(i_mn[2]),2), round(float(-(i_mn[1]+i_mx[1])/2),2)] for (_, i_mn, i_mx) in insts], 'count': len(insts), 'verts': sig[0], 'height': float(mx[2] - mn[2]), 'width': float(max(mx[0] - mn[0], mx[1] - mn[1])), 'mats': [m.name for m in o.data.materials]})
    print('PROP type', name, 'count', len(insts), 'verts', sig[0], 'h=%.1f w=%.1f' % (mx[2] - mn[2], max(mx[0] - mn[0], mx[1] - mn[1])), [m.name for m in o.data.materials])
    bpy.data.objects.remove(o, do_unlink=True)
    ti += 1
    if ti >= 24: break
json.dump(report, open(os.path.join(OUT, PREFIX + 'report.json'), 'w'), indent=1)
