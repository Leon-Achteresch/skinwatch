import { Link2, Unplug } from 'lucide-react'
import { ConnectForm } from './ConnectForm'
import { PairingPage } from './PairingPage'

export function ConnectScreen({ link, lost, onConnected }: { link: string; lost: boolean; onConnected: () => void }) {
  return (
    <PairingPage
      icon={lost ? <Unplug /> : <Link2 />}
      title={lost ? 'Verbinde dieses Gerät neu' : link ? 'Dieses Gerät verbinden?' : 'Verbinde Skinwatch mit deinem Server'}
      text={
        lost
          ? 'Dein Server kennt dieses Gerät nicht mehr. Deine Listen sind dort noch da.'
          : link
            ? 'Danach siehst du hier deine Listen und Preise.'
            : 'Scanne den QR-Code aus Skinwatch am Computer mit der Kamera. Oder füg den Link hier ein.'
      }
    >
      <ConnectForm initialLink={link} onConnected={onConnected} />
    </PairingPage>
  )
}
