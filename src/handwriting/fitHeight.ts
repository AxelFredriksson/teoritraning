/**
 * Height for the handwriting pad: from its top (in document coordinates, so scrolling does not
 * change it) down to the bottom of the viewport, leaving `reserve` px for the button row below.
 */
export function fitHeight(topInDocument: number, viewportHeight: number, reserve = 88, min = 420): number {
  return Math.max(min, Math.round(viewportHeight - topInDocument - reserve))
}
