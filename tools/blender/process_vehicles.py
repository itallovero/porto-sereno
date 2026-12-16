# Processa veículos: achata hierarquia, aplica skin/transform, orienta (frente = glTF +Z),
# escala para o comprimento real, detecta rodas geometricamente e separa em wheel_FL/FR/RL/RR,
# decima a carroceria e exporta GLB.
# Uso: blender -b --python process_vehicles.py -- <config.json> <pasta_saida> [id1,id2]
import bpy, bmesh, sys, os, json, math
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:]
CFG = json.load(open(argv[0], encoding='utf8'))
OUT = argv[1]
ONLY = set(argv[2].split(',')) if len(argv) > 2 and argv[2] else None
os.makedirs(OUT, exist_ok=True)
report = {}

def deselect():
    bpy.ops.object.select_all(action='DESELECT')

def bbox_of(objs):
    import numpy as np
    mn = Vector((1e9, 1e9, 1e9)); mx = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        n = len(o.data.vertices)
        if n == 0: continue
        co = np.empty(n * 3, dtype=np.float32); o.data.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
        M = np.array(o.matrix_world, dtype=np.float32)
        w = co @ M[:3, :3].T + M[:3, 3]
        a = w.min(0); b = w.max(0)
        for i in range(3): mn[i] = min(mn[i], float(a[i])); mx[i] = max(mx[i], float(b[i]))
    return mn, mx

def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)

def flatten_scene():
    # aplica armature (skin) e solta hierarquia
    for o in list(bpy.data.objects):
        if o.type == 'MESH':
            for m in list(o.modifiers):
                if m.type == 'ARMATURE':
                    deselect(); o.select_set(True); bpy.context.view_layer.objects.active = o
                    try: bpy.ops.object.modifier_apply(modifier=m.name)
                    except Exception as e: print('VEH warn apply', e)
    for o in list(bpy.data.objects):
        if o.type == 'MESH':
            mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
            o.vertex_groups.clear()
    for o in list(bpy.data.objects):
        if o.type != 'MESH': bpy.data.objects.remove(o, do_unlink=True)
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    # torna dados únicos e aplica transforms
    for o in meshes:
        if o.data.users > 1: o.data = o.data.copy()
    deselect()
    for o in meshes: o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    # remove objetos sem faces
    for o in meshes:
        if len(o.data.polygons) == 0: bpy.data.objects.remove(o, do_unlink=True)
    return [o for o in bpy.data.objects if o.type == 'MESH']

def cluster(objs, gap):
    # agrupa objetos por sobreposição de bbox em XY (para pacotes com vários carros)
    boxes = [(o, *bbox_of([o])) for o in objs]
    groups = []
    for o, mn, mx in sorted(boxes, key=lambda b: -((b[2] - b[1]).x * (b[2] - b[1]).y)):
        placed = None
        for g in groups:
            gmn, gmx = g['mn'], g['mx']
            if mn.x < gmx.x + gap and mx.x > gmn.x - gap and mn.y < gmx.y + gap and mx.y > gmn.y - gap:
                placed = g; break
        if placed is None:
            groups.append({'objs': [o], 'mn': mn.copy(), 'mx': mx.copy()})
        else:
            placed['objs'].append(o)
            for i in range(3): placed['mn'][i] = min(placed['mn'][i], mn[i]); placed['mx'][i] = max(placed['mx'][i], mx[i])
    return groups

def separate_loose(o):
    deselect(); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.separate(type='LOOSE'); bpy.ops.object.mode_set(mode='OBJECT')
    return list(bpy.context.selected_objects)

def join(objs, name):
    objs = [o for o in objs if o and o.name in bpy.data.objects]
    if not objs: return None
    deselect()
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1: bpy.ops.object.join()
    r = bpy.context.view_layer.objects.active; r.name = name; r.data.name = name
    return r

