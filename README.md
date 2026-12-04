# RDKit-ESM

RDKit minimal lib for the modern web.

![RDKit v2026.09.3](https://img.shields.io/badge/RDKit-v2026--09--3-brightgreen?style=flat)

## About

> A scientific library for Cheminformatics (depict, search, compare, process molecular data). Same features as the RDKit.js library, distributed as a standard ES module for modern development environments (install from npm, import in your code). Type safety for every method and parameters, autocomplete and documentation in your IDE.

RDKit ESM is a wrapper around [RDKit-js](https://www.rdkitjs.com/), the official JavaScript distribution of RDKit's main functionalities.
Based on the same MinimalLib Web Assembly (WASM) binary, it simplifies writing code by wrapping all the conversions for the user: no need for manually serializing and deserializing JSON strings to interact with the raw WASM API, you get a direct TypeScript interface with full autocomplete and compile-time validation of every option. No need to build specific object like MolList: regular JS arrays of Mol objects can be used instead.

![Autocomplete](docs/img/autocomplete.png)

**Features:** molecule parsing, substructure search, molecular descriptors, fingerprints (Morgan, MACCS, pattern, ...), reactions, Maximum Common Substructure, R-group decomposition, SVG and Canvas rendering.

## Acknowledgment

This library is based on the RDKit project and its RDKit-js distribution. We thank the RDKit community for their contributions,
in particular Michel Moreau and Paolo Tosco for maintaining the MinimalLib and the RDKit-js distribution. The original types
definitions in RDKit-js had been written by Ádám Baróthi.

The examples in this repository and the unit-tests are based on the code and the data in the MinimalLib repository, written mostly by Greg Landrum and Paolo Tosco.

Bindings for minimization and 3D conformer generation are based on code from [Molarium](https://molarium.org/) by Rafal Wiewiora. [Github](https://github.com/rafwiewiora/molarium)

## Quick Start

### Installation

```bash
npm install rdkit-esm
```

### Usage

```ts
import { initRDKit } from 'rdkit-esm';

// Initialization is async — await it before calling any other method
const rdkit = await initRDKit();

const mol = rdkit.getMol('c1ccccc1');
if (mol) {
  mol.getSmiles(); // 'c1ccccc1'
  mol.getDescriptors(); // { exactMW: 78.047, ClogP: 1.6816, ... }
  mol.getSVG({ width: 350, height: 300 });

  mol.delete(); // free WASM memory when done
}
```

### Drawing from a 3D conformation

Pass `biasTo3D: true` to generate a readable 2D drawing biased toward a molecule's
existing 3D conformation, for example a ligand extracted from a crystal structure:

```ts
using ligand = rdkit.getMol(ligandMolblock, { throwOnError: true });
const svg = ligand.getSVG({ biasTo3D: true, width: 600, height: 400 });

// For interaction diagrams: atom positions come from that same drawing.
const drawing = ligand.getSVGWithDrawCoords({ biasTo3D: true });
// drawing.svg; drawing.drawCoords[atomIndex] = [x, y] in SVG pixels

// Tune the bias using Compute2DCoordsMimicDistmat, with FLEV's settings:
const tuned = ligand.getSVGWithDrawCoords({
  biasTo3D: { weight: 0.4, samples: 200, seed: 25 },
});
```

For an analog series, constrain a shared scaffold to a reference's existing **2D**
coordinates using `analog.generateAlignedCoords(reference, { atomMap })`.
`atomMap` contains zero-based `[referenceAtomIndex, analogAtomIndex]` pairs. The
caller chooses the chemical correspondence, for example by resolving symmetric
substructure matches using aligned 3D poses. RDKit fixes those atoms and builds
the remaining structure around them. This mutates the analog's conformer, so use
a copy to preserve its original pose. Omit `atomMap` for automatic matching;
do not combine it with `referenceSmarts` or `allowRGroups`.

Boolean `true` calls RDKit's `GenerateDepictionMatching3DStructure` with its
existing fixed parameters. An options object calls `Compute2DCoordsMimicDistmat`,
matching **heavy-atom** distances, as in Coot/FLEV. Both use a temporary copy and
the molecule's first conformer as their reference. They leave the original
3D coordinates, atom ordering and stereochemistry intact. They throw if the
first conformer is missing or is not marked as 3D; SMILES alone is insufficient.
Input coordinates should use the usual molecular units of ångströms.

The object requires `weight`, a finite number from 0 to 1. Zero optimizes atom
separation alone; one optimizes agreement with the reference distances alone.
Intermediate values balance these objectives. Higher weight can make drawings
more crowded, and this sampled optimization does not guarantee that every
increase in weight improves distance agreement. Even at zero, object mode still
uses the distance-matrix sampler and requires a 3D conformer; it is not CoordGen.

`samples` defaults to 200 and `seed` to 25; both must be positive 32-bit integers.
`flipsPerSample` defaults to RDKit's rotatable-bond count and accepts a nonnegative
32-bit integer. A fixed seed makes repeated draws reproducible for the same
molecule, atom order, options and RDKit version. Hydrogen atoms are retained, but
their 3D distances do not influence the object mode's distance objective.
These options also work with `getSVG` and `drawToCanvas`.

Object mode also defaults to `repairCollisions: true`. RDKit first tries local
angle adjustments that preserve bonds and rings, accepting only fewer clashes
and at most 15% relative RMS change in heavy-atom pair distances. If clashes
remain, it searches alternative bond arrangements and ring embeddings using
RDKit's ring templates, its standard depictor and CoordGen. This second stage
prioritizes clearance, then the requested distance/density objective. It can
change ring geometry and exceed the local 15% bound, while preserving defined
alkene stereochemistry and aligning the result to the sampled drawing frame.
Already clear fragments bypass this broader search.

Conventional crossings within bridged rings receive a transparent gap in a plain
single bond. This distinguishes the two bonds without changing connectivity,
stereobonds or atom positions. It does not conceal overlapping atoms. Attached
hydrogen labels are reoriented when they touch unrelated bonds, without moving
the atom or changing its hydrogen count. There is
no guarantee of a clash-free drawing for every possible molecule.

Set `repairCollisions: false` to retain the exact sampled layout, including when
studying the weight objective alone. The original molecule, atom indices and 3D
conformers are never modified. This cleanup is an RDKit-ESM addition; the
sampling defaults below follow FLEV.

The defaults follow Coot's [FLEV weight](https://github.com/pemsley/coot/blob/97c818748ee464282ff41a7b82d83263df36d183/pli/flev.cc#L803)
and [depiction sampling](https://github.com/pemsley/coot/blob/97c818748ee464282ff41a7b82d83263df36d183/lidia-core/rdkit-interface.cc#L2664),
using [RDKit's distance-matrix depictor](https://www.rdkit.org/docs/cppapi/namespaceRDDepict.html).

The bias uses interatomic distances. It is **not a direct 3D projection**, does
not preserve the pocket's viewing angle, and does not guarantee a shared layout
for different analogs. It uses RDKit's depictor regardless of `preferCoordgen`.
`biasTo3D` takes precedence over `forceCoords` and `useMolBlockWedging`, so the
new layout is retained and bond wedges are regenerated from stereochemistry.
Omitting the option, or setting it to `false`, preserves existing behavior.

### Important note about code bundling

If your application deployment involves a build step, the bundler requires a hint about
the WASM binary file location, so that it gets copied with the other assets (such as images).
The code will vary depending on your bundler.

With Vite.js, the initialization code will look like:

```ts
import { initRDKit } from 'rdkit-esm';
import wasmUrl from 'rdkit-esm/dist/RDKit_minimal.wasm?url'; // the `?url` part is a directive for rolldown wasm plugin

// Pass the `locateFile` function which returns the path where the WASM is located
// During the build process, Vite will replace it with the path to the assets directory
// where the WASM file has been copied to
const rdkit = await initRDKit({ locateFile: () => wasmUrl });
```

Note that using a distribution as a WASM file is the most efficient (can be compressed by the server and is processed more rapidly by the browser than a base64 encoded string).

## API Overview

### `initRDKit(options?): Promise<RDKit>`

Loads the WASM module and returns the main interface. **Must be awaited** before any other call.

### `RDKit`

The main entry point for creating molecules, reactions, and collections.

| Method                              | Description                                                                                                                                                                                                       |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getMol(input, options?)`           | Create a `Mol` from strings (SMILES, V2000/V3000 Mol, CXSMILES), commonchem/RDKit JSON, RDKit pickle (as a Uint8Array). Returns `null` on invalid input or throws with the reason if `{ throwOnError }` is passed |
| `getQMol(input)`                    | Create a query `Mol` from a SMARTS string or a query Mol File.                                                                                                                                                    |
| `getRxn(input, options?)`           | Create a `Reaction` from reaction SMARTS, SMILES, or an RXN block.                                                                                                                                                |
| `getMCS(mols, options?)`            | Compute the Maximum Common Substructure across a set of molecules (`Mol[]` or `string[]`).                                                                                                                        |
| `getRGD(core, molecules, options?)` | R-Group Decomposition against one or more core structures (`Mol`, `Mol[]`, `string` or `string[]`).                                                                                                               |
| `molzip(mol1, mol2)`                | Combine two molecules using matching RGroups, labels, etc...                                                                                                                                                      |
| `version`                           | RDKit version string.                                                                                                                                                                                             |
| `createSubstructLibrary`            | Returns a Substructure Library wrapper for optimized substructure searches                                                                                                                                        |
| `configure(options)`                | General configuration options for the library, including `enableLogging`                                                                                                                                          |

### `Mol`

Wraps a single molecule with a typed, camelCase API.

- **String representations** — `getSmiles()`, `getCxSmiles()`, `getSmarts()`, `getMolblock()`, `getV3KMolblock()`, `getInchi()`, `getInchikey()`, `getJSON()`
- **Fingerprints** — `getMorganFp()`, `getMaccsFp()`, `getPatternFp()`, `getTopologicalTorsionFp()`, `getRdkitFp()`, `getAtomPairFp()` (each also available as `…AsUint8Array()`)
- **Descriptors** — `getDescriptors()` returns MW, ClogP, HBA, HBD, ring counts, etc.
- **Substructure** — `getSubstructMatch(query)`, `getSubstructMatches(query)`
- **Drawing** — `getSVG(options?)`, `drawToCanvas(canvas, ...)`
- **Coordinates** — `setNewCoords()`, `generateAlignedCoords(template, options?)`
- **Mutations** — `addHs()` / `removeHs()`, `convertToAromaticForm()` / `convertToKekuleForm()`, `combineWith()`, `zipWith()`
- **Properties** — `hasProp()`, `getProp()`, `setProp()`, `clearProp()`, `getPropMap()`
- **Info** — `isDeleted`, `numAtoms`, `numHeavyAtoms`, `numBonds`, `hasCoords()`, `getStereoTags()`

### `MolArray`

Extends `Array<Mol>` with batch lifecycle management. Returned by `getFrags()`. Call `.delete()` to free all contained molecules at once. Supports all standard array methods (indexing, iteration, `map`, `filter`, ...).

### `Reaction`

| Method                                  | Description                                                   |
| --------------------------------------- | ------------------------------------------------------------- |
| `runReactants(reactants, maxProducts?)` | Run the reaction on a set of reactants. Returns product sets. |
| `getSVG(options?)`                      | Render the reaction as SVG.                                   |
| `drawToCanvas(canvas, ...)`             | Draw the reaction to an HTML canvas.                          |

## Memory Management

RDKit objects live in WASM memory and **must** be freed explicitly to avoid leaks. Call `.delete()` on every `Mol`, `MolArray`, and `Reaction` when you are done with it.

```ts
const mol = rdkit.getMol('CCO');
// ... use mol ...
mol?.delete();
```

All classes also implement the `Disposable` interface. In environments that support `using` declarations (Node.js 22+, or TypeScript with downlevel emit), you can let scope exit handle cleanup automatically — note that this is not yet widely supported in browsers.

```ts
using mol = rdkit.getMol('CCO')!;
// mol is deleted automatically when the scope exits
```

## License

[MIT](LICENSE)
