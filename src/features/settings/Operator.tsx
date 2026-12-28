import { TriangleAlert } from 'lucide-react'
import { type ComponentProps, useId, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Reveal } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage, type Legal, type LegalPage } from '@/lib/api'
import { useCommand, useLegal } from '@/lib/queries'
import { Loaded } from './Loaded'
import { Group } from './Row'

const LONGEST_TEXT = 4_000

export const Operator = () => <Loaded query={useLegal()}>{(legal) => <LegalForm saved={legal} />}</Loaded>

function LegalForm({ saved }: { saved: Legal }) {
  const save = useCommand('save_legal')
  const toast = useToast()
  const [draft, setDraft] = useState(saved)
  const changed = draft.operator !== saved.operator || draft.hosting !== saved.hosting
  const submit = () =>
    save.mutate(
      { legal: { operator: draft.operator.trim(), hosting: draft.hosting.trim() } },
      {
        onSuccess: (stored) => {
          setDraft(stored)
          toast({ tone: 'info', text: 'Gespeichert' })
        },
        onError: (error) => toast({ tone: 'error', text: `Nicht gespeichert: ${errorMessage(error)}` }),
      },
    )
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <Reveal show={!saved.operator || !saved.hosting}>
        <p className="border-warn/30 bg-warn/10 text-warn mb-6 flex items-center gap-3 rounded-2xl border px-4 py-3">
          <TriangleAlert className="size-4.5 shrink-0" aria-hidden />
          Hier fehlt noch etwas. Können auch andere deine Seite öffnen, müssen beide Angaben drinstehen.
        </p>
      </Reveal>
      <Group>
        <Paper
          label="Impressum"
          page="impressum"
          rows={5}
          hint="Dein Name, deine Anschrift und eine E-Mail. Das kann jeder lesen."
          placeholder={'Vorname Nachname\nStraße 1\n12345 Ort\nE-Mail'}
          value={draft.operator}
          onChange={(event) => setDraft({ ...draft, operator: event.target.value })}
        />
        <Paper
          label="Hosting"
          page="datenschutz"
          rows={3}
          hint="Die Firma, bei der dein Server steht. Sie steht dann in der Datenschutzerklärung."
          placeholder={'Name der Firma\nStraße 1\n12345 Ort'}
          value={draft.hosting}
          onChange={(event) => setDraft({ ...draft, hosting: event.target.value })}
        />
        <div className="flex justify-end px-4 py-3 max-md:flex-col">
          <Button type="submit" variant="primary" busy={save.isPending} disabled={!changed}>
            Speichern
          </Button>
        </div>
      </Group>
    </form>
  )
}

function Paper({ label, page, hint, ...props }: ComponentProps<'textarea'> & { label: string; page: LegalPage; hint: string }) {
  const id = useId()
  const open = useCommand('open_page')
  const toast = useToast()
  return (
    <div className="p-4">
      <div className="mb-2 flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <label htmlFor={id} className="font-medium">
            {label}
          </label>
          <p id={`${id}-hint`} className="text-dim text-xs">
            {hint}
          </p>
        </div>
        <Button
          aria-label={page === 'impressum' ? 'Impressum ansehen' : 'Datenschutz ansehen'}
          onClick={() => open.mutate({ page }, { onError: (error) => toast({ tone: 'error', text: errorMessage(error) }) })}
        >
          Ansehen
        </Button>
      </div>
      <textarea
        id={id}
        aria-describedby={`${id}-hint`}
        maxLength={LONGEST_TEXT}
        spellCheck={false}
        className="border-line bg-canvas placeholder:text-dim focus:border-dim block w-full resize-y rounded-xl border p-3 leading-relaxed outline-none select-text"
        {...props}
      />
    </div>
  )
}
