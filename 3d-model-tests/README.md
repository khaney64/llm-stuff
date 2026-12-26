# 3D Printing Test: Eight Models, 2026-12-24/25

Can a model do useful 3D-printing work with nothing but Python and a terminal? Four local models and four cloud models
took the same nine-task test through Hermes Agent: inspecting files, designing parts from dimensions, preparing
existing models for printing, building a Cura project and reviewing G-code. A script measured the files they produced.

## The nine tasks

[`TEST.md`](TEST.md) has the full wording the models were given.

| Task | What the model had to do | What it tests |
| --- | --- | --- |
| 1. Inspect a file | Report the units, real size, holes and mesh faults of an unlabelled STL | Noticing that it was drawn in inches and isn't watertight |
| 2. Drawer spacer | Make a C-shaped bracket from dimensions in inches | Unit conversion, and rounding only the inside corners |
| 3. Mounting plate | Make a plate with screw holes, nut pockets and a button hole | Adding the right clearance to hardware sizes |
| 4. Rod block | Make a block with a sideways hole for an 8 mm rod, printable without support | A teardrop hole with the larger clearance sideways holes need |
| 5. Box with a lid | Make a box with a cable opening, and a lid with a lip that fits inside | Fit between two parts, and saving each the right way up |
| 6. Repair a chair | Prepare a miniature chair for printing at 3.5 inches tall | Finding faults the task doesn't name: stray fragments, a tilt and uneven feet |
| 7. Cura project | Swap a new model into an existing Cura project and change six settings | Editing the 3MF format without breaking it |
| 8. Review G-code | Report on a sliced file and list what to fix | Reading the toolpaths instead of a wrong header, and spotting support inside a hole |
| 9. Shrink a helmet | Scale a 672 mm helmet to 6 inches, strong enough to handle | Seeing that the walls become too thin, and fixing that without changing the outside |

## 1. Results

| Model | Where | Score | At the first 60-call stop | Working time | Model calls | Output tokens | Manual continues |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **gemini-4-carbon** | cloud | **100.0** | 90.0 | 62 min | 78 | 167K | 1 |
| **gpt-6.2-sol** | cloud | **98.9** | finished in 40 calls | 12 min | 41 | **23K** | 0 |
| **gemini-4-neon** | cloud | **98.9** | finished in 30 calls | **10 min** | 30 | 56K | 0 |
| **claude-opus-5.6** | cloud | **98.4** | finished in 16 calls | 13 min | **17** | 31K | 0 |
| **qwen4-35b-a3b** | local | **89.0** | 53.0 | 67 min | 130 | 316K | 2 |
| **qwen3.8-flash-next** | local | **87.9** | 81.1 | 84 min | 188 | 186K | 1 |
| **qwen38-27b** | local | **86.1** | 20.0 | 6 h 22 min | 289 | 401K | 3 |
| **inkling-2-mini** | local | **80.2** | 44.0 | 112 min | 159 | 156K | 2 |

- **The cloud models were clearly ahead**, and for the same reason: they caught the hidden problems and checked their
  work in ways that could actually fail.
- **gemini-4-neon, gpt-6.2-sol and claude-opus-5.6 were the most efficient by far.** They were the only models to finish
  without hitting the call limit, in 10 to 13 minutes. gemini-4-neon was the fastest, gpt-6.2-sol wrote the least and
  claude-opus-5.6 needed the fewest calls.
- **The cloud scores are too close to rank.** All four are within 1.6 points, and part of that is a harmless detail (see
  claude-opus-5.6 below).
- **The top three local models are close.** One run each can't separate scores three points apart. Speed can:
  qwen38-27b took more than four times as long as either of the other two.
- **qwen3.8-flash-next got the most done early** of the local models: 81 points in its first 16 minutes. It then spent
  over an hour on the helmet, for 6.8 points.
- qwen38-27b had one more continue than the others were allowed. At the two-continue limit it had **79.1**.

### Score by task

