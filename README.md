# Texel

Open **Texel.html** in a desktop browser with WebGL 2. No installation, account, network connection or upload service is required for this file. The React, Tailwind, shadcn/ui and Three.js app includes a local Rattlejaw sample. Choose **Open sample** or import your own files.

## Start a project

- **GLB** opens directly in paint mode. Drop a self-contained GLB to use its existing UVs and embedded Base Color, Normal, Roughness and Metallic maps. Packed roughness and metallic channels become separate editable grayscale maps. Supply named image files alongside the GLB to override individual maps. Try the small indexed model in `test/Embedded-Quad.glb`.
- **FBX only** starts a new 8 × 8 black atlas with all faces unassigned, even if the model already has UVs. Try **Try blank atlas** for a demo. The included `test/NoUV-Cube.fbx` is a small test model.
- **FBX with images** uses the existing first UV set and keeps each image's resolution. Drop up to four PNG, JPEG or WebP files. Review the slots before painting. Missing maps get neutral values.
- **Open sample** loads Rattlejaw with four maps. **Import files** also opens a single saved .texel project.

## Create and edit UVs

1. Click a gray face and choose **New face** for a white patch. **Auto** projects the original face and rounds its dimensions to whole pixels. The default treats 4 source units as 1 meter and uses 10 pixels per meter. A 4 × 2 stud face gets 10 × 5 pixels. Pick 16 or 32 px/m, enter another density, or change the conversion. Choose FBX units to use the file’s centimeter scale. **Manual** exposes width and height in pixels. Sizing changes affect new patches. Enable **Auto new face** for one-click allocation with the brush. Paint again to apply the foreground color.
2. **Set UV** reuses existing pixels. Click one pixel or drag across the desired rectangle. Faces sharing the same region reflect the same paint. This changes the mapping without copying pixels.
3. **UV** opens the 3D and texture views side by side. Select a face in either view, drag its polygon, drag a corner, edit its pixel bounds or rotate and flip the UVs. Unassign frees the area without clearing its pixels. Return to **Split** to paint.
4. A model-only atlas allocates from the top left and doubles when another patch won't fit, up to 4096 × 4096. The editor copies existing pixels at their original scale and adjusts UVs. Imported maps keep their dimensions when new faces are added.
5. **Padding** reserves 1 px per side by default. The 2D canvas, 3D material, color picker and exported PNGs share the same texture. Painting an edge extends its color into the padding immediately to reduce mipmap bleed. Set padding to 0 to reveal the underlying layer pixels. Tiled UVs outside the atlas skip edge extension. Overlay tint and transparency only affect the UV view.
6. **Optimize size** links same-sized regions with matching coverage and identical pixels in all layers and channels, including eraser and bake data. Painting a linked region changes all copies. **Optimize layout** keeps independent regions separate. Optimize size counts the distinct texels touched by mapped UV triangles, including partially covered pixels. Shared texels count once and empty gaps are available for packing. It starts with the smallest power-of-two square that has enough pixels, from 8 × 8 through 4096 × 4096. For example, 3,000 texels need at least 64 × 64. The packer places UV groups one at a time into the first available space from the top left. It tries other orders before doubling the size. **Optimize layout** uses the same placement at the current resolution. Both commands preserve shared references and move all layers without resampling. Check the preview before confirming. Long or awkward shapes can require a larger square than the area minimum. Packing requires equal map sizes and UVs inside the atlas. Save first if you need unreferenced artwork or padding.
6. Use the sun icon to isolate the active map. Drag with Hand (H) or hold Space and drag to pan the 3D view or texture. Middle-drag also pans. Right-drag orbits the model and scrolling zooms. The wireframe button shows mapped polygon edges.

## Atlas mode

In **UV > Texture atlas**, the **Single Atlas / Multi-Atlas** switch above **Optimize layout** applies to both optimization buttons. Single Atlas is the default. Multi-Atlas tries up to two pages at a time. For a full size of 1024, it tries 512 + 256, then 512 + 512, then one 1024. If more space is needed it tries 1024 + 512, then 1024 + 1024 and continues in the same order. Optimize layout derives them from the current full size, rounding non-power-of-two dimensions up. Optimize size deduplicates first and tries increasing power-of-two sizes until it finds a fit.

