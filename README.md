# Texel

Open **Texel.html** in a desktop browser with WebGL 2. No installation, account, network connection or upload service is required for this file. The React, Tailwind, shadcn/ui and Three.js app includes a local Rattlejaw sample. Choose **Open sample** or import your own files.

## Start a project

1. Drop an FBX and up to four images together. Use a binary FBX with UVs on each mesh. Filenames containing BaseColor, Albedo, Normal, Roughness, Metalness or Metallic are recognized automatically.
2. Check the four slots before starting. Click any slot to replace a map. Missing maps use neutral defaults at the first available map resolution, or 1024 × 1024 without images.
3. Paint in either view. Your changes update the model and the editable texture in memory. Use the sun icon to isolate the selected map. The wireframe icon shows the UV triangles. Right drag orbits, middle drag pans and scrolling zooms.
4. Use **Export maps** to download individual PNGs or a ZIP with all four. Edited files keep each map’s dimensions. Save before closing or reloading. Reopen the FBX and the exported PNGs together to resume editing. The original files remain unchanged.

## Tools

| Shortcut | Action |
| --- | --- |
| B | Brush with square or round tip, hardness, opacity and optional center-to-edge gradient |
| E | Restore pixels from import or erase to transparency |
| [ and ] | Decrease or increase tip size in pixels |
| M | Rectangular selection in texture space |
| G | Fill matching pixels within the selection or map. Adjust tolerance and contiguous mode |
| Shift G | Drag a linear or radial gradient across the selection or entire map |
| I or Alt-click | Pick the active map’s underlying pixel |
| X | Swap the two colors or endpoint values |
| H or hold Space | Navigate |
| 1 – 4 | Base color, normal, roughness and metallic |
| Ctrl A / Ctrl D | Select all / deselect |
| Ctrl Z / Ctrl Shift Z | Undo / redo |
| Ctrl S | Export all four maps |
| ? | Show shortcuts |

Command works in place of Ctrl on Mac. Escape cancels a stroke or clears a selection. Undo and redo are shared across channels, up to 60 actions or approximately 96 MiB of changed areas, with the latest action retained.

## Texture details

The color controls show recent colors, common swatches, distinct visible RGB values and the minimum palette index width. A 64-color map needs 6 bits per index. This is separate from the exported PNG channel depth. Transparent pixels with zero alpha are excluded from the count. Lower opacity, soft edges and gradients can introduce new colors.

The normal picker uses tangent-space positive Y up. Painted normals are renormalized. Roughness and metallic are grayscale. Each map remembers its two gradient values and gradient brush toggle. Only the base-color alpha cuts out the visible mesh.

The app uses one shared material and the first UV set. It edits PNG, JPEG and WebP images up to 4096 pixels per side as 8-bit RGBA. It ignores external and embedded FBX materials. It previews the mesh in its initial pose. It does not author UVs or export mesh changes. Shared or mirrored UVs repeat the same edits, including on Rattlejaw. The brush acts in texture space, so a wide brush can cross neighboring islands. Use a marquee and a smaller brush for tightly packed features.

## Development

With Node.js 22.17 or a compatible Vite runtime, run `npm ci`, `npm run dev`, and open the loopback URL Vite prints. Run `npm test` for painting tests. Run `npm run build` to generate the web root in `dist` and the standalone `dist/Texel.html`. The optional Blender helper recreates the sample mesh from the related Rattlejaw project. Its output is already included.

The source package includes the sample and third-party license notices. Keep your project files local unless you choose to share them.

