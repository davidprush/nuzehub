/**
 * 1.2.14: the globe is centred in the free band between the top bar and the Day panel, not in the whole window
 * (the panel used to push the visual centre down). x keeps the 28 px shift that centres it right of the 56 px rail.
 * globe.gl's globeOffset moves the globe by [x, y] px from the canvas centre (positive y = down).
 */
export const GLOBE_X_OFFSET = 28;

export function globeCentreOffset({ height, headerBottom, panelTop }: { height: number; headerBottom: number; panelTop: number | null }): [number, number] {
  // Without the Day panel (other views, phones) the band ends above the 44 px market tape.
  const bottom = panelTop !== null && panelTop > headerBottom + 100 ? panelTop : height - 44;
  const centre = (headerBottom + bottom) / 2;
  return [GLOBE_X_OFFSET, Math.round(centre - height / 2)];
}
