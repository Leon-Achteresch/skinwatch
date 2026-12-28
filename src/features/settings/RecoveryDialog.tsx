import { useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Download } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Rise } from '@/components/ui/Motion'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { usePlatform } from '@/lib/platform'
import { isAbout, PasswordField, SecretForm, useSecret } from './secrets'

export const RecoveryDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => (
  <Dialog open={open} onClose={onClose} label="Wiederherstellungscode" className="w-[420px]">
    <DialogHeader title="Wiederherstellungscode" onClose={onClose} />
    <Recovery onClose={onClose} />
  </Dialog>
)

function Recovery({ onClose }: { onClose: () => void }) {
  const client = useQueryClient()
  const [password, setPassword] = useState('')
  const [code, setCode] = useState<string | null>(null)
  const create = useSecret('create_recovery_code', (created) => {
    setCode(created.code)
    void client.invalidateQueries({ queryKey: ['account'] })
  })
  if (code) return <Code code={code} onClose={onClose} />
  return (
    <SecretForm request={create} ready={!!password} action="Code erstellen" onSubmit={() => create.mutate({ password })} onClose={onClose}>
      <p className="text-soft">Mit dem Code setzt du dein Passwort neu, wenn du es vergessen hast. Ein älterer Code gilt danach nicht mehr.</p>
      <PasswordField
        label="Dein Passwort"
        aria-invalid={isAbout(create.error, 'invalid_login')}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
    </SecretForm>
  )
}

function Code({ code, onClose }: { code: string; onClose: () => void }) {
  const { native } = usePlatform()
  const toast = useToast()
  const [copied, setCopied] = useState(false)
  const copy = () =>
    navigator.clipboard.writeText(code).then(
      () => setCopied(true),
      () => toast({ tone: 'error', text: 'Nicht kopiert. Schreib den Code ab.' }),
    )
  return (
    <div className="space-y-4 p-4">
      <p role="status" className="text-soft">
        Wir zeigen ihn nur einmal. Heb ihn gut auf, am besten in deinem Passwort-Manager.
      </p>
      <div className="grid grid-cols-4 gap-2 select-text max-md:grid-cols-2">
        {code.split('-').map((part, index) => (
          <Rise key={part} index={index * 3} className="border-line bg-canvas rounded-xl border py-3.5 text-center font-mono text-lg font-semibold tracking-widest">
            {part}
          </Rise>
        ))}
      </div>
      <div className="flex gap-2 max-md:flex-col">
        <Button autoFocus className="md:flex-1" onClick={() => void copy()}>
          {copied ? <Check className="text-accent size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          {copied ? 'Kopiert' : 'Kopieren'}
        </Button>
        {!native && (
          <Button className="md:flex-1" onClick={() => saveAsFile(code)}>
            <Download className="size-3.5" aria-hidden />
            Als Datei speichern
          </Button>
        )}
      </div>
      <div className="flex justify-end max-md:flex-col">
        <Button variant="primary" onClick={onClose}>
          Fertig
        </Button>
      </div>
    </div>
  )
}

function saveAsFile(code: string) {
  const text = `Dein Wiederherstellungscode für Skinwatch\n\n${code}\n\nPasswort vergessen? Tippe beim Anmelden auf „Passwort vergessen“ und gib diesen Code ein.\nEr gilt einmal. Gib ihn niemandem.\n`
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'skinwatch-wiederherstellungscode.txt'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
