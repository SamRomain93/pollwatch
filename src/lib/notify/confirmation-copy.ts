import type { PublicBrand } from '@/lib/brand/profile'

export function confirmationOnTheWay(brand: Pick<PublicBrand, 'name' | 'email'>): string {
  return `${brand.name} saved your registration, but we could not confirm email delivery. If your link has not arrived in an hour, email ${brand.email}.`
}