Each mesh stays on one page. Optimize size deduplicates within each page. A texture shared by meshes on different pages gets one copy per page. Optimize layout keeps existing links together. With one independent mapped group, Texel uses one atlas. If the islands and padding cannot fit, the operation leaves the current layout untouched. Both pages share a side-by-side painting canvas. The mesh UVs are local to each page. Save and export lists separate Primary and Secondary PNGs, includes both in the maps ZIP and assigns separate materials in GLB. If later UV edits or mesh merges cross page boundaries, repack before exporting.

## Object hierarchy

Choose **Hierarchy** below Focus to browse the imported model. Three colored squares mark groups and a globe marks a mesh. Expand branches with the chevrons. Click a name to select it, then use the name field to rename it. The lock blocks 3D picking for the branch. The eye changes viewport visibility, and the crosshair focuses a mesh. Hidden objects remain in exports.

To combine two static meshes, select the child, set **Parent** to the destination mesh and click **Merge into parent**. On a group, **Merge meshes** combines its meshes into the first mesh in tree order. Merges keep the painted UVs and world positions. Show and unlock the meshes first. Skinned, instanced and morph-target meshes cannot be merged. Use **Ctrl+Z** to undo. Switch back to **Layers** to edit the texture stack.

## SimpleDiffuse and brush presets

Press **D** or click **SimpleDiffuse** in the left toolbar. Pick the foreground color, opacity and a target. **Model** fills every face with one click on **Apply to model**. **Mesh** fills faces connected by shared edges. **Face** fills a single polygon. Click a target in 3D, click a mapped pixel in 2D, or use the button for the current selection. Scope determines the fill, including when a marquee is active.

New FBX and GLB imports combine coplanar polygons sharing an edge into one UV, preserving existing UV seams when loading maps. Select a combined UV to see the original triangles as dashed lines. Move it as a unit or resize it using the bounds fields. Old sessions and projects keep their original face numbering for compatibility.

Focus and texture selections constrain new SimpleDiffuse fills. With both active, only the intersection is filled. A texture selection requires mapped pixels and respects feathering.

Each application adds a separate Base Color layer. Missing UVs use the current automatic density or manual size. When a target shares pixels with other faces, Texel copies the shared area across all maps and layers to isolate the target. The atlas can grow up to 4096 × 4096. Match map sizes first if growth or separation is required. Undo reverses the fill, UV edits and resizing together.

After application, **Editing layer** means the controls update that layer directly. Select a SimpleDiffuse layer and press **D** to revisit it. Click **New fill** to start a separate layer. On a flat layer from an older version with its original SimpleDiffuse name, use **Enable shading on this layer** to convert it. Undo restores the flat version.

- **Seed** picks a repeatable pattern of broad color variation across the surface. Use the dice button for another pattern. **Variation** sets the amount. At zero the seed has no effect.
- **Diffuse** includes **Base Color**, a multiplying **Shadow** tint, **Shadow Power** for strength and **Shadow Spread** for coverage. A fixed upper light and the mesh normals determine the form shadows.
- **AO Color**, **AO** and **AO Spread** tint, strengthen and widen soft contact shadows. Texel samples nearby geometry, including faces outside the current fill. An open surface may have no occlusion. Set AO, Shadow Power and Variation to zero for a flat fill.
- Use **Isolate active map** to see the baked colors without preview lighting. Changes affect the Base Color PNG. Save a .texel project to keep editable parameters. Overpaint is retained where pixels differ from the generated colors. Shared UVs within one target blend their lighting into the same pixels.

