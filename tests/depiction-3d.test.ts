import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { initRDKit, type RDKit, type RDKit3DDepictionBias, type RDKitJson } from '../src/index.ts';

let rdkit: RDKit;
const ligand3D = readFileSync(new URL('./data/1XP0_ligand.sdf', import.meta.url), 'utf8');

beforeAll(async () => {
  rdkit = await initRDKit();
});

// Relative RMS error between interatomic distances. Fit scale unless a physical
// bond scale is supplied, so comparisons do not depend on SVG orientation or pixels.
function distanceError(reference: number[][], drawing: number[][], scale?: number): number {
  const pairs = reference.flatMap((point, i) =>
    reference.slice(i + 1).map((other, offset) => {
      const j = i + offset + 1;
      return [
        Math.hypot(...point.map((value, axis) => value - other[axis])),
        Math.hypot(...drawing[i].map((value, axis) => value - drawing[j][axis])),
      ];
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
  const distance = (a: number, b: number) =>
    Math.hypot(...coords[a].map((v, axis) => v - coords[b][axis]));
  const lengths = graph.bonds.map(({ atoms: [a, b] }) => distance(a, b)).sort((a, b) => a - b);
  const scale = lengths[Math.floor(lengths.length / 2)];
  const bonded = new Set(
    graph.bonds.map(({ atoms }) => [...atoms].sort((a, b) => a - b).join(',')),
  );
  let clashes = 0;
  for (let i = 0; i < coords.length; i++)
    for (let j = 0; j < i; j++) {
      if (bonded.has(`${j},${i}`)) continue;
      const radius = (atom: number) =>
        (graph.atoms[atom].z ?? json.defaults.atom.z) === 6 ? 1 : 1.3;
      if (distance(i, j) / scale < (0.7 / 1.5) * Math.sqrt(radius(i) * radius(j)) - 1e-6) clashes++;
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
  return { scale, clashes, crossings, lengths: lengths.map((v) => v / scale) };
}

describe('3D-biased depiction', () => {
  it('separates the crowded 6Y2F carbonyls while retaining its folded pose, bonds and rings', () => {
    const input = readFileSync(new URL('./data/6y2f_ligand.mol', import.meta.url), 'utf8');
    using mol = rdkit.getMol(input, { throwOnError: true });
    const original = mol.getJSON();
    const graph = original.molecules[0];
    const before = mol.getSVGWithDrawCoords({
      biasTo3D: { weight: 0.4, repairCollisions: false },
    }).drawCoords;
    const after = mol.getSVGWithDrawCoords({ biasTo3D: { weight: 0.4 } }).drawCoords;
    const distance = (coords: number[][], a: number, b: number) =>
      Math.hypot(...coords[a].map((v, axis) => v - coords[b][axis]));
    const bondScale = (coords: number[][]) => {
      const lengths = graph.bonds
        .map(({ atoms: [a, b] }) => distance(coords, a, b))
        .sort((a, b) => a - b);
      return lengths[Math.floor(lengths.length / 2)];
    };
    const beforeScale = bondScale(before);
    const afterScale = bondScale(after);
    const bonded = new Set(
      graph.bonds.map(({ atoms }) => [...atoms].sort((a, b) => a - b).join(',')),
    );
    const clearance = (coords: number[][]) => {
      let minimum = Infinity;
      for (let i = 0; i < coords.length; i++) {
        for (let j = 0; j < i; j++) {
          if (!bonded.has(`${j},${i}`)) minimum = Math.min(minimum, distance(coords, i, j));
        }
      }
      return minimum / bondScale(coords);
    };
    // Nonbonded atoms almost coincide in the sampled pose. The corrected
    // drawing must give every pair real clearance, not just move a label.
    expect(clearance(before)).toBeLessThan(0.2);
    expect(clearance(after)).toBeGreaterThan(0.6);
    expect(distanceError(before, after, beforeScale / afterScale)).toBeLessThan(0.12);
    const crystal = mol.getCoords();
    expect(distanceError(crystal, after, bondScale(crystal) / afterScale)).toBeLessThan(
      distanceError(crystal, before, bondScale(crystal) / beforeScale),
    );
    // Internal ring distances and all bond lengths must survive the repair.
    const preservedPairs = graph.bonds.map(({ atoms: [a, b] }) => [a, b]);
    for (const ring of graph.extensions.find((e) => e.name === 'rdkitRepresentation')!.atomRings!) {
      for (let i = 0; i < ring.length; i++) {
        for (let j = 0; j < i; j++) preservedPairs.push([ring[i], ring[j]]);
      }
    }
    for (const [a, b] of preservedPairs) {
      expect(distance(after, a, b) / afterScale).toBeCloseTo(
        distance(before, a, b) / beforeScale,
        5,
      );
    }
    expect(mol.getJSON()).toEqual(original);
  });

  it('leaves an already clear 3PTB crystallographic depiction unchanged', () => {
    const input = readFileSync(new URL('./data/3ptb_ligand.mol', import.meta.url), 'utf8');
    using mol = rdkit.getMol(input, { throwOnError: true });
    const original = mol.getSVGWithDrawCoords({
      biasTo3D: { weight: 0.4, repairCollisions: false },
    });
    expect(mol.getSVGWithDrawCoords({ biasTo3D: { weight: 0.4 } })).toEqual(original);
  });

  it.each(['1fap'])('clears nonbonded atom clashes in %s without deforming its rings', (id) => {
    const input = readFileSync(new URL(`./data/${id}_ligand.mol`, import.meta.url), 'utf8');
    using mol = rdkit.getMol(input, { throwOnError: true });
    const original = mol.getJSON();
    const graph = original.molecules[0];
    const before = mol.getSVGWithDrawCoords({
      biasTo3D: { weight: 0.4, repairCollisions: false },
    }).drawCoords;
    const after = mol.getSVGWithDrawCoords({ biasTo3D: { weight: 0.4 } }).drawCoords;
    const distance = (coords: number[][], a: number, b: number) =>
      Math.hypot(...coords[a].map((v, axis) => v - coords[b][axis]));
    const scale = (coords: number[][]) =>
      graph.bonds.map(({ atoms: [a, b] }) => distance(coords, a, b)).sort((a, b) => a - b)[
        Math.floor(graph.bonds.length / 2)
      ];
    const bonded = new Set(
      graph.bonds.map(({ atoms }) => [...atoms].sort((a, b) => a - b).join(',')),
    );
    const clashes = (coords: number[][]) => {
      let count = 0;
      const bond = scale(coords);
      for (let i = 0; i < coords.length; i++)
        for (let j = 0; j < i; j++) {
          if (bonded.has(`${j},${i}`)) continue;
          const radius = (atom: number) =>
            (graph.atoms[atom].z ?? original.defaults.atom.z) === 6 ? 1 : 1.3;
          // RDKit's native clearance accounts for the larger heteroatom glyphs.
          if (distance(coords, i, j) / bond < (0.7 / 1.5) * Math.sqrt(radius(i) * radius(j)) - 1e-6)
            count++;
        }
      return count;
    };
    expect(clashes(before)).toBeGreaterThan(0);
    expect(clashes(after)).toBe(0);
    expect(distanceError(before, after, scale(before) / scale(after))).toBeLessThan(0.15);
    const preserved = graph.bonds.map(({ atoms: [a, b] }) => [a, b]);
    for (const ring of graph.extensions.find((e) => e.name === 'rdkitRepresentation')!.atomRings!)
      for (let i = 0; i < ring.length; i++)
        for (let j = 0; j < i; j++) preserved.push([ring[i], ring[j]]);
    for (const [a, b] of preserved)
      expect(distance(after, a, b) / scale(after)).toBeCloseTo(
        distance(before, a, b) / scale(before),
        5,
      );
    expect(mol.getJSON()).toEqual(original);
  });

  it.each(['1a6m', '1jff', '1rv1', '3uon'])(
    'clears unresolved ring or branch clashes in %s while retaining crystal-distance agreement',
    (id) => {
      using mol = rdkit.getMol(
        readFileSync(new URL(`./data/${id}_ligand.mol`, import.meta.url), 'utf8'),
        { throwOnError: true },
      );
      const original = mol.getJSON();
      const before = mol.getSVGWithDrawCoords({
        biasTo3D: { weight: 0.4, repairCollisions: false },
      }).drawCoords;
      const repaired = mol.getSVGWithDrawCoords({ biasTo3D: { weight: 0.4 } });
      const a = drawingGeometry(before, original),
        b = drawingGeometry(repaired.drawCoords, original);
      expect(a.clashes + a.crossings.length).toBeGreaterThan(0);
      expect(b.clashes).toBe(0);
      expect(b.crossings).toHaveLength(0);
      expect(Math.min(...b.lengths)).toBeGreaterThan(0.5);
      expect(Math.max(...b.lengths)).toBeLessThan(1.6);
      // Re-embedding a crowded ring can change its 2D shape substantially. The
      // relevant scientific constraint is agreement with the deposited pose.
      const crystal = mol.getCoords(),
        scale = drawingGeometry(crystal, original).scale;
      const unbiased = mol.getSVGWithDrawCoords({
        forceCoords: true,
      }).drawCoords;
      // Keep at least the pose agreement of a conventional depiction, allowing
      // two percentage points of normalized distance error to clear crossings.
      expect(distanceError(crystal, repaired.drawCoords, scale / b.scale)).toBeLessThan(
        distanceError(crystal, unbiased, scale / drawingGeometry(unbiased, original).scale) + 0.02,
      );
      expect(mol.getSVGWithDrawCoords({ biasTo3D: { weight: 0.4 } })).toEqual(repaired);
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
      width: 620,
      height: 350,
      clearBackground: false,
      biasTo3D: { weight: 0.4 },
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
      biasTo3D: { weight: 0.4 },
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
    for (const biasTo3D of [true, { weight: 0.4 }]) {
      mol.getSVG({ biasTo3D });
      const { drawCoords } = mol.getSVGWithDrawCoords({ biasTo3D });
      expect(mol.getSmiles()).toBe(identity);
      expect(mol.getJSON().molecules[0].conformers).toEqual(conformers);

      const [left, start, end, right] = mol.getSubstructMatch('C/C=C/C').atoms;
      const [ax, ay] = drawCoords[start];
      const [bx, by] = drawCoords[end];
      const side = ([x, y]: number[]) => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
      // The alkene's carbon substituents must lie on opposite sides of C=C.
      expect(side(drawCoords[left]) * side(drawCoords[right])).toBeLessThan(0);
    }
  });

  it('tunes agreement with a folded crystal pose reproducibly and independently of orientation', () => {
    using mol = rdkit.getMol(ligand3D, { throwOnError: true });
    const spread = mol.getSVGWithDrawCoords({ biasTo3D: { weight: 0 } });
    const balanced = mol.getSVGWithDrawCoords({ biasTo3D: { weight: 0.4 } });
    const distanceOnly = mol.getSVGWithDrawCoords({ biasTo3D: { weight: 1 } });
    const bonds = mol.getJSON().molecules[0].bonds;
    const bondLength = (coords: number[][]) => {
      const lengths = bonds
        .map(({ atoms: [a, b] }) =>
          Math.hypot(...coords[a].map((value, axis) => value - coords[b][axis])),
        )
        .sort((a, b) => a - b);
      return lengths[Math.floor(lengths.length / 2)];
    };
    const error = ({ drawCoords }: typeof balanced) =>
      distanceError(
        mol.getCoords(),
        drawCoords,
        bondLength(mol.getCoords()) / bondLength(drawCoords),
      );
    // Match the bond scale. Fitting all-pair distances instead can hide an overly
    // extended molecule by shrinking the entire drawing, including its bonds.
    expect(error(balanced)).toBeLessThan(0.9 * error(spread));
    expect(error(distanceOnly)).toBeLessThan(error(spread));

    // Other stochastic draws must not affect this molecule's fixed-seed layout.
    mol.getSVG({ biasTo3D: { weight: 0.7, seed: 73 } });
    expect(mol.getSVGWithDrawCoords({ biasTo3D: { weight: 0.4 } })).toEqual(balanced);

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
        balanced.drawCoords,
        rotated.getSVGWithDrawCoords({ biasTo3D: { weight: 0.4 } }).drawCoords,
      ),
    ).toBeLessThan(1e-6);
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
    const reference = referenceMol.getSVGWithDrawCoords({ biasTo3D: { weight: 0.4 } });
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
    const drawing = movedHydrogens.getSVGWithDrawCoords({ biasTo3D: { weight: 0.4 } });
    expect(drawing.drawCoords).toHaveLength(mol.numAtoms);
    expect(drawing.drawCoords).toEqual(reference.drawCoords);
  });

  it('rejects a requested 3D bias when no 3D conformation exists', () => {
    using mol = rdkit.getMol('CCO', { throwOnError: true });
    for (const has2D of [false, true]) {
      if (has2D) mol.setNewCoords();
      for (const biasTo3D of [true, { weight: 0.4 }]) {
        expect(() => mol.getSVG({ biasTo3D })).toThrow(/3D/);
        expect(() => mol.getSVGWithDrawCoords({ biasTo3D })).toThrow(/3D/);
      }
    }
  });

  it('rejects weights outside the physical tradeoff and invalid sampling controls', () => {
    using mol = rdkit.getMol(ligand3D, { throwOnError: true });
    const invalid: RDKit3DDepictionBias[] = [
      { weight: -0.1 },
      { weight: 1.1 },
      { weight: NaN },
      { weight: 0.4, samples: 0 },
      { weight: 0.4, seed: 0 },
      { weight: 0.4, flipsPerSample: -1 },
    ];
    for (const biasTo3D of invalid) {
      expect(() => mol.getSVG({ biasTo3D })).toThrow(/biasTo3D\./);
    }
  });
});
