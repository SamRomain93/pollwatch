type CycleStatus = {
  approval: 'approved' | 'pending' | 'declined' | null
  credential: 'issued' | 'pending' | 'revoked' | null
}

/** Placement is not a certification of approval, credential or training. */
export function eligibleForPlacement(confirmedEligibility: boolean, cycle?: CycleStatus) {
  return confirmedEligibility === true && cycle?.approval !== 'declined' && cycle?.credential !== 'revoked'
}