Texel uses its own mesh bake and color formulas inspired by [N-hance’s SimpleDiffuse description](https://nhanceschool.gumroad.com/l/SimpleDiffuse) and [hand-painted texture workflow](https://nhancestudio.com/articles/hand-painted-texture-workflow). It runs locally without an SBSAR file.

Press **B** and open the preset button above Round and Square. The library previews marks from the same brush engine used in both views. Choose **Basic Hard** or **Basic Soft**, try **Dirt**, **Mold** or **Grunge** in Surface, or follow a path with **Dynamic Stroke** or **Stitch**. Under Particles, **Leaks**, **Rain** and **Fracture** generate trails in texture coordinates. Their direction follows the texture on each UV island. Adjust size, hardness and opacity in Brush settings. Texel remembers those controls separately for each tip in the local session.

Press **R** with Brush active to turn the tip clockwise by 90°. While the dial is visible, scroll over either painting view to rotate by 5° per step, or hold **Shift** and scroll for 1° steps. The dial fades after one second of inactivity. Clicking dismisses it and paints normally. Use **Rotation** in Brush settings to enter an exact angle.

Open **Advanced settings** and enable **Randomize**. Each stroke gets one rotation offset in the selected range (up to ±180°) and one shade offset (up to eight steps lighter or darker). **Shade intensity** blends from the original color at 0% to the selected shade at 100%. The hover preview uses the upcoming stroke's variation.

For Surface, Dynamic and Particle brushes, a sample below the preset button shows a stroke with your current settings. Hover over the texture or a mapped surface to preview the first dab in both views. Moving away clears it. The first click uses the same random pattern you saw. Selections, focus, layer opacity and blending all affect the preview. Basic Hard and Basic Soft also preview the dab when Randomize is on.

## Reference images

In Split or 2D view, paste an image with Ctrl+V to fill the next empty slot. To target the left, right or bottom slot, click inside its dashed border before pasting. Click the plus to browse or drop an image onto a slot.

Pan or zoom the texture to move and scale all three references with it. **Fit texture** restores the board view. Select an image to show its toolbar. Enable **Move** to drag it, scroll to resize, or use the minus and plus buttons. **Reset** returns it to its slot. Choose **Pick color** and click or drag over the reference to sample the original pixels. Click outside or press Escape to deselect. The image icon by Fit texture hides or shows all three slots.

References and their positions are part of local session recovery. They do not enter paint layers, texture exports or shared .texel files.

## Color and layers

With Brush active, hold Alt (Option on Mac) and drag in the texture or over a mapped surface. The top half of the ring shows the current pixel, the bottom half shows the starting foreground, and the label shows the hex code. Release Alt to return to the brush. Sampling uses the visible map before lighting. The final sample joins Recent. Use the square picker for saturation and brightness and the vertical rainbow for hue. Click a suggested shade to move along the same ramp. Choosing another base color generates a new ramp.

The right side has two independent, scrollable panels. Tools or UV controls appear beside Focus and Layers. Click the layer thumbnail to select it or click the name to rename it. Enter or clicking away saves a name. Escape cancels.

Every map has its own layer stack. Use **Layers** to add, duplicate, reorder, lock, hide, merge down or delete. Choose Normal, Multiply, Screen or Overlay and set layer opacity. Both views paint on the selected layer. The eyedropper and magic wand sample the visible composite.

Select a texture tab and choose **Remove map** below Layers. Confirm to replace the entire stack with one editable background at the Base Color resolution. Metallic resets to black (#000000), Normal to flat (#8080FF), Roughness to #BFBFBF and Base Color to #BFC0C0 (black in model-only projects). UVs and other maps stay unchanged. Undo restores the original layers and dimensions.

If map sizes differ, **UV → Texture atlas** lists the mismatches. Remove each unwanted map there to enable both optimization buttons once the sizes match and a face is assigned.

**Magic wand** selects similar pixels. Tolerance sets the maximum difference per RGBA channel. Turn off contiguous mode for disconnected matches. Shift-click adds and Alt-click subtracts. Feather softens the mask in pixels and adjusts the existing selection. Switch to a paint tool to use the selection.

## Material Brush

Open **Brush > Advanced settings > Material Brush**. Enable **Normals**, **Roughness** or **Metallic** and choose each map's direction or grayscale value. All switches start off. Paint on **Base Color** in 2D or 3D to apply the same stroke to the active layer of every enabled map. Switching to a material map lets you edit it separately.

The maps share Base Color UVs. Empty channels adopt the Base Color resolution on the first stroke. Existing artwork keeps its own resolution. Show and unlock all participating layers before painting. Undo, redo and cancellation apply to the whole stroke.

## Focus

Hover over a face or mapped texture pixel and press **F**, or use the **Focus** button. If there is no current target, click a face in either view. **Face** targets a single polygon, **Mesh** follows connected faces sharing edges, and **Object** targets the entire imported mesh object. Use **Pick again** to retarget or press **F** again to release focus.

The 3D camera centers on the focused geometry and orbits around it. Releasing focus keeps the current camera and orbit center. Use **Frame model** to return to the full model. 3D and texture zoom use a constant scale factor per wheel step with no application zoom limits.

**Others** controls visibility outside focus from 0% to 100% and starts at 50%. The dashed texture outline shows the pixels that can be painted. A marquee or wand selection further limits painting. Overlapping UVs still share texture pixels. The visibility effect and outline are preview-only.

## Session recovery

Texel saves the active project locally every 30 seconds and immediately attempts a save when the page is hidden or closed. Reload the same address in the same browser profile to recover maps, layers, UVs, selection, tools, colors, views and undo/redo history. The footer shows save status. Opening another project replaces this single recovery slot. Multiple tabs on the same origin share it.

Compact checkpoints use localStorage. Larger checkpoints use IndexedDB. Local file storage depends on browser permissions and may be isolated by file path. For a consistent address use the local preview server. Clearing site data or closing a private browsing session can remove recovery. If a save fails or is still pending, export a .texel backup before leaving.

## Save and export

Save a **.texel** project to keep the source FBX or GLB, UVs, map layers and restore pixels. Reopen it using Import files. Save before closing or refreshing. Undo history, tool settings and selections are included in local recovery only. The original files remain unchanged.

Export used maps as individual flattened PNGs or in a ZIP. Choose **Export model (.glb)** to bundle the mesh, edited UVs and used maps in one file. GLB combines roughness and metallic in the green and blue channels. Fully transparent maps and maps filled entirely with their neutral default are omitted. Uniform custom colors still export. The ZIP button is disabled when every map is empty. Editable projects keep every map. Export the static OBJ separately for edited UVs and apply the PNGs in your target application. Finish assigning all faces first. The OBJ omits rigs, animation and material files. The gray unmapped preview is editor-only.

## Tools

| Shortcut | Action |
| --- | --- |
| D | SimpleDiffuse color layer for the model, connected mesh or face |
| R | Rotate the brush clockwise 90° |
| B | Brush with square or round tip, hardness, opacity and optional center-to-edge gradient |
| E | Restore pixels from import or erase to transparency |
| [ and ] | Decrease or increase tip size in pixels |
| W | Magic wand |
| F | Toggle focus in either view |
| U | Toggle UV editor |
| Ctrl Shift N | Add layer |
| M | Rectangular selection in texture space |
| G | Fill matching pixels within the selection or map. Adjust tolerance and contiguous mode |
| Shift G | Drag a linear or radial gradient across the selection or entire map |
| I or Alt-drag | Continuously sample the active map |
| X | Swap the two colors or endpoint values |
| H or hold Space | Navigate |
| 1 – 4 | Base color, normal, roughness and metallic |
| Ctrl A / Ctrl D | Select all / deselect |
| Ctrl Z / Ctrl Shift Z | Undo / redo |
| Ctrl S | Save editable project |
| Ctrl Shift S | Export all four maps |
| ? | Show shortcuts |

Command works in place of Ctrl on Mac. Escape cancels a stroke or clears a selection. Undo and redo are shared across channels, up to 60 actions or approximately 96 MiB of changed areas, with the latest action retained.

## Texture details

The color controls show recent colors, common swatches, distinct visible RGB values and the minimum palette index width. A 64-color map needs 6 bits per index. This is separate from the exported PNG channel depth. Transparent pixels with zero alpha are excluded from the count. Lower opacity, soft edges and gradients can introduce new colors.

The normal picker uses tangent-space positive Y up. Painted normals are renormalized. Roughness and metallic are grayscale. Each map remembers its two gradient values and gradient brush toggle. Only the base-color alpha cuts out the visible mesh.

Texel uses one shared material. GLBs with one texture set retain their UV layout. Distinct material sets are tiled in a shared atlas, adjusting normalized UV coordinates to each tile. Each material needs a common UV set and transform across its paint channels. Tiled UVs spanning multiple material sets, instancing, Draco and KTX2 are unsupported. FBX uses the first UV set. It edits PNG, JPEG and WebP images up to 4096 pixels per side as 8-bit RGBA. It ignores external and embedded FBX materials. It previews the mesh in its initial pose. Ordinary brush strokes on shared or mirrored UVs repeat the same edits, including on Rattlejaw. On a new atlas, 3D brush dabs are clipped to the face’s UV bounds. Painting in 2D or on imported maps can cross neighboring islands. Use a marquee and a smaller brush for tightly packed features.

## Development

With Node.js 22.17 or a compatible Vite runtime, run `npm ci`, `npm run dev`, and open the loopback URL Vite prints. Run `npm test` for painting, selection, layer and atlas tests. The Vite plugin in `vite.config.js` captures polygon boundaries during FBX triangulation. Check this hook when upgrading Three.js. Run `npm run build` to generate the web root in `dist` and the standalone `dist/Texel.html`. The optional Blender helper recreates the sample mesh from the related Rattlejaw project. Its output is already included.

The source package includes the sample and third-party license notices. Keep your project files local unless you choose to share them.
