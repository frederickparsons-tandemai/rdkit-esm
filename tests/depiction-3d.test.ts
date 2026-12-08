import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { initRDKit, type RDKit, type RDKitJson } from '../src/index.ts';

let rdkit: RDKit;
const controls: Record<string, number[][]> = JSON.parse(
  readFileSync(new URL('./data/unrepaired-depictions.json', import.meta.url), 'utf8'),
);
const ligand3D = readFileSync(new URL('./data/1XP0_ligand.sdf', import.meta.url), 'utf8');

beforeAll(async () => {
  rdkit = await initRDKit();
});

function distanceBetween(a: number[], b: number[]): number {
  return Math.hypot(...a.map((value, axis) => value - b[axis]));
}

function bondLengths(coords: number[][], json: RDKitJson): number[] {
  return json.molecules[0].bonds
    .map(({ atoms: [a, b] }) => distanceBetween(coords[a], coords[b]))
    .sort((a, b) => a - b);
}

function bondScale(coords: number[][], json: RDKitJson): number {
  const lengths = bondLengths(coords, json);
  return lengths[Math.floor(lengths.length / 2)];
}

function expectBondAndRingDistancesPreserved(
  before: number[][],
  after: number[][],
  json: RDKitJson,
) {
  const graph = json.molecules[0];
  const pairs = graph.bonds.map(({ atoms }) => atoms);
  const rings = graph.extensions.find(
    (extension) => extension.name === 'rdkitRepresentation',
  )?.atomRings;
  expect(rings?.length).toBeGreaterThan(0);
  for (const ring of rings ?? []) {
    for (let i = 1; i < ring.length; i++) {
      for (let j = 0; j < i; j++) pairs.push([ring[i], ring[j]]);
    }
  }
  const beforeScale = bondScale(before, json);
  const afterScale = bondScale(after, json);
  for (const [a, b] of pairs) {
    expect(distanceBetween(after[a], after[b]) / afterScale).toBeCloseTo(
      distanceBetween(before[a], before[b]) / beforeScale,
      5,
    );
  }
}

// Relative RMS error between interatomic distances. Fit scale unless a physical
// bond scale is supplied, so comparisons do not depend on SVG orientation or pixels.
function distanceError(reference: number[][], drawing: number[][], scale?: number): number {
  const pairs = reference.flatMap((point, i) =>
    reference.slice(i + 1).map((other, offset) => {
      const j = i + offset + 1;
      return [distanceBetween(point, other), distanceBetween(drawing[i], drawing[j])];
    }),
  );
  scale ??=
    pairs.reduce((sum, [ref, draw]) => sum + ref * draw, 0) /
    pairs.reduce((sum, [, draw]) => sum + draw ** 2, 0);
  return Math.sqrt(
    pairs.reduce((sum, [ref, draw]) => sum + (ref - scale * draw) ** 2, 0) /
      pairs.reduce((sum, [ref]) => sum + ref ** 2, 0),
  );
}

// Measure the chemical drawing itself, independent of canvas size and rotation.
function drawingGeometry(coords: number[][], json: RDKitJson) {
  const graph = json.molecules[0];
  const lengths = bondLengths(coords, json);
  const scale = lengths[Math.floor(lengths.length / 2)];
  const bonded = new Set(graph.bonds.map(({ atoms }) => atoms.toSorted((a, b) => a - b).join(',')));
  const radii = graph.atoms.map(({ z }) => ((z ?? json.defaults.atom.z) === 6 ? 1 : 1.3));
  let clashes = 0;
  let clearance = Infinity;
  for (let i = 1; i < coords.length; i++) {
    for (let j = 0; j < i; j++) {
      if (bonded.has(`${j},${i}`)) continue;
      const distance = distanceBetween(coords[i], coords[j]) / scale;
      clearance = Math.min(clearance, distance);
      if (distance < (0.7 / 1.5) * Math.sqrt(radii[i] * radii[j]) - 1e-6) clashes++;
    }
  }
  const cross = (a: number, b: number, c: number) =>
    (coords[b][0] - coords[a][0]) * (coords[c][1] - coords[a][1]) -
    (coords[b][1] - coords[a][1]) * (coords[c][0] - coords[a][0]);
  const crossings: [number, number][] = [];
  for (let i = 0; i < graph.bonds.length; i++)
    for (let j = 0; j < i; j++) {
      const [a, b] = graph.bonds[i].atoms,
        [c, d] = graph.bonds[j].atoms;
      if (
        new Set([a, b, c, d]).size === 4 &&
        cross(a, b, c) * cross(a, b, d) < -1e-7 &&
        cross(c, d, a) * cross(c, d, b) < -1e-7
      )
        crossings.push([i, j]);
    }
  return { scale, clashes, clearance, crossings, lengths: lengths.map((v) => v / scale) };
}

