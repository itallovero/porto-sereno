import bpy, sys
from mathutils import Vector
argv = sys.argv[sys.argv.index('--')+1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=argv[0])
def wb(o):
    pts=[o.matrix_world @ Vector(c) for c in o.bound_box]
    mn=[min(p[i] for p in pts) for i in range(3)]; mx=[max(p[i] for p in pts) for i in range(3)]
    return [round(v,2) for v in mn],[round(v,2) for v in mx]
for o in bpy.data.objects:
    d=0;p=o.parent
    while p: d+=1;p=p.parent
    extra=''
    if o.type=='MESH': extra=f" verts={len(o.data.vertices)} bb={wb(o)} mods={[m.type for m in o.modifiers]} vg={len(o.vertex_groups)}"
    if o.type=='ARMATURE': extra=f" bones={len(o.data.bones)} rest_root_rot={o.rotation_euler[:]} sc={o.scale[:]}"
    print('PROBE', '  '*d + o.name, o.type, extra)
for a in bpy.data.actions[:5]: print('PROBE action', a.name)
