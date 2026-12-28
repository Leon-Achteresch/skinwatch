import type { Profile } from '@/bindings/Profile'
import type { SteamAccount } from '@/bindings/SteamAccount'
import { useAccount, useAppState, useProfile } from '@/lib/queries'

export interface Me {
  name: string
  picture: string | null
  isSkin: boolean
  email: string | null
  profile: Profile | undefined
}

export const nameOf = (profile: Pick<Profile, 'name'> | undefined, steam: SteamAccount | null | undefined, email: string | null | undefined) =>
  profile?.name || steam?.name || email?.split('@')[0] || 'Du'

export function pictureOf(profile: Pick<Profile, 'picture' | 'photo' | 'favorite'> | undefined, steam: SteamAccount | null | undefined) {
  if (profile?.picture === 'photo') return profile.photo
  if (profile?.picture === 'skin') return profile.favorite?.imageUrl ?? null
  return profile?.picture === 'initials' ? null : (steam?.avatarUrl ?? null)
}

export function useMe(): Me {
  const profile = useProfile().data
  const steam = useAppState().data?.account
  const email = useAccount().data?.email ?? null
  return {
    name: nameOf(profile, steam, email),
    picture: pictureOf(profile, steam),
    isSkin: profile?.picture === 'skin',
    email,
    profile,
  }
}
