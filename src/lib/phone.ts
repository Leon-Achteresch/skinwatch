export interface PhoneDevice {
  id: string
  name: string
  createdAt: number
  lastSeenAt: number
  current?: boolean
}

export interface PhoneStatus {
  enabled: boolean
  url: string | null
  devices: PhoneDevice[]
}

export interface PhonePairing {
  url: string
  qrSvg: string
  expiresAt: number
}
