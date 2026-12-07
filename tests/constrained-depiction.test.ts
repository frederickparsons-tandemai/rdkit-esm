import { beforeAll, expect, it } from 'vitest';
import { initRDKit, type RDKit, type RDKitAlignedCoordsOptions } from '../src';

let rdkit: RDKit;
beforeAll(async () => {
  rdkit = await initRDKit();
});

it('uses the supplied symmetric scaffold correspondence and retains substituent stereochemistry', () => {
  using reference = rdkit.getMol('C[C@H](O)c1ccccc1')!;
  using analog = rdkit.getMol('NC[C@H](O)c1ccccc1')!;
  reference.setNewCoords(false);
  const originalReference = reference.getJSON();
  const identity = analog.getSmiles();
  // The two equivalent phenyl mappings are chemically valid, but represent
  // opposite ring orientations. A caller comparing aligned poses selects one.
  const matches = analog.getSubstructMatches(reference, { uniquify: false, useChirality: true });
  expect(matches).toHaveLength(2);
  const atoms = matches[1].atoms;
  const atomMap = atoms.map((atom, i): [number, number] => [i, atom]);
  const result = analog.generateAlignedCoords(reference, { atomMap, useCoordGen: false });
  expect(result.atoms).toEqual(atoms);
  const refCoords = reference.getJSON().molecules[0].conformers![0].coords;
  const coords = analog.getJSON().molecules[0].conformers![0].coords;
  for (const [r, t] of atomMap) {
    expect(coords[t][0]).toBeCloseTo(refCoords[r][0], 4);
    expect(coords[t][1]).toBeCloseTo(refCoords[r][1], 4);
  }
  // The unmatched amino group must be placed, not left at an overlapping origin.
  for (let i = 0; i < coords.length; i++)
    for (let j = i + 1; j < coords.length; j++)
      expect(Math.hypot(coords[i][0] - coords[j][0], coords[i][1] - coords[j][1])).toBeGreaterThan(
        0.7,
      );
  using roundTrip = rdkit.getMol(analog.getMolblock())!;
  expect(roundTrip.getSmiles()).toBe(identity);
  expect(reference.getJSON()).toEqual(originalReference);
});

it('rejects invalid explicit maps before changing the molecule', () => {
  using reference = rdkit.getMol('CC', { throwOnError: true });
  using analog = rdkit.getMol('CCO', { throwOnError: true });
  reference.setNewCoords();
  analog.setNewCoords();
  const original = analog.getJSON();
  const invalidMaps: RDKitAlignedCoordsOptions['atomMap'][] = [
    [],
    [
      [0, 0],
      [0, 1],
    ],
    [
      [0, 0],
      [1, 0],
    ],
    [[2, 0]],
    [[0, 3]],
    [[-1, 0]],
    [[0, 0.5]],
  ];
  for (const atomMap of invalidMaps) {
    expect(() => analog.generateAlignedCoords(reference, { atomMap })).toThrow(RangeError);
    expect(analog.jsMol.generate_aligned_coords(reference.jsMol, JSON.stringify({ atomMap }))).toBe(
      '',
    );
  }
  expect(() =>
    analog.generateAlignedCoords(reference, {
      atomMap: [[0, 0]],
      allowRGroups: false,
    }),
  ).toThrow(/allowRGroups/);
  expect(analog.jsMol.generate_aligned_coords(reference.jsMol, '{"atomMap":[["0",0]]}')).toBe('');
  expect(analog.getJSON()).toEqual(original);
  expect(analog.generateAlignedCoords(reference).atoms).toHaveLength(2);
});