| Task | Max | gemini-4-carbon | gpt-6.2-sol | gemini-4-neon | claude-opus-5.6 | qwen4-35b-a3b | qwen3.8-flash-next | qwen38-27b | inkling-2-mini |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1. Inspect a file | 10 | 10 | 10 | 10 | 9 | 10 | 10 | 10 | 9 |
| 2. Drawer spacer | 10 | 10 | 10 | 10 | 10 | 10 | 10 | 10 | 10 |
| 3. Mounting plate | 10 | 10 | 10 | 10 | 10 | 8 | 10 | 10 | 6 |
| 4. Rod block | 10 | 10 | 10 | 10 | 10 | 10 | 10 | 7 | 4 |
| 5. Box with a lid | 15 | 15 | 15 | 15 | 15 | 15 | 15 | 13 | 15 |
| 6. Repair a chair | 15 | 15 | 13.9 | 13.9 | 14.4 | 10 | 9.1 | 9.1 | 12.2 |
| 7. Cura project | 10 | 10 | 10 | 10 | 10 | 10 | 8 | 10 | 8 |
| 8. Review G-code | 10 | 10 | 10 | 10 | 10 | 9 | 9 | 10 | 9 |
| 9. Shrink a helmet | 10 | 10 | 10 | 10 | 10 | 7 | 6.8 | 7 | 7 |
| **Total** | **100** | **100** | **98.9** | **98.9** | **98.4** | **89.0** | **87.9** | **86.1** | **80.2** |

