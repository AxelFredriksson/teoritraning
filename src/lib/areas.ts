/**
 * A concept's `lecture` is the area it is practised under. Area 0 is "Begrepp": the course's pure terms
 * (faktakunskaper), kept apart from the lectures' formulas, derivations and theory questions.
 */
export const BEGREPP_AREA = 0

/** Chip label: "Begrepp" or "F4". */
export function areaShort(lecture: number): string {
  return lecture === BEGREPP_AREA ? 'Begrepp' : `F${lecture}`
}

/** Heading: "Begrepp" or "Föreläsning 4". */
export function areaLong(lecture: number): string {
  return lecture === BEGREPP_AREA ? 'Begrepp' : `Föreläsning ${lecture}`
}
