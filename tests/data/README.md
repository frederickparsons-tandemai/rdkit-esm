# Test Data

## compounds.smi

Source: RDKit source tree at `Code/GraphMol/test_data/compounds.smi`

A SMILES file used for substructure library testing.

## 1XP0_ligand.sdf

Source: RDKit at the commit pinned in `wasm/RDKIT_SHA`,
`Code/GraphMol/Depictor/test_data/1XP0_ligand.sdf` (BSD-3-Clause;
see `wasm/RDKIT-LICENSE.txt`). This is the crystallographic ligand used by
RDKit's own 3D-biased depiction tests.

## 6y2f_ligand.mol and 3ptb_ligand.mol

Deposited ligand coordinates from RCSB PDB entries [6Y2F](https://www.rcsb.org/structure/6Y2F)
(O6K, author chain A, residue 502) and [3PTB](https://www.rcsb.org/structure/3PTB)
(BEN, author chain A, residue 1). Bond orders and formal charges come from the
corresponding RCSB Chemical Component Dictionary entries. Exported by TandemViz's
Mol\* example producer without added hydrogens or geometry optimization. These are
the crowded alpha-ketoamide and an already clear benzamidine control for collision repair.

## 1rv1_ligand.mol and 1fap_ligand.mol

Deposited coordinates from [1RV1](https://www.rcsb.org/structure/1RV1), IMZ A:110,
and [1FAP](https://www.rcsb.org/structure/1FAP), RAP A:108. Exported through the same
Mol\* and CCD pipeline as the fixtures above. These cover a branched inhibitor and
a macrocycle where simultaneous angle opening creates a second clash, while
individual angle changes can clear the original overlap without deforming rings.

## Ring and bridged-scaffold collision fixtures

Deposited coordinates from [1A6M](https://www.rcsb.org/structure/1A6M), HEM A:154;
[1JFF](https://www.rcsb.org/structure/1JFF), TA1 B:601;
[3UON](https://www.rcsb.org/structure/3UON), QNB A:1162; and
[4DKL](https://www.rcsb.org/structure/4DKL), BF0 A:601. Exported through the same
Mol\* and CCD pipeline, without optimizing the source geometry. Together with
1RV1, these exercise metal-containing macrocycles, taxane rings, a bridged amine
and a morphinan scaffold. Tests require separated atoms, clear bond routing,
retained crystal-distance agreement and unchanged molecular identity. 4DKL uses
a conventional bridge crossing with a tested transparent gap in the rendered bond.

1A6M is a V3000 molfile: V2000 has no dative bond type, so its four N→Fe bonds
are V3000 dative bonds (type 9, nitrogen to iron). It was converted from the V2000
export as text, keeping the atom and bond order, which the 3D-biased depiction
depends on. RDKit parses it to the same molecule as the V2000 file, where it
inferred those dative bonds itself.

## unrepaired-depictions.json

Unrepaired 2D controls for 6Y2F, 1FAP and 3PTB, captured from RDKit-ESM commit
`dd3596f940dd52da3ab84a1a127c36ba0522b450` using the deposited ligand fixtures,
distance-matrix weight 0.4, 200 samples, seed 25 and automatic rotatable-bond
count, before collision repair. Coordinates are SVG pixels in input atom order
at the default drawing size. They are schematic controls, not experimental data.

These retain the scientific checks for local shape, bond/ring preservation and
an unchanged clear ligand without exposing a production switch solely for tests.
The tests compare normalized distances and clearance, not repaired SVG snapshots.
