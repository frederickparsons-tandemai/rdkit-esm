import { describe, it, expectTypeOf } from 'vitest';
import {
  Mol,
  Reaction,
  type RDKitSubstructMatch,
  type RDKitConformers,
  type RDKitForceFieldEnergyResult,
  type RDKitMinimization,
  type RDKitSVGWithDrawCoords,
} from '../src';

describe('Mol type definitions', () => {
  it('has parameter safety for getSVG and returnDrawCoords', () => {
    expectTypeOf({ returnDrawCoords: true }).not.toExtend<Parameters<Mol['getSVG']>[0]>();
    expectTypeOf({ returnDrawCoords: false }).not.toExtend<Parameters<Mol['getSVG']>[0]>();
    expectTypeOf({ returnDrawCoords: undefined }).not.toExtend<Parameters<Mol['getSVG']>[0]>();
    expectTypeOf({ width: 200 }).toExtend<Parameters<Mol['getSVG']>[0]>();
    expectTypeOf({ returnDrawCoords: true }).not.toExtend<
      Parameters<Mol['getSVGWithDrawCoords']>[0]
    >();
    expectTypeOf({ width: 200 }).toExtend<Parameters<Mol['getSVGWithDrawCoords']>[0]>();
    expectTypeOf({ biasTo3D: true }).toExtend<Parameters<Mol['getSVGWithDrawCoords']>[0]>();
    expectTypeOf({ biasTo3D: { weight: 0.4 } }).not.toExtend<Parameters<Mol['getSVG']>[0]>();
    expectTypeOf({ biasTo3D: true }).toExtend<Parameters<Mol['drawToCanvas']>[1]>();
  });

  it('rejects options that biasTo3D overrides, for SVG and canvas alike', () => {
    type SVGOptions = Parameters<Mol['getSVG']>[0];
    type CanvasOptions = Parameters<Mol['drawToCanvas']>[1];
    expectTypeOf({ biasTo3D: true, forceCoords: true }).not.toExtend<SVGOptions>();
    expectTypeOf({ biasTo3D: true, useMolBlockWedging: true }).not.toExtend<SVGOptions>();
    expectTypeOf({ biasTo3D: true, forceCoords: true }).not.toExtend<CanvasOptions>();
    expectTypeOf({ biasTo3D: false as const, forceCoords: true }).toExtend<SVGOptions>();
    expectTypeOf({ forceCoords: true, useMolBlockWedging: true }).toExtend<SVGOptions>();
    // A non-literal flag may be true, so the overridden options are rejected too.
    expectTypeOf({ biasTo3D: true as boolean }).toExtend<SVGOptions>();
    expectTypeOf({ biasTo3D: true as boolean, forceCoords: true }).not.toExtend<SVGOptions>();
  });

  it('drawing methods return null or false on failure unless throwOnError is set', () => {
    const mol = {} as Mol;
    const canvas = {} as HTMLCanvasElement;
    expectTypeOf(mol.getSVG()).toEqualTypeOf<string | null>();
    expectTypeOf(mol.getSVG({ width: 200 })).toEqualTypeOf<string | null>();
    expectTypeOf(mol.getSVG({ throwOnError: true })).toEqualTypeOf<string>();
    expectTypeOf(mol.getSVGWithDrawCoords()).toEqualTypeOf<RDKitSVGWithDrawCoords | null>();
    expectTypeOf(
      mol.getSVGWithDrawCoords({ biasTo3D: true, throwOnError: true }),
    ).toEqualTypeOf<RDKitSVGWithDrawCoords>();
    expectTypeOf(mol.drawToCanvas(canvas)).toEqualTypeOf<boolean>();
  });

  it('generateAlignedCoords returns null on failure unless throwOnError is set', () => {
    const mol = {} as Mol;
    expectTypeOf(mol.generateAlignedCoords(mol)).toEqualTypeOf<RDKitSubstructMatch | null>();
    expectTypeOf(
      mol.generateAlignedCoords(mol, { throwOnError: true }),
    ).toEqualTypeOf<RDKitSubstructMatch>();
  });

  it('Reaction drawing returns null or false on failure unless throwOnError is set', () => {
    const rxn = {} as Reaction;
    expectTypeOf(rxn.getSVG()).toEqualTypeOf<string | null>();
    expectTypeOf(rxn.getSVG({ throwOnError: true })).toEqualTypeOf<string>();
    expectTypeOf(rxn.drawToCanvas({} as HTMLCanvasElement)).toEqualTypeOf<boolean>();
  });

  it('generateAlignedCoords accepts both atomMap shapes, without automatic-matching options', () => {
    type AlignOptions = Parameters<Mol['generateAlignedCoords']>[1];
    expectTypeOf({ atomMap: [2, 0, 1] }).toExtend<AlignOptions>();
    expectTypeOf({ atomMap: [[0, 2]] as [number, number][] }).toExtend<AlignOptions>();
    expectTypeOf({ atomMap: [2, 0, 1], useCoordGen: true }).toExtend<AlignOptions>();
    expectTypeOf({ atomMap: [2, 0, 1], referenceSmarts: 'CC' }).not.toExtend<AlignOptions>();
    expectTypeOf({ atomMap: [2, 0, 1], allowRGroups: false }).not.toExtend<AlignOptions>();
    expectTypeOf({ referenceSmarts: 'CC', allowRGroups: true }).toExtend<AlignOptions>();
  });

  it('force-field methods return non-null results with throwOnError: true', () => {
    const mol = {} as Mol;
    expectTypeOf(mol.getForceFieldEnergy()).toEqualTypeOf<RDKitForceFieldEnergyResult | null>();
    expectTypeOf(
      mol.getForceFieldEnergy({ throwOnError: true }),
    ).toEqualTypeOf<RDKitForceFieldEnergyResult>();
    expectTypeOf(mol.minimize()).toEqualTypeOf<RDKitMinimization | null>();
    expectTypeOf(mol.minimize({ throwOnError: true })).toEqualTypeOf<RDKitMinimization>();
    expectTypeOf(mol.generateConformers()).toEqualTypeOf<RDKitConformers | null>();
    expectTypeOf(mol.generateConformers({ throwOnError: true })).toEqualTypeOf<RDKitConformers>();
  });

  it('minimize coordinates have the same shape as getCoords', () => {
    expectTypeOf<RDKitMinimization['frames'][number]['coords']>().toEqualTypeOf<
      ReturnType<Mol['getCoords']>
    >();
  });

  it('getSubstructMatches is callable with and without options', () => {
    const mol = {} as Mol;
    expectTypeOf(mol.getSubstructMatches).toBeCallableWith('');
    expectTypeOf(mol.getSubstructMatches).toBeCallableWith('', { uniquify: true });
  });
});
