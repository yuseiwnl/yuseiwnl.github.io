# The cat model

`docs/cat/cat.blend` is the only source of the cat: its shape, bones, weights, coat and fur. The site loads `assets/cat.glb.gz`, which is exported from it.

- Change the cat in the `.blend` and save it there: sculpt, move bones, or edit shape keys, weights and curves.
- Don't write scripts that build or reshape the cat from coordinates or measurements typed into code. If a script has to touch the shape, let it read empties, guide curves or vertex groups in the file, which can be dragged in Blender.
- Keep the scripts in `docs/cat` to ones that export or render the finished file.

Git can't show what changed inside a `.blend`, so after every change:

1. Export it with the command at the top of `docs/cat/export.py`.
2. Run the same command with `tests/cat_blender.py` in place of `docs/cat/export.py`, then `node --test tests/cat.test.mjs`.
3. Compare the cat before and after, on the site and in `docs/cat/viewer.html`.