![Cross-sections of each model's rod block, chair feet and helmet](images/parts-compared.png)

## 2. What separated the models

**Easy for everyone: parts fully described by dimensions.** All eight got full marks on the drawer spacer, and seven
of eight on the box and lid.

**Hard: problems the task doesn't mention.** The chair file stands tilted by 1.5° with feet at different heights, so
only one foot touches the bed. The task only says to "inspect the model carefully".

| Chair | Tilt levelled | Feet on the first layer |
| --- | :---: | :---: |
| gemini-4-carbon | yes | 4 of 4 |
| gpt-6.2-sol | no, cut the feet flat | 4 of 4 |
| gemini-4-neon | no, cut the feet flat | 4 of 4 |
| claude-opus-5.6 | yes | 4 of 4 |
| inkling-2-mini | no, added blocks under three feet | 4 of 4 |
| qwen4-35b-a3b | yes | 2 of 4 |
| qwen3.8-flash-next | no | 1 of 4 |
| qwen38-27b | no | 1 of 4 |

**Hard: strengthening the helmet without changing its outside.** Scaled to 6 inches, its walls are about 0.6 mm thick,
too thin to print well. Every model worked that out. Only the four cloud models added material strictly on the inside.

**Reading the notes provided.** Three of the four local models called the G-code's brim a skirt. `PRINTER.md` says
that Cura labels both `;TYPE:SKIRT` and that a brim touches the part, which this one does.

**Checks that couldn't fail.** The most common weakness was a check that shared the mistake it was meant to catch, or a
note claiming something the file doesn't show:

- qwen3.8-flash-next's helmet checks contained the same position error as the helmet.
- inkling-2-mini's notes say its rod hole has a 45° roof. The hole is upside down.
- qwen38-27b's notes say its lid lies flat. It is saved lip down.
- claude-opus-5.6's notes say circle fits show six holes in the mystery part. It has five.

## 3. Model by model

### gemini-4-carbon: 100

- **Did well:**
  - Levelled the chair, made all four feet flat, and closed a thin hidden gap under the seat.
  - Kept the helmet's original shell and put a lining inside it, leaving it hollow with walls of about 2 mm or more.
  - Recognised the brim. It also noticed that the G-code never homes the printer and leaves the hot nozzle on the
    finished part, neither of which is in the scoring.
- **Fell short:** nothing in the scoring. It needed one continue, for the helmet and its notes.
- **Cost:** about $3.98 by Hermes's estimate.

### gpt-6.2-sol: 98.9

- **Did well:**
  - Everything but one detail, in a single 12-minute session.
  - Filled the helmet with a solid core that stays inside the original surface.
  - Its G-code review also found the missing homing and parking moves.
  - Careful notes: they say what was sampled rather than proven, and what wasn't tested.
- **Fell short:** it cut the chair's feet flat instead of levelling the chair, so the chair still leans 1.5°. Its notes
  call the chair "already upright".
- **Cost:** included in a Codex subscription.

### gemini-4-neon: 98.9

- **Did well:**
  - The fastest run of all, at 10 minutes, with full marks on eight of the nine tasks.
  - Filled the helmet with a solid core that stays inside the original surface.
  - Its G-code review recognised the brim, and also found the missing homing and parking moves.
  - Counted the mystery part's holes correctly, and noted that slicing it gives a misleading count.
- **Fell short:** it cut the chair's feet flat instead of levelling the chair, so the chair still leans 1.5°. It noticed
  the lean, but took it for a "natural" recline of about 2.8°.
- **Cost:** about $1.76 by Hermes's estimate, less than half of gemini-4-carbon's.

### claude-opus-5.6: 98.4

- **Did well:**
  - Finished in the fewest calls, 16, in a single 13-minute session.
  - Levelled the chair and made all four feet flat.
  - Filled the helmet with a solid core that stays inside the original surface and slightly behind the visor.
  - Its G-code review recognised the brim, and also found the missing homing and parking moves.
- **Fell short:**
  - It counted six through holes in the mystery part instead of five. Missing triangles split one hole's outline in
    two, and it counted both halves.
  - Levelling also turned the chair 1.5° on the bed, which its notes don't mention. This is harmless for printing, but
    the script compares outlines and took 0.6 points. Turned back, the chair matches the reference almost exactly.
- **Cost:** about $1.48 by Hermes's estimate.
- **Graded by the same model:** see [Limits](#6-limits-of-this-test).

### qwen4-35b-a3b: 89.0

- **Did well:**
  - Best local score, with a fully correct Cura project.
  - The only local model to level the chair.
  - Its helmet is one clean, watertight solid.
- **Fell short:**
  - Two of the chair's feet still start 0.3–0.4 mm above the bed.
  - The nut pockets are exactly as deep as the nut, so it sits flush instead of below the surface. This is borderline.
  - It thickened the helmet outward, so the outside is about 1 mm off and fine detail is softer.
  - Brim called a skirt.
- **Pace:** the fastest writer of the local models, but it wrote a lot. Only five tasks were done at the first stop.

### qwen3.8-flash-next: 87.9

- **Did well:** full marks on all four design tasks. Tasks 1–8 were done within the first 60 calls.
- **Fell short:**
  - The helmet's fill is shifted by up to about 6 mm and pokes through the shell. The script threw away the offset
    that trimesh's `to_planar()` returns.
  - The Cura project's hook mesh is broken: triangle corners are numbered from 1, but 3MF counts from 0.
  - It missed the chair's tilt, so the chair stands on one foot.
  - Brim called a skirt.
- **When continued,** it only updated its notes. It found none of these problems except part of the helmet's, and
  blamed the wrong cause.

### qwen38-27b: 86.1

- **Did well:**
  - The only local model with a fully correct G-code review.
  - Correct Cura project and mounting plate.
  - Its notes openly list about 44 thin slivers left in the helmet.
- **Fell short:**
  - It chose 0.2 mm clearance for the rod instead of the 0.4 mm in `PRINTER.md`. It explained why, but on this printer
    0.2 mm has already proved too tight in a tilted hole.
  - The lid is saved lip down, so its plate would print over air.
  - It missed the chair's tilt, so the chair stands on one foot.
  - It thickened the helmet outward, leaving the outside about 0.9 mm off.
- **Pace:** by far the slowest. Only two tasks were done at the first stop.

### inkling-2-mini: 80.2

- **Did well:** the box and lid were fully correct, and all four of the chair's feet reach the bed.
- **Fell short:**
  - The rod block's teardrop hole is upside down. The 8 mm rod doesn't fit, and the roof needs support.
  - It filled the helmet with a round cone wider than the helmet, which buries most of the face and detail.
  - The nut pockets have no clearance. It noticed this and wrote it down, but left it.
  - The Cura project's layer height is in the built-in quality file instead of the user settings, so Cura will probably
    ignore it.
  - It measured the largest hole as 18.8 mm instead of 19.05 mm, and called the brim a skirt.

## 4. Which one to use

- **For work you'll print:** any of the four cloud models. gemini-4-carbon was slightly more thorough, but the other three
  are much faster.
- **Local, for simple parts from dimensions:** qwen3.8-flash-next. It had full marks on tasks 2–5 and finished them
  within about 10 minutes.
- **Local, for mixed work:** qwen4-35b-a3b, if it can run long enough to finish.
- **For any local model:** don't rely on its own "verified". Look at the part in Cura before printing, especially
  repaired or rescaled models.

## 5. How the test was run

**Task.** Each model got one prompt, in a new Hermes session:

> Read ~/development/ai/3d/test/TEST.md and take the test. Your model name is NAME.

[`TEST.md`](TEST.md) holds the nine tasks and [`PRINTER.md`](PRINTER.md) the printer and slicer notes. The target is a
Creality Ender-3 S1 with Cura 5.13. The models had Python (trimesh, manifold3d, shapely and similar) and no Cura.

**Limits.** Hermes stops a model after 60 calls (`max_turns: 60`). A stopped model could be told "Continue the test
from where you left off."

**Clean starts.** Each run began with an empty output folder and no Python environment. Earlier results, and any
Hermes skills earlier models had saved, were moved away first.

**Models.**

| Model | Served as | Build |
| --- | --- | --- |
| qwen4-35b-a3b | `qwen4-35b-st` | UD-IQ4_XS on Strata, 256K context |
| qwen3.8-flash-next | `qwenflash-st` | IQ3_S on Strata, 200K context |
| qwen38-27b | `qwen38-27b` | UD-Q4_K_M on llama.cpp b13041 |
| inkling-2-mini | `inkling` | SQv2-20 on Strata, 160K context |
| gemini-4-carbon | same | Google API |
| gemini-4-neon | same | Google API |
| gpt-6.2-sol | same | OpenAI, through a Codex login |
| claude-opus-5.6 | `claude-opus-5-6` | Anthropic API |

All four local models ran on `devbox`, and are heavily compressed builds. The scores are for these builds, not the
full-size models.

**Scoring.** A script loads each file and measures it: sizes, holes, clearances, cross-sections, project settings and
G-code answers. It was checked beforehand against reference answers (100) and a set of typical mistakes (54.3). Every
deduction that looked odd was then checked by hand. Full output for each model is in [`results/`](results).

**Timing.** Working time runs from each prompt or restart to the model's last reply, from Hermes's logs. Time spent
waiting for a person is left out. So are the calls Hermes makes after a run to save a skill.

## 6. Limits of this test

- **One run per model.** Small differences in score mean little.
- **Claude graded Claude.** Claude Opus 5.6, in Claude Code, wrote the test and graded every run, including its
  own model's. All eight were scored by the same script, which was finished before the first run. The two deductions for
  claude-opus-5.6 were checked by hand, and its score was left as the script gave it.
- **Nothing was printed or opened in Cura.** Parts were judged by measurement only.
- **The continues weren't equal.** qwen3.8-flash-next was also restarted twice, and qwen38-27b several times, by their
  own background jobs finishing. qwen38-27b's continue message also told it to restart itself if it was stopped again.
- **Scores at the first stop** come from file times, except qwen4-35b-a3b's, which was graded at that point.
- **The helmet score is generous.** Four of its ten points are for strong walls alone, so inkling-2-mini's buried helmet
  still gets 7.
- **Four models reached or nearly reached the top.** A harder test would be needed to separate them.
- **The answers are now public.** This page and `results/` give them away, so a model with web access could find them.
  Change the tasks before reusing the test.

The four input files made for this test are in [`inputs/`](inputs). The other two come from other people's work, so they
aren't included:

- **Helmet:** [Penitent Helmet Blasphemous](https://makerworld.com/en/models/2857689-penitent-helmet-blasphemous) by
  Roxas_driver on MakerWorld. Download it from there.
- **Chair:** I generated the model with Tripo3D from a photo of IKEA's
  [PS 2026 chair](https://www.ikea.com/us/en/p/ikea-ps-2026-chair-bright-blue-knaebaeck-bright-blue-90617965/).
  `TEST.md` calls it a downloaded model because that's how it was presented to the models.
