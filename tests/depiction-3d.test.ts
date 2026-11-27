import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { initRDKit, type RDKit } from '../src/index.ts';

let rdkit: RDKit;
const ligand3D = readFileSync(new URL('./data/1XP0_ligand.sdf', import.meta.url), 'utf8');

beforeAll(async () => {
  rdkit = await initRDKit();
});

// Relative RMS error between interatomic distances after fitting the drawing's
// scale. This measures molecular shape without fixing SVG orientation or pixels.
function distanceError(reference: number[][], drawing: number[][]): number {
  const pairs = reference.flatMap((point, i) =>
    reference.slice(i + 1).map((other, offset) => {
      const j = i + offset + 1;
      return [
        Math.hypot(...point.map((value, axis) => value - other[axis])),
        Math.hypot(...drawing[i].map((value, axis) => value - drawing[j][axis])),
      ];
    }),
  );
  const scale =
    pairs.reduce((sum, [ref, draw]) => sum + ref * draw, 0) /
    pairs.reduce((sum, [, draw]) => sum + draw ** 2, 0);
  return Math.sqrt(
    pairs.reduce((sum, [ref, draw]) => sum + (ref - scale * draw) ** 2, 0) /
      pairs.reduce((sum, [ref]) => sum + ref ** 2, 0),
  );
}

describe('3D-biased depiction', () => {
  it('reflects the crystallographic pose independently of its spatial orientation', () => {
    using mol = rdkit.getMol(ligand3D, { throwOnError: true });
    const unbiased = mol.getSVGWithDrawCoords({ forceCoords: true });
    const biased = mol.getSVGWithDrawCoords({ biasTo3D: true });
    // Require a meaningful improvement for this folded ligand, with room for
    // different valid layouts rather than an exact coordinate snapshot.
    expect(distanceError(mol.getCoords(), biased.drawCoords)).toBeLessThan(
      0.9 * distanceError(mol.getCoords(), unbiased.drawCoords),
    );

    // A rigid rotation and translation preserve the physical conformation.
    // This also distinguishes distance bias from simply drawing its x/y plane.
    const transformed = mol.getJSON();
    transformed.molecules[0].conformers = [
      {
        dim: 3,
        coords: mol.getCoords().map(([x, y, z]) => [z + 10, x - 20, y + 30]),
      },
    ];
    using rotated = rdkit.getMol(JSON.stringify(transformed), { throwOnError: true });
    expect(
      distanceError(biased.drawCoords, rotated.getSVGWithDrawCoords({ biasTo3D: true }).drawCoords),
    ).toBeLessThan(1e-6);
  });

  it('places interaction anchors on the corresponding nitrogen and oxygen atoms', () => {
    using mol = rdkit.getMol(ligand3D, { throwOnError: true });
    const atoms = mol.getSubstructMatches('[#7,#8]').map((match) => match.atoms[0]);
    const { svg, drawCoords } = mol.getSVGWithDrawCoords({
      biasTo3D: true,
      atoms,
      atomHighlightsAreCircles: true,
    });
    expect(atoms.length).toBeGreaterThan(0);
    for (const atom of atoms) {
      const ellipse = svg.match(new RegExp(`<ellipse[^>]*class='atom-${atom}'[^>]*>`))?.[0];
      expect(ellipse).toBeDefined();
      const cx = Number(ellipse?.match(/cx='([^']+)'/)?.[1]);
      const cy = Number(ellipse?.match(/cy='([^']+)'/)?.[1]);
      // SVG writes coordinates to one decimal place; allow only that rounding.
      expect(Math.abs(cx - drawCoords[atom][0])).toBeLessThanOrEqual(0.051);
      expect(Math.abs(cy - drawCoords[atom][1])).toBeLessThanOrEqual(0.051);
    }
  });

  it('preserves conformers and stereochemical identity and depicts an E alkene as trans', () => {
    using mol = rdkit.getMol('C[C@H](O)/C=C/C(=O)O', { throwOnError: true });
    mol.addHsInPlace();
    mol.generateConformers({ count: 2, randomSeed: 42, throwOnError: true });
    const identity = mol.getSmiles(); // Isomeric SMILES includes tetrahedral and E/Z stereo.
    const conformers = mol.getJSON().molecules[0].conformers;
    mol.getSVG({ biasTo3D: true });
    const { drawCoords } = mol.getSVGWithDrawCoords({ biasTo3D: true });
    expect(mol.getSmiles()).toBe(identity);
    expect(mol.getJSON().molecules[0].conformers).toEqual(conformers);

    const [left, start, end, right] = mol.getSubstructMatch('C/C=C/C').atoms;
    const [ax, ay] = drawCoords[start];
    const [bx, by] = drawCoords[end];
    const side = ([x, y]: number[]) => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    // The alkene's carbon substituents must lie on opposite sides of C=C.
    expect(side(drawCoords[left]) * side(drawCoords[right])).toBeLessThan(0);
  });

  it('rejects a requested 3D bias when no 3D conformation exists', () => {
    using mol = rdkit.getMol('CCO', { throwOnError: true });
    for (const has2D of [false, true]) {
      if (has2D) mol.setNewCoords();
      expect(() => mol.getSVG({ biasTo3D: true })).toThrow(/3D/);
      expect(() => mol.getSVGWithDrawCoords({ biasTo3D: true })).toThrow(/3D/);
    }
  });
});