describe('3D-biased depiction', () => {
  it('separates the crowded 6Y2F carbonyls while retaining its folded pose, bonds and rings', () => {
    const input = readFileSync(new URL('./data/6y2f_ligand.mol', import.meta.url), 'utf8');
    using mol = rdkit.getMol(input, { throwOnError: true });
    const original = mol.getJSON();
    const before = controls['6y2f'];
    const after = mol.getSVGWithDrawCoords({ throwOnError: true, biasTo3D: true }).drawCoords;
    const sampled = drawingGeometry(before, original);
    const repaired = drawingGeometry(after, original);
    // Nonbonded atoms almost coincide in the sampled pose.
    expect(sampled.clearance).toBeLessThan(0.2);
    expect(repaired.clearance).toBeGreaterThan(0.6);
    expect(distanceError(before, after, sampled.scale / repaired.scale)).toBeLessThan(0.12);
    const crystal = mol.getCoords();
    const crystalScale = bondScale(crystal, original);
    expect(distanceError(crystal, after, crystalScale / repaired.scale)).toBeLessThan(
      distanceError(crystal, before, crystalScale / sampled.scale),
    );
    expectBondAndRingDistancesPreserved(before, after, original);
    expect(mol.getJSON()).toEqual(original);
  });

  it('leaves an already clear 3PTB crystallographic depiction unchanged', () => {
    const input = readFileSync(new URL('./data/3ptb_ligand.mol', import.meta.url), 'utf8');
    using mol = rdkit.getMol(input, { throwOnError: true });
    const { drawCoords } = mol.getSVGWithDrawCoords({ throwOnError: true, biasTo3D: true });
    expect(distanceError(controls['3ptb'], drawCoords)).toBeLessThan(1e-6);
  });

  it('clears nonbonded atom clashes in 1FAP without deforming its rings', () => {
    const input = readFileSync(new URL('./data/1fap_ligand.mol', import.meta.url), 'utf8');
    using mol = rdkit.getMol(input, { throwOnError: true });
    const original = mol.getJSON();
    const before = controls['1fap'];
    const after = mol.getSVGWithDrawCoords({ throwOnError: true, biasTo3D: true }).drawCoords;
    const sampled = drawingGeometry(before, original);
    const repaired = drawingGeometry(after, original);
    expect(sampled.clashes).toBeGreaterThan(0);
    expect(repaired.clashes).toBe(0);
    expect(distanceError(before, after, sampled.scale / repaired.scale)).toBeLessThan(0.15);
    expectBondAndRingDistancesPreserved(before, after, original);
    expect(mol.getJSON()).toEqual(original);
  });

  it.each(['1a6m', '1jff', '1rv1', '3uon'])(
    'clears unresolved ring or branch clashes in %s while retaining crystal-distance agreement',
    (id) => {
      using mol = rdkit.getMol(
        readFileSync(new URL(`./data/${id}_ligand.mol`, import.meta.url), 'utf8'),
        {
          throwOnError: true,
        },
      );
      const original = mol.getJSON();
      const repaired = mol.getSVGWithDrawCoords({ throwOnError: true, biasTo3D: true });
      const b = drawingGeometry(repaired.drawCoords, original);
      expect(b.clashes).toBe(0);
      expect(b.crossings).toHaveLength(0);
      expect(Math.min(...b.lengths)).toBeGreaterThan(0.5);
      expect(Math.max(...b.lengths)).toBeLessThan(1.6);
      // Re-embedding a crowded ring can change its 2D shape substantially. The
      // relevant scientific constraint is agreement with the deposited pose.
      const crystal = mol.getCoords();
      const scale = bondScale(crystal, original);
      const unbiased = mol.getSVGWithDrawCoords({
        throwOnError: true,
        forceCoords: true,
      }).drawCoords;
      // Keep at least the pose agreement of a conventional depiction, allowing
      // two percentage points of normalized distance error to clear crossings.
      expect(distanceError(crystal, repaired.drawCoords, scale / b.scale)).toBeLessThan(
        distanceError(crystal, unbiased, scale / bondScale(unbiased, original)) + 0.02,
      );
      expect(mol.getSVGWithDrawCoords({ throwOnError: true, biasTo3D: true })).toEqual(repaired);
      expect(mol.getJSON()).toEqual(original);
    },
  );

  it('draws the 4DKL bridged scaffold with separated atoms and a real gap at its bond crossing', () => {
    using mol = rdkit.getMol(
      readFileSync(new URL('./data/4dkl_ligand.mol', import.meta.url), 'utf8'),
      { throwOnError: true },
    );
    const original = mol.getJSON(),
      identity = mol.getSmiles();
    const { svg, drawCoords } = mol.getSVGWithDrawCoords({
      throwOnError: true,
      width: 620,
      height: 350,
      clearBackground: false,
      biasTo3D: true,
    });
    const geometry = drawingGeometry(drawCoords, original);
    expect(geometry.clashes).toBe(0);
    expect(geometry.crossings).toHaveLength(1);
    const [first, second] = geometry.crossings[0];
    const [a, b] = original.molecules[0].bonds[first].atoms.map((i) => drawCoords[i]);
    const [c, d] = original.molecules[0].bonds[second].atoms.map((i) => drawCoords[i]);
    const cross = (u: number[], v: number[]) => u[0] * v[1] - u[1] * v[0];
    const u = b.map((v, i) => v - a[i]),
      v = d.map((v, i) => v - c[i]);
    const t =
      cross(
        c.map((v, i) => v - a[i]),
        v,
      ) / cross(u, v);
    const intersection = a.map((v, i) => v + t * u[i]);
    const clearances = [first, second]
      .map((bond) => {
        const paths = [
          ...svg.matchAll(
            new RegExp(
              `<path class='bond-${bond} [^']+' d='M ([^,]+),([^ ]+) L ([^,]+),([^ ']+)'`,
              'g',
            ),
          ),
        ];
        expect(paths.length).toBeGreaterThan(0);
        return Math.min(
          ...paths.map((path) => {
            const [ax, ay, bx, by] = path.slice(1).map(Number),
              dx = bx - ax,
              dy = by - ay;
            const projection = Math.max(
              0,
              Math.min(
                1,
                ((intersection[0] - ax) * dx + (intersection[1] - ay) * dy) / (dx * dx + dy * dy),
              ),
            );
            return Math.hypot(
              intersection[0] - ax - projection * dx,
              intersection[1] - ay - projection * dy,
            );
          }),
        );
      })
      .sort((a, b) => a - b);
    // One bond continues across, the other has an actual transparent gap. This
    // checks painted geometry, not a property flag or an exact SVG snapshot.
    expect(clearances[0]).toBeLessThan(0.1);
    expect(clearances[1] / geometry.scale).toBeGreaterThan(0.08);
    expect(clearances[1] / geometry.scale).toBeLessThan(0.25);
    expect(svg).not.toContain('stroke:#FFFFFF');
    expect(mol.getSmiles()).toBe(identity);
    expect(mol.getJSON()).toEqual(original);
  });

  it('reflects the crystallographic pose independently of its spatial orientation', () => {
    using mol = rdkit.getMol(ligand3D, { throwOnError: true });
    const unbiased = mol.getSVGWithDrawCoords({ throwOnError: true, forceCoords: true });
    const biased = mol.getSVGWithDrawCoords({ throwOnError: true, biasTo3D: true });
    // Require a meaningful improvement for this folded ligand, with room for
    // different valid layouts rather than an exact coordinate snapshot.
    expect(distanceError(mol.getCoords(), biased.drawCoords)).toBeLessThan(
      0.9 * distanceError(mol.getCoords(), unbiased.drawCoords),
    );

    using other = rdkit.getMol(
      readFileSync(new URL('./data/1fap_ligand.mol', import.meta.url), 'utf8'),
      { throwOnError: true },
    );
    other.getSVG({ throwOnError: true, biasTo3D: true });
    expect(mol.getSVGWithDrawCoords({ throwOnError: true, biasTo3D: true })).toEqual(biased);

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
      distanceError(
        biased.drawCoords,
        rotated.getSVGWithDrawCoords({ throwOnError: true, biasTo3D: true }).drawCoords,
      ),
    ).toBeLessThan(1e-6);
  });

  it('places interaction anchors on the corresponding nitrogen and oxygen atoms', () => {
    using mol = rdkit.getMol(ligand3D, { throwOnError: true });
    const atoms = mol.getSubstructMatches('[#7,#8]').map((match) => match.atoms[0]);
    const { svg, drawCoords } = mol.getSVGWithDrawCoords({
      throwOnError: true,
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

  it('uses the 3D-biased coordinates for multicolor highlights and honors the opt-out', () => {
    const input = readFileSync(new URL('./data/4dkl_ligand.mol', import.meta.url), 'utf8');
    using mol = rdkit.getMol(input, { throwOnError: true });
    const drawOptions = {
      width: 300,
      highlightAtomMultipleColors: {
        0: [
          [1, 0, 0],
          [0, 0, 1],
        ] as [number, number, number][],
      },
    };
    const drawing = mol.getSVGWithDrawCoords({
      throwOnError: true,
      ...drawOptions,
      biasTo3D: true,
    });
    expect(drawing.svg).toContain('#FF0000');
    expect(drawing.svg).toContain('#0000FF');
    expect(drawing.drawCoords).toHaveLength(mol.numAtoms);
    const plain = mol.getSVGWithDrawCoords({
      throwOnError: true,
      biasTo3D: true,
      width: drawOptions.width,
    });
    expect(distanceError(plain.drawCoords, drawing.drawCoords)).toBeLessThan(1e-6);
    // The types reject these with biasTo3D; JavaScript callers still get them overridden.
    const overridden = {
      ...drawOptions,
      biasTo3D: true,
      forceCoords: true,
      useMolBlockWedging: true,
      throwOnError: true,
    } as const;
    // @ts-expect-error forceCoords and useMolBlockWedging are not allowed with biasTo3D
    const { drawCoords } = mol.getSVGWithDrawCoords(overridden);
    expect(drawCoords).toEqual(drawing.drawCoords);
    expect(mol.getSVG({ ...drawOptions, biasTo3D: false, throwOnError: true })).toBe(
      mol.getSVG(drawOptions),
    );
  });

  it('scores a ligand separately from a disconnected counterion', () => {
    using salt = rdkit.getMol('CCCCCC.[Na+]', { throwOnError: true });
    salt.addHsInPlace();
    salt.generateConformers({ count: 1, randomSeed: 42, throwOnError: true });
    using fragments = salt.getFrags();
    const ligandIndex = fragments.mols.findIndex((fragment) => fragment.numAtoms > 1);
    expect(ligandIndex).toBeGreaterThanOrEqual(0);
    const isolated = fragments.mols[ligandIndex].getSVGWithDrawCoords({
      throwOnError: true,
      biasTo3D: true,
    }).drawCoords;
    const combined = salt.getSVGWithDrawCoords({ throwOnError: true, biasTo3D: true }).drawCoords;
    expect(combined).toHaveLength(salt.numAtoms);
    const ligandCoords = fragments.mappings.fragToAtoms[ligandIndex].map(
      (index) => combined[index],
    );
    expect(distanceError(isolated, ligandCoords)).toBeLessThan(1e-6);
  });

  it('leaves the random stream for conformer generation unchanged', async () => {
    const input = readFileSync(new URL('./data/1fap_ligand.mol', import.meta.url), 'utf8');
    const embedAfterDrawing = async (biasTo3D: boolean) => {
      const instance = await initRDKit();
      using ligand = instance.getMol(input, { throwOnError: true });
      ligand.getSVG({ throwOnError: true, biasTo3D });
      using mol = instance.getMol('C[C@H](O)CCCO', { throwOnError: true });
      return mol.generateConformers({ count: 1, throwOnError: true }).conformers;
    };
    const expected = await embedAfterDrawing(false);
    expect(expected).toHaveLength(1);
    expect(await embedAfterDrawing(true)).toEqual(expected);
  });

  it('preserves conformers and stereochemical identity and depicts an E alkene as trans', () => {
    using mol = rdkit.getMol('C[C@H](O)/C=C/C(=O)O', { throwOnError: true });
    mol.addHsInPlace();
    mol.generateConformers({ count: 2, randomSeed: 42, throwOnError: true });
    const identity = mol.getSmiles(); // Isomeric SMILES includes tetrahedral and E/Z stereo.
    const conformers = mol.getJSON().molecules[0].conformers;
    mol.getSVG({ throwOnError: true, biasTo3D: true });
    const { drawCoords } = mol.getSVGWithDrawCoords({ throwOnError: true, biasTo3D: true });
    expect(mol.getSmiles()).toBe(identity);
    expect(mol.getJSON().molecules[0].conformers).toEqual(conformers);

    const [left, start, end, right] = mol.getSubstructMatch('C/C=C/C').atoms;
    const [ax, ay] = drawCoords[start];
    const [bx, by] = drawCoords[end];
    const side = ([x, y]: number[]) => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    // The alkene's carbon substituents must lie on opposite sides of C=C.
    expect(side(drawCoords[left]) * side(drawCoords[right])).toBeLessThan(0);
  });

  it('excludes hydrogen coordinates from the bias without losing explicit hydrogen identities', () => {
    using mol = rdkit.getMol('CCCCCC', { throwOnError: true });
    mol.addHsInPlace();
    mol.generateConformers({ count: 1, randomSeed: 42, throwOnError: true });
    const json = mol.getJSON();
    // Round-trip both inputs so JSON coordinate precision is identical.
    using referenceMol = rdkit.getMol(JSON.stringify(json), {
      removeHs: false,
      throwOnError: true,
    });
    const reference = referenceMol.getSVGWithDrawCoords({ throwOnError: true, biasTo3D: true });
    const hydrogenIndices = mol.getSubstructMatches('[#1]').map(({ atoms }) => atoms[0]);
    expect(hydrogenIndices.length).toBeGreaterThan(0);
    for (const i of hydrogenIndices) {
      const coords = json.molecules[0].conformers![0].coords;
      coords[i] = coords[i].map((value) => value + 10) as [number, number, number];
    }
    using movedHydrogens = rdkit.getMol(JSON.stringify(json), {
      removeHs: false,
      throwOnError: true,
    });
    const drawing = movedHydrogens.getSVGWithDrawCoords({ throwOnError: true, biasTo3D: true });
    expect(drawing.drawCoords).toHaveLength(mol.numAtoms);
    expect(drawing.drawCoords).toEqual(reference.drawCoords);
  });

  it('rejects a requested 3D bias when no 3D conformation exists', () => {
    using mol = rdkit.getMol('CCO', { throwOnError: true });
    for (const has2D of [false, true]) {
      if (has2D) mol.setNewCoords();
      expect(mol.getSVG({ biasTo3D: true })).toBeNull();
      expect(mol.getSVGWithDrawCoords({ biasTo3D: true })).toBeNull();
      expect(() => mol.getSVG({ biasTo3D: true, throwOnError: true })).toThrow(/3D/);
      expect(() => mol.getSVGWithDrawCoords({ biasTo3D: true, throwOnError: true })).toThrow(/3D/);
    }
  });

  it('keeps the raw SVG diagnostic for malformed JSON and validates the bias type', () => {
    using mol = rdkit.getMol('CCO', { throwOnError: true });
    expect(mol.jsMol.get_svg_with_highlights('[]')).toBe('Invalid JSON');
    expect(mol.jsMol.get_svg_with_highlights('{')).toBe('Invalid JSON');
    expect(mol.jsMol.get_svg_with_highlights('{"biasTo3D":null}')).toMatch(/biasTo3D.*bool/);
    const invalid = { biasTo3D: null as unknown as boolean };
    expect(mol.getSVG(invalid)).toBeNull();
    expect(() => mol.getSVG({ ...invalid, throwOnError: true })).toThrow(/biasTo3D.*bool/);
  });
});
