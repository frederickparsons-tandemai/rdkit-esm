# Building `RDKit_minimal.wasm`

`MinimalLib/dist/RDKit_minimal.{js,wasm}` is RDKit's official MinimalLib build plus a small set of extra C++ functions for force fields and conformer generation (`run_forcefield`, `generate_conformers`), the `biasTo3D` drawing option (SVG and canvas), and explicit `atomMap` correspondence for constrained 2D depiction. This folder contains everything needed to rebuild it from a pinned RDKit commit with RDKit's own Docker build.

You only need this when upgrading RDKit or changing the extras. Day-to-day work (`pnpm test`, `pnpm build`) uses the committed files in `MinimalLib/dist/`.

## Quick start

Requirements: bash, git, curl, tar and a running Docker daemon. The build's Docker images take about 12 GB of disk.

```bash
bash wasm/scripts/build-wasm.sh   # fetch RDKit, add the extras, build, copy into MinimalLib/dist/
pnpm test                         # check the wrapper against the new binary
```

The first run builds the dependency image (emscripten, Boost, FreeType, …) and is slow. Later runs reuse the cached `rdkit-minimallib-deps` image and only recompile RDKit.

## What the script does

1. Reads the RDKit commit from `wasm/RDKIT_SHA`.
2. Gets RDKit's source at that commit. By default it downloads `https://codeload.github.com/rdkit/rdkit/tar.gz/<sha>` into `wasm/.cache/` (gitignored, reused on later runs). If `RDKIT_SRC` is set, it exports the commit from that local checkout instead.
3. Unpacks the source into a temporary directory, `/tmp/rdkit-wasm.*`, which is deleted when the script exits.
4. Copies `extras/forcefield.cpp` into `Code/MinimalLib/` and applies every `patches/*.patch` in name order (see [Patches](#patches)).
5. Runs RDKit's `Code/MinimalLib/scripts/build_rdkitjs.sh` with `GET_SRC=copy`. This compiles inside Docker and runs RDKit's MinimalLib JS tests (`tests.js`) on the result; the build fails if they fail.
6. Copies `RDKit_minimal.js` and `RDKit_minimal.wasm` into `MinimalLib/dist/`.

No RDKit checkout is modified and nothing is committed.

## Options

| Option / variable          | Effect                                                                                                                                                         |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--check-patch`            | Run steps 1–4 as a dry run (`git apply --check`), then exit. Takes seconds and doesn't use Docker.                                                             |
| `-h`, `--help`             | Show usage.                                                                                                                                                    |
| `RDKIT_SRC=/path/to/rdkit` | Export the source from this local git checkout instead of downloading it (e.g. offline). It must contain the pinned commit; its current branch doesn't matter. |

## Common tasks

### Upgrade RDKit

1. Pick a commit and write its full 40-character SHA into `wasm/RDKIT_SHA`. Any commit from `rdkit/rdkit` works, not only release tags. To get the latest `master`:

   ```bash
   git ls-remote https://github.com/rdkit/rdkit.git refs/heads/master
   ```

   Release commits (e.g. the `Release_2026_09_1` tag) are preferred. Avoid `Release_2026_03_*`: its Docker WASM build lacks later emscripten and Docker fixes.

2. Check that the patches still apply:

   ```bash
   bash wasm/scripts/build-wasm.sh --check-patch
   ```

   If one doesn't, see [Update a patch](#update-a-patch). A clean patch doesn't guarantee `extras/forcefield.cpp` still compiles: RDKit API changes (`ForceField::minimize`, `ETKDGv3`, `EmbedParameters`) only show up in the full build.

3. Build and test: `bash wasm/scripts/build-wasm.sh && pnpm test`.
4. Bump the package version and add a CHANGELOG entry (`Upgrade minimalLib to RDKit <version>`). The RDKit version is in the root `CMakeLists.txt` (`RDKit_Year`, `RDKit_Month`, `RDKit_Revision`).

### Change the extras

- **Change the implementation** in `extras/forcefield.cpp`: rebuild. The patch doesn't change.
- **Add a function or change a signature** exposed to JS: update the declaration in `minilib.h` and the binding in `jswrapper.cpp`, which means [updating the patch](#update-a-patch). Then update `src/types/rdkit-minimalib-typings.d.ts` to match.
- **Link another RDKit library**: add it to `MINIMAL_LIB_LIBRARIES` in the patch's `CMakeLists.txt` section.

### Update a patch

Each patch is a plain `git diff` against the RDKit tree. To edit or rebase one, work in a throwaway copy of the source (the example uses `0001`):

```bash
bash wasm/scripts/build-wasm.sh --check-patch   # puts the tarball in wasm/.cache/ (fine if the check fails)

SHA=$(cat wasm/RDKIT_SHA)
PATCH=$PWD/wasm/patches/0001-minilib-forcefield-extras.patch
TREE=$(mktemp -d)
tar -xzf "wasm/.cache/rdkit-$SHA.tar.gz" --strip-components=1 -C "$TREE"

cd "$TREE"
git init -q && git -c core.autocrlf=false add -A && git commit -qm "rdkit $SHA"
git apply --reject "$PATCH"   # applies what it can; fix any *.rej hunks by hand

# edit Code/MinimalLib/CMakeLists.txt, minilib.h, jswrapper.cpp, then:
git diff -- Code/MinimalLib/CMakeLists.txt Code/MinimalLib/minilib.h Code/MinimalLib/jswrapper.cpp > "$PATCH"
```

When rebasing a later patch whose files an earlier one also touches, apply and commit the earlier patches before this step. Apply the complete series in name order when checking a build.

Keep `forcefield.cpp` out of `0001`: it lives in `extras/` and the script copies it in separately.

### Debug a failing Docker stage

`build_rdkitjs.sh` chains four Dockerfiles from `Code/MinimalLib/docker/`. To run them one at a time, prepare a tree as in [Update a patch](#update-a-patch), with all patches applied and `extras/forcefield.cpp` copied into `Code/MinimalLib/`, then:

```bash
cd "$TREE/Code/MinimalLib/docker"

docker build --target deps-stage -t rdkit-minimallib-deps \
  --build-arg "EXCEPTION_HANDLING=-fwasm-exceptions" \
  -f 01_deps.Dockerfile .

docker build --target local-src-stage -t rdkit-minimallib-rdkit-src \
  -f 02_rdkit_copy.Dockerfile ../../..

docker build -t rdkit-minimallib \
  --build-arg "EXCEPTION_HANDLING=-fwasm-exceptions" \
  -f 03_build.Dockerfile .

DOCKER_BUILDKIT=1 docker build -f 04_export.Dockerfile -o ../build .
```

Artifacts end up in `Code/MinimalLib/build/` of that tree.

## Reference

### Patches

| Patch                                    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0001-minilib-forcefield-extras.patch`   | Wires in the force-field and conformer extras (below).                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `0002-drop-etkdgv4-torsion-tables.patch` | Leaves out the ETKDGv4 Gaussian torsion tables (`CrystalFF/torsionData/gaussTorsionPreferences_v4*.h`). Their brace-initialized globals compile to ~690 kB of startup code, and only ETKDGv3 is exposed. Requesting v4 built-in parameters throws instead of silently embedding without torsion terms. Remove this patch if v4 is ever exposed.                                                                                                                                                 |
| `0003-inline-header-string-tables.patch` | Makes the string tables in `SubstanceGroup.h` and `QueryOps.h` `inline const`. As plain `const` namespace-scope globals in a header, every RDKit source file that includes `ROMol.h` got its own copy and startup initializer (157 copies, ~600 kB of code). No behavior change; a candidate for upstreaming.                                                                                                                                                                                   |
| `0005-drop-npm-publish-check.patch`      | Removes the `rdkit_test` service from `docker/docker_compose_build_minimallib.yml`. Since RDKit 2026.09.2 it runs `npm pack` and `npm publish --dry-run` on the build output, which fails for any RDKit version already on npm, i.e. every release tag. We don't publish RDKit's package, and RDKit's `tests.js` still runs in `03_build.Dockerfile`.                                                                                                                                           |
| `0006-export-es6.patch`                  | Adds `-s EXPORT_ES6=1` so `RDKit_minimal.js` is an ES module (`export default initRDKitModule`). The CommonJS glue called `require` and read `__dirname` in Node, which fail once it is bundled into this ESM package; the ES6 glue creates its own `require` with `createRequire(import.meta.url)`. RDKit's version step and `tests.js` load the glue with `require()`, so they now take `.default` (Node ≥ 22.12 loads an ES module with `require()` as long as it has no top-level `await`). |
| `0007-bias-3d-depiction.patch`           | Adds `biasTo3D: true` to SVG and canvas drawing, using `compute2DCoordsMimicDistMat` with fixed settings from Coot's FLEV (Flatland Ligand Environment View) and collision repair. Changes only a drawing copy and regenerates wedges from stereochemistry.                                                                                                                                                                                                                                     |

The remaining three patches handle collision repair and explicit atom mapping.

| Patch                                        | What it does                                                                                                      |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `0008-mimic-distance-collision-repair.patch` | Adds deterministic local and broader collision repair to distance-biased coordinates.                             |
| `0009-depiction-drawing-repair.patch`        | Adds transparent bridged-ring crossing gaps and clears attached atom labels from unrelated bonds.                 |
| `0010-explicit-depiction-atom-map.patch`     | Exposes RDKit's explicit constrained-depiction atom mapping, including caller-resolved symmetric correspondences. |

### Native collision repair for distance-biased drawings

`0008-mimic-distance-collision-repair.patch` adds an opt-in native parameter to
`compute2DCoordsMimicDistMat`. `biasTo3D: true` always enables it through
`0007`, with fixed weight 0.4, 200 samples, seed 25 and automatic rotatable-bond
count. RDKit scores atom pairs within each connected fragment. The internal
native parameter defaults to false for other RDKit callers. Repair has two stages.

1. Open terminal and non-ring path angles. If simultaneous expansion creates a
   new clash, try individual 5, 10 or 15 degree openings. Accept only fewer clashes,
   no increase in atom overlaps or bond crossings, preserved alkene stereo, and
   at most 15% relative RMS change in heavy-atom pair distances. Bonds and ring
   geometry remain fixed in this local stage.
2. Only for unresolved fragments, run the same seeded bond-flip sampler with
   collision count ahead of its distance/density score. If needed, try RDKit ring
   templates, standard RDKit coordinates and CoordGen coordinates. Among equally
   clear candidates, the distance bias decides. Reject alkene stereo
   reversals and rigidly align the result to the sampled frame. Ring embeddings
   can change, so the local 15% bound does not apply to this fallback.

Already clear fragments are unchanged. Ordinary unbiased depiction retains its
original behavior. Restoring RDKit's default ring templates removes the former
`0004` size optimization; those templates are now used by the fallback.

`0009-depiction-drawing-repair.patch` splits plain single-bond drawing primitives at
conventional bridged-ring crossings. Two cycles must share a path of at least
two bonds, both crossing bonds must belong to that bridge, and the crossing must
be away from atoms. Stereobonds, atom positions and connectivity are untouched.
The gaps are transparent rather than white overlays, so SVG drawings work on any
background. The SVG and canvas drawers enable this behavior through `0007` when
`biasTo3D` is active.

The same patch extends RDKit's label-orientation search to glyphs that clash with
unrelated bond strokes, including implicit H labels. It reserves 5% of a bond
length around unrelated strokes and rebuilds the bond endpoints after moving a
label. Atoms, connectivity and source coordinates remain fixed.

No PDB IDs or scaffold-specific coordinates enter these algorithms. Only the
temporary drawing copy is changed. This is a deterministic finite search, not a
proof that every possible molecule has a clash-free depiction.

### How the extras are wired in

`0001` leaves `minilib.cpp` alone so it stays small and easy to rebase. It changes three files in `Code/MinimalLib/`:

- `CMakeLists.txt` compiles `forcefield.cpp` and links `ForceFieldHelpers`, `ForceField`, `Trajectory`, `DistGeomHelpers`, `DistGeometry`, `MolAlign` and `Alignment`.
- `minilib.h` declares `JSMolBase::run_forcefield(details)` and `JSMolBase::generate_conformers(details)`.
- `jswrapper.cpp` exposes both through Embind with snake_case names, like the rest of MinimalLib.

Both functions follow MinimalLib conventions: they take a JSON `details` string and return a JSON string, or `""` on failure with the reason logged to `rdApp.error`. Unknown keys are ignored; negative or non-integer counts are rejected.

- `run_forcefield` runs an `energy` or `minimize` job with MMFF94 on the first conformer, falling back to UFF when MMFF94 has no parameters. `minimize` updates the conformer in place.
- `generate_conformers` replaces the molecule's conformers with ETKDGv3 embeddings, optionally minimized.

Option and result shapes are typed in `src/types/rdkit-minimalib-json-typings.d.ts`; the wrapper exposes them as `Mol.getForceFieldEnergy()`, `Mol.minimize()` and `Mol.generateConformers()`. `add_hs` / `add_hs_in_place` already exist upstream, so the extras don't add them.

### Build settings

The build uses RDKit's official Docker settings (`Code/MinimalLib/docker/03_build.Dockerfile`), including InChI and CoordGen support, with one change: `0006` outputs an ES module. Keep it that way rather than turning features off to shrink the binary. The former `0004` ring-template removal is retired because collision repair now uses those templates. The current 2026.09.3 WASM is approximately 7.4 MB; retain the chemistry and drawing features rather than disabling them to reduce size.

`src/init.ts` relies on these emscripten flags. If an RDKit upgrade changes them, `initRDKit()` needs updating:

| Flag                                                                     | Why it matters                                                                            |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `-s MODULARIZE=1`, `-s EXPORT_NAME='initRDKitModule'`, `-s EXPORT_ES6=1` | `RDKit_minimal.js` default-exports an `initRDKitModule` factory, which `init.ts` imports. |
| `-s ALLOW_MEMORY_GROWTH=1`, `-s MAXIMUM_MEMORY=4GB`                      | The WASM heap grows as needed, up to 4 GB.                                                |
| `-s USE_PTHREADS=0`                                                      | Single-threaded, so no `SharedArrayBuffer` requirement; ETKDG uses `numThreads=1`.        |
| `--bind`                                                                 | Enables Embind (set in `Code/MinimalLib/CMakeLists.txt`).                                 |

### Why `GET_SRC=copy`

`build_rdkitjs.sh` can also clone RDKit inside Docker (`GET_SRC=clone`), but that mode is currently broken: the script passes `RDKIT_GIT_BRANCH` while `02_rdkit_clone.Dockerfile` reads `RDKIT_BRANCH`. It also has no way to add the extras. Copy mode builds from the tree the script has prepared.

## Files

```
wasm/
  RDKIT_SHA                 # pinned RDKit commit
  RDKIT-LICENSE.txt         # RDKit's BSD-3-Clause license
  extras/forcefield.cpp     # force-field and conformer implementations
  patches/                  # applied in name order, see Patches
    0001-minilib-forcefield-extras.patch
    0002-drop-etkdgv4-torsion-tables.patch
    0003-inline-header-string-tables.patch
    0005-drop-npm-publish-check.patch
    0006-export-es6.patch
    0007-bias-3d-depiction.patch
    0008-mimic-distance-collision-repair.patch
    0009-depiction-drawing-repair.patch
    0010-explicit-depiction-atom-map.patch
  scripts/build-wasm.sh     # build script
  .cache/                   # downloaded RDKit tarballs (gitignored)
```

## License

- The WASM binary contains RDKit, licensed BSD-3-Clause (`RDKIT-LICENSE.txt`, copied from RDKit's `license.txt`).
- `extras/forcefield.cpp` is adapted from Molarium (Apache-2.0); the potentials and gradients it calls are RDKit's (BSD-3-Clause). Its JS names follow MinimalLib's `snake_case` convention, not Molarium's `molarium_*` names.
- The TypeScript wrapper is MIT.
