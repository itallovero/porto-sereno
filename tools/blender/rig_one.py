# Rigging automático de UM personagem estático (ex.: policial) no esqueleto da Universal Animation Library.
# Diferente do rig_npcs.py: o modelo pode estar com os braços abaixados; o script gira os ossos dos braços
# para apontarem às mãos da malha, aplica essa pose como pose de ligação (bind) e só então calcula os pesos.
# Como as animações glTF guardam rotações locais absolutas, os clipes da UAL continuam válidos.
# Uso: blender -b --python rig_one.py -- <modelo.glb> <UAL1_Standard.glb> <saida.glb> <altura_m>
import bpy, sys, os
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, UAL, OUT, HEIGHT = argv[0], argv[1], argv[2], float(argv[3])
bpy.ops.wm.read_factory_settings(use_empty=True)

def world_bbox(objs):
    pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
    return Vector([min(p[i] for p in pts) for i in range(3)]), Vector([max(p[i] for p in pts) for i in range(3)])
def deselect():
    for o in bpy.context.selected_objects: o.select_set(False)
def activate(o):
    deselect(); o.select_set(True); bpy.context.view_layer.objects.active = o

# --- esqueleto UAL em repouso ---
bpy.ops.import_scene.gltf(filepath=UAL)
ual = list(bpy.context.selected_objects)
arm = next(o for o in ual if o.type == 'ARMATURE')
ual_mesh = [o for o in ual if o.type == 'MESH']
UAL_H = world_bbox(ual_mesh)[1].z
if arm.animation_data: arm.animation_data_clear()
for pb in arm.pose.bones:
    pb.location = (0, 0, 0); pb.rotation_quaternion = (1, 0, 0, 0); pb.rotation_euler = (0, 0, 0); pb.scale = (1, 1, 1)
for m in ual_mesh: bpy.data.objects.remove(m, do_unlink=True)
if arm.parent:
    mw = arm.matrix_world.copy(); arm.parent = None; arm.matrix_world = mw
for o in list(bpy.data.objects):
    if o.type == 'EMPTY': bpy.data.objects.remove(o, do_unlink=True)
activate(arm); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

# --- modelo ---
before = set(bpy.data.objects)
bpy.ops.import_scene.gltf(filepath=SRC)
meshes = [o for o in bpy.data.objects if o not in before and o.type == 'MESH']
for o in meshes:
    mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
for o in list(bpy.data.objects):
    if o.type == 'EMPTY': bpy.data.objects.remove(o, do_unlink=True)
deselect()
for o in meshes: o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
if len(meshes) > 1: bpy.ops.object.join()
mesh = bpy.context.view_layer.objects.active
mn, mx = world_bbox([mesh])
s = HEIGHT / (mx.z - mn.z)
mesh.data.transform(Matrix.Translation((-(mn.x + mx.x) / 2, -(mn.y + mx.y) / 2, -mn.z)))
mesh.data.transform(Matrix.Scale(s, 4))
mesh.location = (0, 0, 0)
bpy.context.view_layer.update()
H = HEIGHT
print('RIG1 mesh height', H, 'verts', len(mesh.data.vertices))

# --- armadura na altura do modelo ---
rig = arm; rig.scale = (H / UAL_H,) * 3
activate(rig); bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
bpy.context.view_layer.update()

# mãos da malha: vértices mais laterais na faixa de altura das mãos
verts = [mesh.matrix_world @ v.co for v in mesh.data.vertices]
def hand_pos(sign):
    band = [p for p in verts if 0.36 * H < p.z < 0.62 * H and p.x * sign > 0]
    band.sort(key=lambda p: -abs(p.x))
    top = band[:max(8, len(band) // 40)]
    return sum(top, Vector()) / len(top)
# braços: gira upperarm para apontar à mão (mantém o antebraço alinhado)
activate(rig); bpy.ops.object.mode_set(mode='POSE')
for side, sign in (('l', 1), ('r', -1)):
    ub = rig.pose.bones.get('upperarm_' + side)
    if not ub: continue
    head = rig.matrix_world @ ub.head
    # escolhe o lado da malha mais próximo deste ombro
    hp = min((hand_pos(1), hand_pos(-1)), key=lambda q: (q - head).length)
    lb = rig.pose.bones.get('lowerarm_' + side); hb = rig.pose.bones.get('hand_' + side)
    tip = rig.matrix_world @ (hb.head if hb else lb.tail)
    cur = (tip - head).normalized(); want = (hp - head).normalized()
    q = cur.rotation_difference(want)
    # aplica a rotação em espaço mundo ao osso
    m = ub.matrix.copy(); loc = m.to_translation()
    rot = (q.to_matrix().to_4x4() @ m.to_3x3().to_4x4())
    rot.translation = loc
    ub.matrix = rot
    bpy.context.view_layer.update()
    print('RIG1 arm', side, 'angle', round(cur.angle(want) * 57.3, 1))
bpy.ops.pose.armature_apply(selected=False)
bpy.ops.object.mode_set(mode='OBJECT')
rig.name = 'Rig'

# --- pesos (proxy voxel para malhas não-manifold) ---
proxy = mesh.copy(); proxy.data = mesh.data.copy(); bpy.context.collection.objects.link(proxy)
proxy.data.remesh_voxel_size = 0.014
activate(proxy); bpy.ops.object.voxel_remesh()
deselect(); proxy.select_set(True); rig.select_set(True); bpy.context.view_layer.objects.active = rig
bpy.ops.object.parent_set(type='ARMATURE_AUTO')
for g in proxy.vertex_groups:
    if not mesh.vertex_groups.get(g.name): mesh.vertex_groups.new(name=g.name)
dt = mesh.modifiers.new('wt', 'DATA_TRANSFER'); dt.object = proxy
dt.use_vert_data = True; dt.data_types_verts = {'VGROUP_WEIGHTS'}; dt.vert_mapping = 'POLYINTERP_NEAREST'
dt.layers_vgroup_select_src = 'ALL'; dt.layers_vgroup_select_dst = 'NAME'
activate(mesh); bpy.ops.object.modifier_apply(modifier=dt.name)
bpy.data.objects.remove(proxy, do_unlink=True)
deselect(); mesh.select_set(True); rig.select_set(True); bpy.context.view_layer.objects.active = rig
bpy.ops.object.parent_set(type='ARMATURE')
activate(mesh)
bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
unweighted = [v.index for v in mesh.data.vertices if sum(g.weight for g in v.groups) < 1e-4]
if unweighted:
    bones = [(b.name, rig.matrix_world @ b.head_local, rig.matrix_world @ b.tail_local) for b in rig.data.bones if b.use_deform]
    def segdist(p, a, b):
        ab = b - a; t = max(0, min(1, (p - a).dot(ab) / max(ab.length_squared, 1e-9))); return (a + ab * t - p).length
    for vi in unweighted:
        p = mesh.matrix_world @ mesh.data.vertices[vi].co
        bn = min(bones, key=lambda B: segdist(p, B[1], B[2]))[0]
        (mesh.vertex_groups.get(bn) or mesh.vertex_groups.new(name=bn)).add([vi], 1.0, 'REPLACE')
print('RIG1 unweighted fallback', len(unweighted))
deselect(); mesh.select_set(True); rig.select_set(True)
bpy.ops.export_scene.gltf(filepath=OUT, use_selection=True, export_format='GLB', export_animations=False, export_skins=True, export_yup=True, export_apply=False)
print('RIG1 done', OUT)
