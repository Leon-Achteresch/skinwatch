import { Boxes, FileDown, IdCard, KeyRound, LockKeyhole, type LucideIcon, ShieldCheck, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { usePlatform } from '@/lib/platform'
import { belongsToOwner, useAccount, useAppState, useCommand } from '@/lib/queries'
import { DeleteDialog } from './DeleteDialog'
import { Group, Row } from './Row'

export function Data() {
  const state = useAppState().data
  const isOwner = belongsToOwner(state)
  const selfService = useAccount().data?.selfService
  const [deleting, setDeleting] = useState(false)
  return (
    <>
      <Group title="Was wo liegt">
        <dl className="divide-line divide-y">
          <Fact icon={Boxes} what="Inventar, Listen und Preise" where={`Nur auf ${isOwner ? 'deinem Server' : 'dem Skinwatch-Server'} und deinen Geräten`} />
          {isOwner && <Fact icon={KeyRound} what="API-Schlüssel" where="Nur auf deinem Server" />}
          <Fact icon={IdCard} what="Steam" where="Nur SteamID, Name und Bild" />
          <Fact icon={ShieldCheck} what="Steam-Passwort" where="Sieht die App nie" />
          <Fact icon={LockKeyhole} what="Dein Passwort für Skinwatch" where="Speichert die App nie" />
        </dl>
      </Group>
      <Group title="Deine Daten" index={1}>
        <ExportRow />
        {state && !isOwner && selfService !== undefined && (
          <Row
            icon={Trash2}
            label="Konto löschen"
            hint={selfService ? 'Mit allem, was dazugehört' : 'Schreib dafür dem Betreiber. Seine Adresse steht im Impressum.'}
          >
            {selfService && (
              <Button variant="danger" onClick={() => setDeleting(true)}>
                Löschen
              </Button>
            )}
          </Row>
        )}
      </Group>
      <DeleteDialog open={deleting} onClose={() => setDeleting(false)} />
    </>
  )
}

function ExportRow() {
  const download = useCommand('export_account')
  const toast = useToast()
  const { device } = usePlatform()
  const save = () =>
    download.mutate(undefined, {
      onSuccess: () => device !== 'ios' && toast({ tone: 'info', text: 'Die Datei liegt in deinen Downloads' }),
      onError: (error) => toast({ tone: 'error', text: `Nicht exportiert: ${errorMessage(error)}` }),
    })
  return (
    <Row icon={FileDown} label="Daten exportieren" hint="Alles aus deinem Konto in einer Datei (JSON)">
      <Button busy={download.isPending} onClick={save}>
        Exportieren
      </Button>
    </Row>
  )
}

const Fact = ({ icon: Icon, what, where }: { icon: LucideIcon; what: string; where: string }) => (
  <div className="flex min-h-11 items-center justify-between gap-4 px-4 py-2">
    <dt className="flex max-w-1/2 shrink-0 items-center gap-2.5 text-balance">
      <Icon className="text-dim size-4 shrink-0" aria-hidden />
      {what}
    </dt>
    <dd className="text-soft text-right text-balance">{where}</dd>
  </div>
)
