import bpy
from pathlib import Path
assert bpy.app.background
out=Path(__file__).resolve().parent/'public/sample/Rattlejaw.fbx'
bpy.ops.object.select_all(action='DESELECT')
for ob in bpy.data.collections['Character'].objects:
 if ob.type=='MESH':
  ob.select_set(True)
  ob.data.materials.clear()
bpy.ops.export_scene.fbx(filepath=str(out),use_selection=True,object_types={'MESH'},apply_unit_scale=True,use_mesh_modifiers=True,bake_anim=False,axis_forward='-Z',axis_up='Y',global_scale=.01)

