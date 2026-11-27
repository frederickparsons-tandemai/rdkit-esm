import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { initRDKit, type RDKit } from '../src/index.ts';

let rdkit: RDKit;
const ligand3D = readFileSync(new URL('./data/1XP0_ligand.sdf', import.meta.url), 'utf8');

beforeAll(async () => {
  rdkit = await initRDKit();
});

// Compare shape independently of translation, rotation and drawing scale.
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
  it.each([
    ['SMILES', 'CCO'],
    ['3D molblock', ligand3D],
  ])('keeps default %s drawing behavior when disabled', (_name, input) => {
    using mol = rdkit.getMol(input, { throwOnError: true });
    expect(mol.getSVG({ biasTo3D: false })).toBe(mol.getSVG());
    expect(mol.getSVGWithDrawCoords({ biasTo3D: false })).toEqual(mol.getSVGWithDrawCoords());
  });

  it('requires a 3D conformer instead of silently falling back to an unbiased drawing', () => {
    using mol = rdkit.getMol('CCO', { throwOnError: true });
    for (const has2D of [false, true]) {
      if (has2D) mol.setNewCoords();
      expect(mol.getSVG.bind(mol, { biasTo3D: true })).toThrow('existing 3D conformer');
      expect(mol.getSVGWithDrawCoords.bind(mol, { biasTo3D: true })).toThrow(
        'existing 3D conformer',
      );
      expect(mol.jsMol.get_svg_with_highlights('{"biasTo3D":true}')).toBe(
        'biasTo3D requires an existing 3D conformer',
      );
    }
  });

  it('better reflects the crystallographic distance pattern than an unconstrained depiction', () => {
    using mol = rdkit.getMol(ligand3D, { throwOnError: true });
    const unbiased = mol.getSVGWithDrawCoords({ forceCoords: true });
    const biased = mol.getSVGWithDrawCoords({ biasTo3D: true });
    expect(biased.svg).not.toBe(mol.getSVG());
    expect(distanceError(mol.getCoords(), biased.drawCoords)).toBeLessThan(
      distanceError(mol.getCoords(), unbiased.drawCoords),
    );
  });

  it('returns repeatable drawings and positions without mutating the 3D input', () => {
    using mol = rdkit.getMol(ligand3D, { throwOnError: true });
    const before = mol.getMolblock();
    const coords = mol.getCoords();
    const options = { biasTo3D: true, width: 600, height: 400, legend: '1XP0' };
    const drawing = mol.getSVGWithDrawCoords(options);
    expect(drawing.svg).toContain('</svg>');
    expect(drawing.drawCoords).toHaveLength(mol.numAtoms);
    expect(drawing.drawCoords.flat().every(Number.isFinite)).toBe(true);
    expect(drawing.svg).toBe(mol.getSVG(options));
    expect(mol.getSVGWithDrawCoords(options)).toEqual(drawing);
    expect(mol.getCoords()).toEqual(coords);
    expect(mol.getMolblock()).toBe(before);
    expect(mol.hasCoords()).toBe(3);
  });

  it('keeps highlights registered to the returned atom positions', () => {
    using mol = rdkit.getMol(ligand3D, { throwOnError: true });
    const atoms = [0, 10, 20, 30];
    const { svg, drawCoords } = mol.getSVGWithDrawCoords({
      biasTo3D: true,
      atoms,
      atomHighlightsAreCircles: true,
      highlightColour: [0.2, 0.7, 0.3],
    });
    for (const atom of atoms) {
      const ellipse = svg.match(new RegExp(`<ellipse[^>]*class='atom-${atom}'[^>]*>`))?.[0];
      expect(ellipse).toBeDefined();
      const cx = Number(ellipse?.match(/cx='([^']+)'/)?.[1]);
      const cy = Number(ellipse?.match(/cy='([^']+)'/)?.[1]);
      expect(Math.abs(cx - drawCoords[atom][0])).toBeLessThanOrEqual(0.051);
      expect(Math.abs(cy - drawCoords[atom][1])).toBeLessThanOrEqual(0.051);
    }
  });

  it('retains the bias with CoordGen preference or ordinary coordinate-regeneration options', () => {
    using mol = rdkit.getMol(ligand3D, { throwOnError: true });
    const expected = mol.getSVG({ biasTo3D: true });
    try {
      rdkit.configure({ preferCoordgen: true });
      expect(mol.getSVG({ biasTo3D: true, forceCoords: true, useMolBlockWedging: true })).toBe(
        expected,
      );
    } finally {
      rdkit.configure({ preferCoordgen: false });
    }
  });

  it('supports the multi-color highlight drawing path', () => {
    using mol = rdkit.getMol(ligand3D, { throwOnError: true });
    const options = {
      biasTo3D: true,
      highlightAtomMultipleColors: { 0: [[1, 0, 0]], 10: [[0, 1, 0]] },
    };
    const { svg, drawCoords } = mol.getSVGWithDrawCoords(options);
    expect(svg).toContain('#FF0000');
    expect(svg).toContain('#00FF00');
    expect(drawCoords).toHaveLength(mol.numAtoms);
    expect(svg).toBe(mol.getSVG(options));
    expect(mol.getCoords()[0][2]).not.toBe(0);
  });

  it('preserves all conformers and stereochemistry when drawing a chiral molecule', () => {
    using mol = rdkit.getMol('C[C@H](O)/C=C/C(=O)O', { throwOnError: true });
    mol.addHsInPlace();
    mol.generateConformers({ count: 2, randomSeed: 42, throwOnError: true });
    const before = mol.getJSON();
    const stereo = mol.getStereoTags();
    expect(stereo.CIP_atoms.length).toBeGreaterThan(0);
    expect(stereo.CIP_bonds.length).toBeGreaterThan(0);
    const { svg, drawCoords } = mol.getSVGWithDrawCoords({ biasTo3D: true });
    expect(svg).toContain('</svg>');
    expect(drawCoords).toHaveLength(mol.numAtoms);
    expect(mol.getJSON()).toEqual(before);
    expect(mol.getStereoTags()).toEqual(stereo);
  });
});
