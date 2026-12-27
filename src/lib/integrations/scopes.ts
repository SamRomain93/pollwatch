export const scopeLabels = {
  'elections:read': 'Active elections',
  'sites:read': 'Polling sites',
  'coverage:read': 'Election-wide coverage totals',
} as const

export type Scope = keyof typeof scopeLabels
export const scopes = Object.keys(scopeLabels) as Scope[]
