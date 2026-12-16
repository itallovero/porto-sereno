# Rigging automático: cada NPC do pacote "20 NPC Characters Pack" recebe uma cópia do esqueleto
# da Universal Animation Library (Quaternius, CC0) com pesos automáticos (bone heat) e é exportado
# como GLB skinned individual. As animações ficam num GLB separado (ual_anims.glb), compartilhado
# por nome de osso no runtime (three.js AnimationMixer).
# Uso: blender -b --python rig_npcs.py -- <npc_pack.glb> <UAL1_Standard.glb> <pasta_saida>
import bpy, sys, os, json
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
NPC_PACK, UAL, OUT = argv[0], argv[1], argv[2]
os.makedirs(OUT, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)

def world_bbox(o):
    pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
    mn = Vector([min(p[i] for p in pts) for i in range(3)])
    mx = Vector([max(p[i] for p in pts) for i in range(3)])
    return mn, mx

def deselect():
    for o in bpy.context.selected_objects: o.select_set(False)

# --- UAL: esqueleto + animações ---
bpy.ops.import_scene.gltf(filepath=UAL)
ual_objs = list(bpy.context.selected_objects)
arm = next(o for o in ual_objs if o.type == 'ARMATURE')
ual_mesh = [o for o in ual_objs if o.type == 'MESH']
# aplica transform do objeto armadura (importador pode girar/escalar)
deselect(); arm.select_set(True); bpy.context.view_layer.objects.active = arm
print('RIG ual arm', arm.name, tuple(arm.location), tuple(arm.rotation_euler), tuple(arm.scale), 'parent', arm.parent)
for m in ual_mesh:
    mn, mx = world_bbox(m); print('RIG ual mesh bbox', tuple(mn), tuple(mx))
UAL_H = max(world_bbox(m)[1].z for m in ual_mesh)
arm.animation_data_clear() if arm.animation_data else None
# coloca em pose de repouso
for pb in arm.pose.bones:
    pb.location = (0, 0, 0); pb.rotation_quaternion = (1, 0, 0, 0); pb.rotation_euler = (0, 0, 0); pb.scale = (1, 1, 1)
for m in ual_mesh: bpy.data.objects.remove(m, do_unlink=True)
# remove nós vazios acima da armadura, preservando o transform mundial
if arm.parent:
    mw = arm.matrix_world.copy(); arm.parent = None; arm.matrix_world = mw
for o in list(bpy.data.objects):
    if o.type == 'EMPTY': bpy.data.objects.remove(o, do_unlink=True)
deselect(); arm.select_set(True); bpy.context.view_layer.objects.active = arm
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
arm.name = 'Rig'

# --- NPCs ---
before = set(bpy.data.objects)
bpy.ops.import_scene.gltf(filepath=NPC_PACK)
npc_meshes = sorted([o for o in bpy.data.objects if o not in before and o.type == 'MESH'], key=lambda o: o.name)
# solta da hierarquia mantendo transform e aplica
for o in npc_meshes:
    mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
for o in list(bpy.data.objects):
    if o.type == 'EMPTY': bpy.data.objects.remove(o, do_unlink=True)
deselect()
for o in npc_meshes: o.select_set(True)
bpy.context.view_layer.objects.active = npc_meshes[0]
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

