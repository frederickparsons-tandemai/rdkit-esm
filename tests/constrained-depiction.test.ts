import { beforeAll, expect, it } from 'vitest';
import { initRDKit, RDKitOperationError, type RDKit, type RDKitAtomMap } from '../src';

let rdkit: RDKit;
beforeAll(async () => {
  rdkit = await initRDKit();
});

it('uses the supplied symmetric scaffold correspondence and retains substituent stereochemistry', () => {
  using reference = rdkit.getMol('C[C@H](O)c1ccccc1', { throwOnError: true });
  using analog = rdkit.getMol('NC[C@H](O)c1ccccc1', { throwOnError: true });
  reference.setNewCoords(false);
  const originalReference = reference.getJSON();
  const identity = analog.getSmiles();
  // The two equivalent phenyl mappings are chemically valid, but represent
  // opposite ring orientations. A caller comparing aligned poses selects one.
  const matches = analog.getSubstructMatches(reference, { uniquify: false, useChirality: true });
  expect(matches).toHaveLength(2);
  // A substructure match is indexed by template atom, so it is passed as is.
  const atoms = matches[1].atoms;
  const result = analog.generateAlignedCoords(reference, {
    throwOnError: true,
    atomMap: atoms,
    useCoordGen: false,
  });
  expect(result.atoms).toEqual(atoms);
  const refCoords = reference.getJSON().molecules[0].conformers![0].coords;
  const coords = analog.getJSON().molecules[0].conformers![0].coords;
  atoms.forEach((t, r) => {
    expect(coords[t][0]).toBeCloseTo(refCoords[r][0], 4);
    expect(coords[t][1]).toBeCloseTo(refCoords[r][1], 4);
  });
  // The unmatched amino group must be placed, not left at an overlapping origin.
  for (let i = 0; i < coords.length; i++)
    for (let j = i + 1; j < coords.length; j++)
      expect(Math.hypot(coords[i][0] - coords[j][0], coords[i][1] - coords[j][1])).toBeGreaterThan(
        0.7,
      );
  // Ensure the stereocenter is preserved after the coordinates change: a molblock encodes it
  // with wedges derived from the new 2D coordinates.
  using roundTrip = rdkit.getMol(analog.getMolblock(), { throwOnError: true });
  expect(roundTrip.getSmiles()).toBe(identity);
  expect(reference.getJSON()).toEqual(originalReference);
});

it('constrains only the template atoms listed in a pair map', () => {
  using reference = rdkit.getMol('c1ccccc1CO', { throwOnError: true });
  using analog = rdkit.getMol('c1ccccc1CCN', { throwOnError: true });
  reference.setNewCoords(false);
  // Map the ring only; the template's CO tail is left unconstrained.
  const ring = analog.getSubstructMatch('c1ccccc1').atoms;
  const atomMap = ring.map((molAtom, templateAtom): [number, number] => [templateAtom, molAtom]);
  const result = analog.generateAlignedCoords(reference, {
    throwOnError: true,
    atomMap,
    useCoordGen: false,
  });
  expect(result.atoms).toEqual(ring);
  const refCoords = reference.getJSON().molecules[0].conformers![0].coords;
  const coords = analog.getJSON().molecules[0].conformers![0].coords;
  for (const [r, t] of atomMap) {
    expect(coords[t][0]).toBeCloseTo(refCoords[r][0], 4);
    expect(coords[t][1]).toBeCloseTo(refCoords[r][1], 4);
  }
});

it('rejects invalid explicit maps with the reason, before changing the molecule', () => {
  using reference = rdkit.getMol('CC', { throwOnError: true });
  using analog = rdkit.getMol('CCO', { throwOnError: true });
  reference.setNewCoords();
  analog.setNewCoords();
  const original = analog.getJSON();
  const invalidMaps: [unknown, RegExp][] = [
    [[], /non-empty array/],
    [
      [
        [0, 0],
        [0, 1],
      ],
      /template atom 0 is mapped more than once/,
    ],
    [
      [
        [0, 0],
        [1, 0],
      ],
      /molecule atom 0 is mapped more than once/,
    ],
    [[[2, 0]], /template atom index 2 is out of range/],
    [[[0, 3]], /molecule atom index 3 is out of range/],
    [[[-1, 0]], /template atom index -1 is out of range/],
    [[[0, 0.5]], /entry 0 is not a pair of integer atom indices/],
    [[[0, '1']], /entry 0 is not a pair of integer atom indices/],
    // A number[] map must cover every template atom, and cannot mix shapes.
    [[0], /must map all 2 template atoms, got 1/],
    [[0, 1, 2], /must map all 2 template atoms, got 3/],
    [[0, 0], /molecule atom 0 is mapped more than once/],
    [[0, [1, 1]], /entry 0 is not a pair of integer atom indices/],
  ];
  for (const [map, reason] of invalidMaps) {
    const atomMap = map as RDKitAtomMap;
    expect(analog.generateAlignedCoords(reference, { atomMap })).toBeNull();
    expect(() => analog.generateAlignedCoords(reference, { atomMap, throwOnError: true })).toThrow(
      reason,
    );
  }
  // The types reject this combination; JavaScript callers get a failure with the reason.
  const conflicting = {
    atomMap: [[0, 0]] as [number, number][],
    allowRGroups: false,
    throwOnError: true as const,
  };
  expect(() =>
    // @ts-expect-error allowRGroups is not allowed with atomMap
    analog.generateAlignedCoords(reference, conflicting),
  ).toThrow(/cannot be combined with referenceSmarts or allowRGroups/);
  expect(analog.getJSON()).toEqual(original);
  expect(analog.generateAlignedCoords(reference, { throwOnError: true }).atoms).toHaveLength(2);
});

it('returns null when the alignment fails, or throws with throwOnError', () => {
  using template = rdkit.getMol('c1ccncc1', { throwOnError: true });
  using mol = rdkit.getMol('CCO', { throwOnError: true });
  template.setNewCoords();
  expect(mol.generateAlignedCoords(template)).toBeNull();
  expect(() => mol.generateAlignedCoords(template, { throwOnError: true })).toThrow(
    RDKitOperationError,
  );
  // With acceptFailure, standard coordinates are generated and the match is empty, the same
  // shape getSubstructMatch returns when nothing matches.
  expect(mol.generateAlignedCoords(template, { acceptFailure: true })).toEqual({
    atoms: [],
    bonds: [],
  });
});
