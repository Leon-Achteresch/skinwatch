import { Link2, LogIn, Unplug } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { EnterForm } from './EnterForm'
import { LOGIN } from './LoginScreen'
import { PairingPage } from './PairingPage'

const CODE = {
  title: 'Koppel dieses Gerät',
  text: 'Scanne den QR-Code aus Skinwatch am Computer mit der Kamera. Oder füg den Link hier ein.',
}
const OPENED_LINK = { title: 'Dieses Gerät verbinden?', text: 'Danach siehst du hier deine Listen und Preise.' }
const LOST = {
  title: 'Melde dieses Gerät neu an',
  text: 'Dein Server kennt dieses Gerät nicht mehr. Deine Listen sind dort noch da.',
}

export function ConnectScreen({ link = '', lost = false, onConnected, children }: {
  link?: string
  lost?: boolean
  onConnected?: () => void
  children?: ReactNode
}) {
  const [withCode, setWithCode] = useState(link !== '')
  const { title, text } = lost ? LOST : !withCode ? LOGIN : link ? OPENED_LINK : CODE
  return (
    <PairingPage icon={lost ? <Unplug /> : withCode ? <Link2 /> : <LogIn />} title={title} text={text}>
      <EnterForm link={link} withCode={withCode} onSwitch={() => setWithCode(!withCode)} onConnected={onConnected} />
      {children}
    </PairingPage>
  )
}
