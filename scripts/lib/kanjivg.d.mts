/** One SVG `d` attribute as a dense run of points. */
export function flattenPath(d: string): [number, number][];
export function readKanjiVG(xml: string, wanted?: ReadonlySet<string>): Map<string, [number, number][][]>;