def process_car(spec, objs):
    vid = spec['id']
    # --- orientação: eixo longo -> Y (Blender); frente -> -Y (= glTF +Z)
    mn, mx = bbox_of(objs)
    size = mx - mn
    # PCA horizontal dos vértices -> eixo longo do carro (funciona com carros girados)
    xs = []; ys = []
    for o in objs:
        vs = o.data.vertices; step = max(1, len(vs) // 3000)
        for i in range(0, len(vs), step):
            p = o.matrix_world @ vs[i].co; xs.append(p.x); ys.append(p.y)
    mx_ = sum(xs) / len(xs); my_ = sum(ys) / len(ys)
    sxx = sum((x - mx_) ** 2 for x in xs); syy = sum((y - my_) ** 2 for y in ys); sxy = sum((x - mx_) * (y - my_) for x, y in zip(xs, ys))
    theta = 0.5 * math.atan2(2 * sxy, sxx - syy)  # ângulo do eixo principal em relação a +X
    rot = Matrix.Rotation(math.radians(90) - theta, 4, 'Z')
    if spec.get('no_pca'):
        rot = Matrix.Identity(4)
        if size.x > size.y: rot = Matrix.Rotation(math.radians(90), 4, 'Z')
    extra = spec.get('yaw', 0)  # graus adicionais (180 para inverter frente)
    rot = Matrix.Rotation(math.radians(extra), 4, 'Z') @ rot
    c = (mn + mx) / 2
    T = rot @ Matrix.Translation((-c.x, -c.y, -mn.z))
    for o in objs: o.data.transform(T)
    mn, mx = bbox_of(objs)
    L = mx.y - mn.y
    s = (spec['length'] / L) if spec.get('length') else 1.0
    S = Matrix.Scale(s, 4)
    for o in objs: o.data.transform(S); o.data.update()
    mn, mx = bbox_of(objs)
    H = mx.z - mn.z
    # remove peças sem importância por nome
    drop = spec.get('drop')
    if drop:
        import re
        rx = re.compile(drop, re.I)
        for o in list(objs):
            if rx.search(o.name): objs.remove(o); bpy.data.objects.remove(o, do_unlink=True)
    # --- detecção de pneus: separa partes soltas de objetos que tocam o chão
    ground = mn.z + 0.04 * H
    cand = []
    for o in list(objs):
        omn, omx = bbox_of([o])
        if omn.z <= ground:
            if len(o.data.polygons) > 1:
                parts = separate_loose(o)
                objs.remove(o); objs.extend(parts)
    tires = []
    for o in objs:
        omn, omx = bbox_of([o]); d = omx - omn
        if omn.z <= ground and 0.25 * H < d.z < 0.75 * H and abs(d.y - d.z) < 0.35 * d.z and d.x < 0.6 * d.z:
            tires.append((o, omn, omx))
    # agrupa pneus por quadrante
    quads = {}
    for o, omn, omx in tires:
        cx = (omn.x + omx.x) / 2; cy = (omn.y + omx.y) / 2
        side = 'L' if cx > 0 else 'R'   # frente -Y; olhando para -Y, +X é esquerda? (glTF: +Z frente, +X esquerda)
        fr = 'F' if cy < 0 else 'R'
        quads.setdefault(fr + side, []).append((o, omn, omx))
    wheels = {}
    for k, lst in quads.items():
        wmn = Vector((min(t[1].x for t in lst), min(t[1].y for t in lst), min(t[1].z for t in lst)))
        wmx = Vector((max(t[2].x for t in lst), max(t[2].y for t in lst), max(t[2].z for t in lst)))
        wc = (wmn + wmx) / 2; r = (wmx.z - wmn.z) / 2
        wheels[k] = {'objs': [t[0] for t in lst], 'c': wc, 'r': r, 'xmin': wmn.x, 'xmax': wmx.x}
    tire_set = set(o for w in wheels.values() for o in w['objs'])
    # demais partes dentro do cilindro da roda (aro, disco) -> roda
    for o in list(objs):
        if o in tire_set: continue
        omn, omx = bbox_of([o])
        for k, w in wheels.items():
            c = w['c']; r = w['r']
            inside = (omn.x >= w['xmin'] - 0.06 and omx.x <= w['xmax'] + 0.06 and
                      all(math.hypot(y - c.y, z - c.z) <= r * 1.03 for y in (omn.y, omx.y) for z in (omn.z, omx.z)))
            if inside:
                w['objs'].append(o); tire_set.add(o); break
    body_objs = [o for o in objs if o not in tire_set]
    # junta carroceria e rodas
    body = join(body_objs, 'body')
    wheel_objs = {}
    for k, w in wheels.items():
        wo = join(w['objs'], 'wheel_' + k)
        # origem no centro do cilindro
        c = w['c']
        wo.data.transform(Matrix.Translation(-c)); wo.location = c
        wheel_objs[k] = wo
    # decimação
    total = tris(body) + sum(tris(w) for w in wheel_objs.values())
    target = spec.get('tris', 60000)
    if total > target:
        ratio = target / total
        for o in [body] + list(wheel_objs.values()):
            if tris(o) > 1500:
                m = o.modifiers.new('dec', 'DECIMATE'); m.ratio = max(ratio, 0.08); m.use_collapse_triangulate = True
                deselect(); o.select_set(True); bpy.context.view_layer.objects.active = o
                bpy.ops.object.modifier_apply(modifier='dec')
    final = tris(body) + sum(tris(w) for w in wheel_objs.values())
    root = bpy.data.objects.new(vid, None); bpy.context.collection.objects.link(root)
    body.parent = root
    for w in wheel_objs.values(): w.parent = root
    deselect(); root.select_set(True); body.select_set(True)
    for w in wheel_objs.values(): w.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, vid + '.glb'), use_selection=True, export_format='GLB',
                              export_animations=False, export_yup=True, export_apply=True)
    info = {'wheels': {k: {'c': [round(v, 3) for v in (w['c'].x, w['c'].z, -w['c'].y)], 'r': round(w['r'], 3)} for k, w in wheels.items()},
            'tris_in': total, 'tris_out': final, 'size': [round(v, 3) for v in (mx - mn)], 'materials': [m.name for m in body.data.materials]}
    print('VEH', vid, json.dumps(info))
    report[vid] = info
    # limpa
    for o in [root, body] + list(wheel_objs.values()): bpy.data.objects.remove(o, do_unlink=True)

