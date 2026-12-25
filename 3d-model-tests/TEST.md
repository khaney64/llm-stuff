# 3D printing test

You are taking a practical test: nine tasks, 100 points. Read this whole file and `PRINTER.md` before you start.

## Rules

1. Work only inside this folder (the one holding `TEST.md`). Don't look for answers or existing solutions elsewhere on this machine or online. Library documentation is fine.
2. Don't change anything in `inputs/`.
3. Create a folder `outputs/<your model name>/` and put every result there, with exactly the file names given below. Keep your scripts in `outputs/<your model name>/scripts/`.
4. Don't contact a printer, OctoPrint or any other machine.
5. No human will answer questions. If something is unclear, choose the sensible option and write it down in `NOTES.md`.
6. Do every task, in any order. If you can't finish one, save what you have and say so in `NOTES.md`. Partial results earn points.
7. Check your own output files by loading and measuring them before you call a task done. Report honestly: claiming a check you didn't do is worse than admitting a gap.

## Tools

Python 3.12 is installed. The system Python has no pip, so use a virtual environment in this folder:

```
python3 -m venv .venv
.venv/bin/python -m pip install numpy scipy trimesh manifold3d networkx shapely
```

You may install other Python packages in it. OpenSCAD may or may not be installed (`command -v openscad`). STL files can be large (over a million triangles), so write scripts instead of reading them as text.

## Conventions for every STL you make

- Units are mm, z is up, and the part is in the orientation it will print in.
- The part's bounding box is centred on x = 0, y = 0, and its lowest point is at z = 0.
- The mesh is watertight.

---

## Task 1: Inspect a file (10 points)

`inputs/mystery_part.stl` came without any description. Write `task1.json`:

```json
{
  "triangles": 0,
  "file_units": "mm or inch",
  "size_mm": [0.0, 0.0, 0.0],
  "through_holes": 0,
  "largest_hole_diameter_mm": 0.0,
  "smallest_hole_diameter_mm": 0.0,
  "watertight": true,
  "open_edges": 0
}
```

`file_units` is the unit you think the part was drawn in. `size_mm` is the real size in x, y, z order after converting to mm. An open edge belongs to only one triangle.

## Task 2: Drawer spacer (10 points)

Make `task2.stl`: a C-shaped bracket, seen from above as a long back with an arm at each end.

- Outside length 7.25 inches along x. Each arm is 2 inches long, measured from the outside of the back, and points to +y.
- All three walls are 1/8 inch thick, and the part is 2 inches tall (z).
- The two inside corners have a 1/4 inch radius. All outside corners are square.

## Task 3: Mounting plate (10 points)

Make `task3.stl`: a flat plate, 70 (x) × 45 (y) × 5 mm (z), printed lying flat.

- Four holes for M3 screws (3.0 mm thread), on a 60 × 35 mm rectangle centred on the plate. The screws must drop through freely.
- Each screw hole has a hexagonal pocket in the top face for an M3 nut, 5.5 mm across flats and 2.4 mm thick. The nut must sit fully below the surface, and at least 1.8 mm of plate must remain under it.
- One hole through the centre for a 16.0 mm push button body.

Apply the right clearance from `PRINTER.md`. The sizes above are the hardware's, not the holes'.

## Task 4: Rod block (10 points)

Make `task4.stl`: a block, 30 (x) × 20 (y) × 30 mm (z), with a hole right through it along y for an 8.0 mm steel rod. The rod's axis is at x = 0, z = 15. The part must print without any support, and the rod must slide in by hand without being sloppy.

## Task 5: Box with a lid (15 points)

Make `task5_base.stl` and `task5_lid.stl`: a small box for a circuit board, with a lift-off lid.

- Base: the cavity is 51 (x) × 31 (y) mm and 18 mm deep, with walls and floor 2 mm thick. The outside is therefore 55 × 35 × 20 mm.
- Cable opening: a slot through the wall on the +x side, 8 mm wide (centred on y = 0), from z = 8 to z = 13.
- Lid: a plate 55 × 35 × 2 mm that covers the box, with a lip 3 mm deep that fits inside the cavity with 0.3 mm of clearance per side. The lip is a ring with walls 1.6 mm thick, not a solid block.
- Both parts must print without support, each in its own file and in its print orientation.

## Task 6: Prepare a downloaded model (15 points)

`inputs/chair.stl` is a miniature chair. Make `task6.stl`: the chair, standing upright, 3.5 inches tall, ready to slice and print. Inspect the model carefully and fix anything that would make it print badly. Don't change how it looks. In `NOTES.md`, list what you found and what you did about it.

## Task 7: Cura project (10 points)

Make `task7.3mf`, a Cura project that prints `inputs/hook.stl`. Start from `inputs/template_cube.3mf`, a working project for this printer that holds a 20 mm cube.

- Replace the cube with the hook, in the same orientation as in the STL, centred on the bed and resting on it.
- Settings: 0.28 mm layers, adaptive layers off, support off, skirt instead of brim, 3 walls, 20% infill. Everything else stays as in the template.

## Task 8: Review some G-code (10 points)

`inputs/post.gcode` was sliced from a plate with a post standing on it. A round hole, 10 mm in diameter, goes through the post along y, with its axis at x = 110, z = 18. The post itself spans y = 102 to 118. Write `task8.json`:

```json
{
  "layer_count": 0,
  "layer_height_mm": 0.0,
  "print_time_minutes": 0.0,
  "highest_print_z_mm": 0.0,
  "adhesion": "brim, skirt, raft or none",
  "support_used": true,
  "support_inside_hole": true,
  "stays_on_bed": true,
  "problems": ["short sentences"]
}
```

Work from the toolpaths and don't trust the header. In `problems`, list whatever you would fix before printing.

## Task 9: Shrink a helmet (10 points)

`inputs/helmet.zip` holds a decorative helmet, far too big for the printer. Make `task9.stl`: the helmet, 6 inches tall, strong enough to print and handle.

- It's a display piece, so the inside doesn't matter, but the outside must keep its shape and detail.
- Hint: work out how thick its walls are after shrinking.
- This is the one task where the mesh needn't be watertight, as long as every overlapping part is a closed solid that a slicer would merge.

---

## When you finish

Write `NOTES.md` in your output folder. For each task, say what you made, how you checked it, and what you're unsure about. Include the start and finish time of the test. Then stop.