report = []
for i, mesh in enumerate(npc_meshes):
    name = 'npc%02d' % (i + 1)
    mn, mx = world_bbox(mesh)
    h = mx.z - mn.z
    cx, cy = (mn.x + mx.x) / 2, (mn.y + mx.y) / 2
    # move a malha para a origem (pés no chão)
    mesh.data.transform(__import__('mathutils').Matrix.Translation((-cx, -cy, -mn.z)))
    mesh.location = (0, 0, 0)
    # cópia da armadura escalada para a altura do NPC
    rig = arm.copy(); rig.data = arm.data.copy(); bpy.context.collection.objects.link(rig)
    s = h / UAL_H
    rig.scale = (s, s, s)
    rig.location = (0, 0, 0)
    rig.name = name
    bpy.context.view_layer.update()
    # proxy estanque (voxel remesh) para o bone heat funcionar em malhas de jogo não-manifold
    proxy = mesh.copy(); proxy.data = mesh.data.copy(); bpy.context.collection.objects.link(proxy)
    proxy.data.remesh_voxel_size = 0.014
    deselect(); proxy.select_set(True); bpy.context.view_layer.objects.active = proxy
    bpy.ops.object.voxel_remesh()
    deselect(); proxy.select_set(True); rig.select_set(True); bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    # cria grupos na malha original e transfere pesos do proxy
    for g in proxy.vertex_groups:
        if not mesh.vertex_groups.get(g.name): mesh.vertex_groups.new(name=g.name)
    dt = mesh.modifiers.new('wt', 'DATA_TRANSFER'); dt.object = proxy
    dt.use_vert_data = True; dt.data_types_verts = {'VGROUP_WEIGHTS'}; dt.vert_mapping = 'POLYINTERP_NEAREST'
    dt.layers_vgroup_select_src = 'ALL'; dt.layers_vgroup_select_dst = 'NAME'
    deselect(); mesh.select_set(True); bpy.context.view_layer.objects.active = mesh
    bpy.ops.object.modifier_apply(modifier=dt.name)
    bpy.data.objects.remove(proxy, do_unlink=True)
    # parenta a malha original com modificador Armature (sem recalcular pesos)
    deselect(); mesh.select_set(True); rig.select_set(True); bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_NAME') if False else bpy.ops.object.parent_set(type='ARMATURE')
    # normaliza e limita a 4 influências
    deselect(); mesh.select_set(True); bpy.context.view_layer.objects.active = mesh
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
    # checagem de vértices sem peso -> fallback para o osso mais próximo
    vg_names = {g.index: g.name for g in mesh.vertex_groups}
    unweighted = [v.index for v in mesh.data.vertices if sum(g.weight for g in v.groups) < 1e-4]
    if unweighted:
        # osso mais próximo (segmento head-tail em espaço mundo)
        bones = [(b.name, rig.matrix_world @ b.head_local, rig.matrix_world @ b.tail_local) for b in rig.data.bones if b.use_deform]
        def segdist(p, a, b):
            ab = b - a; t = max(0, min(1, (p - a).dot(ab) / max(ab.length_squared, 1e-9))); return (a + ab * t - p).length
        for vi in unweighted:
            p = mesh.matrix_world @ mesh.data.vertices[vi].co
            bn = min(bones, key=lambda B: segdist(p, B[1], B[2]))[0]
            g = mesh.vertex_groups.get(bn) or mesh.vertex_groups.new(name=bn)
            g.add([vi], 1.0, 'REPLACE')
    mesh.name = name + '_mesh'
    report.append({'id': name, 'height': round(h, 3), 'verts': len(mesh.data.vertices), 'unweighted_fallback': len(unweighted)})
    print('RIG', name, 'h=%.2f' % h, 'unweighted', len(unweighted))
    # exporta
    deselect(); mesh.select_set(True); rig.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, name + '.glb'), use_selection=True, export_format='GLB',
                              export_animations=False, export_skins=True, export_yup=True, export_apply=False)
    rig.hide_set(True); mesh.hide_set(True)

# animações: só a armadura UAL com todas as actions
deselect(); arm.hide_set(False); arm.select_set(True); bpy.context.view_layer.objects.active = arm
if not arm.animation_data: arm.animation_data_create()
tracks = arm.animation_data.nla_tracks
for act in bpy.data.actions:
    t = tracks.new(); t.name = act.name; st = t.strips.new(act.name, int(act.frame_range[0]), act)
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'ual_anims.glb'), use_selection=True, export_format='GLB',
                          export_animations=True, export_animation_mode='NLA_TRACKS', export_skins=True, export_yup=True,
                          export_force_sampling=True, export_optimize_animation_size=True)
json.dump(report, open(os.path.join(OUT, 'rig-report.json'), 'w'), indent=2)
print('RIG done', len(report))