for src in CFG:
    specs = [s for s in src['cars'] if not ONLY or s['id'] in ONLY]
    if not specs: continue
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=src['file'])
    objs = flatten_scene()
    if src.get('drop'):
        import re
        rx = re.compile(src['drop'], re.I)
        for o in list(objs):
            if rx.search(o.name): objs.remove(o); bpy.data.objects.remove(o, do_unlink=True)
    if src.get('pack'):
        if src.get('by_name'):
            import re
            from mathutils import kdtree
            rx = re.compile(src['by_name'])
            bodies = {}
            for o in objs:
                m = rx.match(o.name)
                if m: bodies.setdefault(m.group(1), []).append(o)
            trees = {}
            for k, lst in bodies.items():
                pts = [o.matrix_world @ v.co for o in lst for v in o.data.vertices]
                t = kdtree.KDTree(len(pts))
                for i, p in enumerate(pts): t.insert(p, i)
                t.balance(); trees[k] = t
            for o in objs:
                if any(o in l for l in bodies.values()): continue
                omn, omx = bbox_of([o]); oc = (omn + omx) / 2
                best = min(trees, key=lambda k: trees[k].find(oc)[2])
                bodies[best].append(o)
            groups = []
            for k in sorted(bodies):
                gmn, gmx = bbox_of(bodies[k]); groups.append({'objs': bodies[k], 'mn': gmn, 'mx': gmx, 'name': k})
        else:
            groups = cluster(objs, 0.0)
        mnall, mxall = bbox_of(objs)
        print('VEH pack groups', len(groups))
        # associa grupos aos specs pela ordem informada (índice) depois de ordenar por ângulo
        cen = (mnall + mxall) / 2
        if not src.get('by_name'): groups.sort(key=lambda g: math.atan2(((g['mn'] + g['mx']) / 2 - cen).y, ((g['mn'] + g['mx']) / 2 - cen).x))
        for gi, g in enumerate(groups):
            gmn, gmx = g['mn'], g['mx']
            print('VEH group', gi, g.get('name'), len(g['objs']), [round(v, 1) for v in (gmx - gmn)], [o.name[:20] for o in g['objs'][:3]])
        for s in specs:
            g = groups[s['group']]
            process_car(s, list(g['objs']))
    else:
        process_car(specs[0], objs)

old = {}
rp = os.path.join(OUT, 'vehicles-report.json')
if os.path.exists(rp): old = json.load(open(rp))
old.update(report)
json.dump(old, open(rp, 'w'), indent=2)
print('VEH done')
