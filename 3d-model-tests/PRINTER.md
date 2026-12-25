# Printer and slicer

## Printer

- Creality Ender-3 S1, bed 220 × 220 mm, maximum height 270 mm.
- 0.4 mm nozzle, 1.75 mm PLA, direct drive, one extruder. Usual temperatures: 205 °C nozzle, 60 °C bed.
- All model dimensions are in mm. An STL has no units, so a file drawn in inches comes out 25.4 times too small.

## Designing parts for it

- **Walls:** one printed line is about 0.4 mm wide. Make walls at least 1.2 mm; 1.6 mm or more is better. Anything under 0.8 mm is fragile or may not print.
- **Holes come out undersized.** Clearance is given **per side**: a 10 mm peg with 0.3 mm clearance needs a 10.6 mm hole.
  - Hole with a vertical axis (straight down through a flat plate): 0.2–0.3 mm per side.
  - Hole with a horizontal axis: 0.4 mm per side.
- **Overhangs:** a surface up to 45° from vertical prints without support. A flat ceiling needs support, except for a short bridge between two sides (up to about 10 mm).
- A round hole with a horizontal axis has a ceiling that sags. A teardrop shape (pointed 45° roof) avoids support.
- Support inside a hole, slot or pocket spoils the fit and is hard to remove.
- The model must sit flat on the bed: lowest point at z = 0, with real contact area there.
- The mesh should be watertight (every edge shared by two triangles).

## Reading Cura G-code

- `;LAYER:n` starts a layer (counted from 0) and `;TYPE:` names what the following lines print. A brim and a skirt are both labelled `;TYPE:SKIRT`: a brim touches the part, a skirt is a separate loop around it.
- `;TIME_ELAPSED:` gives the seconds since the start, at the end of each layer.
- Extrusion values are absolute (`M82`), with `G92 E0` resets. A move prints only if E goes up while X or Y changes.

## Slicer: UltiMaker Cura 5.13

Workflow: STL → Cura project (`.3mf`) → sliced in Cura → G-code. You only need to produce STL and 3MF files. Cura isn't installed on this machine.

A Cura project 3MF is a zip file:

- `3D/3dmodel.model`: XML with the meshes (`<object>`) and where they go on the bed (`<build><item transform="...">`). The transform is 12 numbers: a 3 × 3 matrix, then x, y, z.
- `Cura/*.global.cfg` and `Cura/*.extruder.cfg`: the stacks. Each lists its containers in priority order, and `0` is the one holding the user's changes.
- `Cura/*_user.inst.cfg`: the user's changes, under `[values]`. There is one for the printer (global) and one for the extruder. Layer height, adaptive layers, support on/off and adhesion type belong to the global one. Walls, infill and temperatures belong to the extruder one.
- The other files describe the printer, material and profile. Cura needs them all, unchanged.

Cura's 3MF reader adds each mesh's own centre to its position. So the mesh vertices must be centred on (0, 0, 0), and the placement must be in the item transform. In project coordinates the bed's centre is x = 110, y = 110, and the bed's surface is z = 0.

Usual settings: 0.16 mm adaptive layers, 4 walls, 15% gyroid infill, tree support from the bed only, 8 mm brim.
