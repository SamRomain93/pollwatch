'use client'

import { createContext, useContext, type ReactNode } from 'react'

import { DEFAULT_BRAND, type PublicBrand } from './profile'

type Contact = Pick<PublicBrand, 'email' | 'phone'>
const BrandContact = createContext<Contact>({ email: DEFAULT_BRAND.email, phone: DEFAULT_BRAND.phone })

export function BrandContactProvider({ email, phone, children }: Contact & { children: ReactNode }) {
  return <BrandContact.Provider value={{ email, phone }}>{children}</BrandContact.Provider>
}

export const useBrandContact = () => useContext(BrandContact)
