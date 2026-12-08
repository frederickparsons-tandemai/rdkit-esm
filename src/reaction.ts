import type { JSReaction, RDKitModule, MolList } from './types/rdkit-minimalib-typings';
import type { RDKitReactionOperation, RDKitRxnDrawOptions } from './types/rdkit-esm.typings';
import { runReported } from './logger.ts';
import { Mol } from './mol.ts';
import {
  fromMolArraytoMolList,
  fromStringArraytoMolList,
  isMolArray,
  MolArray,
} from './mol-array.ts';

/**
 * A wrapper around RDKit's JSReaction object providing a typed, camelCase API.
 *
 * @remarks
 * Reaction instances are created via {@link RDKit.getRxn}, not directly by consumers.
 *
 * Implements `Disposable` for use with the `using` keyword:
 * ```ts
 * using rxn = rdkit.getRxn('[CH3:1][OH:2]>>[CH2:1]=[OH0:2]')!;
 * const products = rxn.runReactants(['CO']);
 * ```
 */
export class Reaction implements Disposable {
  protected _jsReaction: JSReaction | null;
  protected module: RDKitModule;
  /** The input the reaction was created from, reported when an operation fails */
  protected input: string;

  constructor(jsReaction: JSReaction, module: RDKitModule, input = '') {
    this._jsReaction = jsReaction;
    this.module = module;
    this.input = input;
  }

  /**
   * The underlying JSReaction object for direct access to the raw API.
   * @throws If the reaction has been deleted.
   */
  get jsReaction(): JSReaction {
    if (!this._jsReaction) {
      throw new Error('Reaction has been deleted');
    }
    return this._jsReaction;
  }

  /**
   * Runs the reaction on a set of reactants.
   *
   * Returns an array of product sets. Each product set is an array of `Mol`
   * instances corresponding to one match between the reactants and the
   * reaction definition.
   *
   * **WARNING:** The caller is responsible for deleting each returned `Mol`
   * (via `.delete()` or `using`) to avoid memory leaks.
   *
   * @param reactants - An array of Mol instances or molecule strings
   *   (SMILES, MolBlocks, etc.)
   * @param maxProducts - Maximum number of product sets to return (default: 1000)
   * @returns An array of product sets, where each set is an array of Mol instances
   */
  runReactants(reactants: Mol[] | string[], maxProducts = 1000): MolArray[] {
    let molList: MolList;

    if (isMolArray(reactants)) {
      molList = fromMolArraytoMolList(reactants, this.module);
    } else {
      molList = fromStringArraytoMolList(reactants, this.module);
    }

    const products = this.jsReaction.run_reactants(molList, maxProducts);

    molList.delete();

    const result = [];
    for (let i = 0; i < products.size(); i++) {
      const productSet = products.get(i);
      if (!productSet) continue;
      const mols = new MolArray();
      productSet.reset();
      while (!productSet.at_end()) {
        const jsMol = productSet.next();
        if (!jsMol) break;
        mols.push(new Mol(jsMol, this.module));
      }
      productSet.delete();
      result.push(mols);
    }
    products.delete();

    return result;
  }

  // -- SVG --

  /**
   * Returns an SVG depiction of the reaction
   *
   * @param options - Drawing options including highlighting.
   *   When omitted, uses RDKit defaults.
   * @returns The SVG, or null on failure (e.g. invalid options).
   *   Pass `{ throwOnError: true }` to throw a {@link RDKitOperationError} instead.
   */
  getSVG(): string | null;
  getSVG(options: Partial<RDKitRxnDrawOptions> & { throwOnError: true }): string;
  getSVG(options?: Partial<RDKitRxnDrawOptions>): string | null;
  getSVG(options?: Partial<RDKitRxnDrawOptions>): string | null {
    const { throwOnError = false, ...details } = options ?? {};
    const hasDetails = Object.keys(details).length > 0;
    return this.runReporting(
      'getSVG',
      throwOnError,
      (rxn) => (hasDetails ? rxn.get_svg_with_highlights(JSON.stringify(details)) : rxn.get_svg()),
      (result) => result.startsWith('<'),
    );
  }

  // -- Canvas drawing --

  /**
   * Draws the reaction to an HTML5 canvas with highlighting options
   * @param canvas - Target canvas element
   * @param options - Drawing options including highlighting
   * @returns `true` once drawn, or `false` on failure (e.g. invalid options), in which case
   *   nothing is drawn. Pass `{ throwOnError: true }` to throw a {@link RDKitOperationError} instead.
   */
  drawToCanvas(canvas: HTMLCanvasElement, options?: Partial<RDKitRxnDrawOptions>): boolean {
    const { throwOnError = false, ...details } = options ?? {};
    const hasDetails = Object.keys(details).length > 0;
    const raw = this.runReporting(
      'drawToCanvas',
      throwOnError,
      (rxn) =>
        hasDetails
          ? rxn.draw_to_canvas_with_highlights(canvas, JSON.stringify(details))
          : rxn.draw_to_canvas(canvas, -1, -1),
      (result) => result === '',
    );
    return raw !== null;
  }

  /** Runs a WASM call that can fail and reports failures through the logger. */
  private runReporting(
    operation: RDKitReactionOperation,
    throwOnError: boolean,
    call: (rxn: JSReaction) => string,
    succeeded: (result: string) => boolean,
  ): string | null {
    const rxn = this.jsReaction;
    return runReported(
      this.module,
      operation,
      throwOnError,
      () => call(rxn),
      succeeded,
      () => this.input,
    );
  }

  // -- Lifecycle --

  /**
   * Deletes the underlying C++ reaction object from memory.
   *
   * @see {@link https://emscripten.org/docs/porting/connecting_cpp_and_javascript/embind.html#memory-management | Emscripten docs}
   */
  delete(): void {
    this._jsReaction?.delete();
    this._jsReaction = null;
  }

  /** Disposable support — allows use with the `using` keyword */
  [Symbol.dispose](): void {
    this.delete();
  }
}
