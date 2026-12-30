import { useMutation } from '@tanstack/react-query'
import { Eye, EyeOff } from 'lucide-react'
import { type ComponentProps, type ReactNode, useId, useState } from 'react'
import { Button, IconButton } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { ErrorText } from '@/components/ui/Motion'
import { call, type Commands, errorCode, errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'

type Secret = 'change_password' | 'change_email' | 'create_recovery_code' | 'delete_account' | 'create_ai_key' | 'start_match_loading'

export const MIN_CHARACTERS = 8

export const useSecret = <K extends Secret>(name: K, onSuccess: (result: Commands[K]['result']) => void) =>
  useMutation<Commands[K]['result'], unknown, Commands[K]['args']>({
    mutationFn: (args) => (call as (name: K, args: unknown) => Promise<Commands[K]['result']>)(name, args),
    onSuccess,
    gcTime: 0,
  })

export function SecretForm({ request, ready, action, danger, onSubmit, onClose, children }: {
  request: { isPending: boolean; error: unknown }
  ready: boolean
  action: string
  danger?: boolean
  onSubmit: () => void
  onClose: () => void
  children: ReactNode
}) {
  return (
    <form
      className="space-y-4 p-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (ready) onSubmit()
      }}
    >
      {children}
      {request.error != null && <ErrorText className="text-alarm">{errorMessage(request.error)}</ErrorText>}
      <div className="flex justify-end gap-2 pt-1 max-md:flex-col-reverse">
        <Button disabled={request.isPending} onClick={onClose}>
          Abbrechen
        </Button>
        <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={request.isPending} disabled={!ready}>
          {action}
        </Button>
      </div>
    </form>
  )
}

export const isAbout = (error: unknown, ...codes: string[]) => codes.includes(errorCode(error) ?? '')

export function Field({ label, hint, className, children, ...props }: ComponentProps<typeof TextInput> & { label: string; hint?: string }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-medium">
        {label}
      </label>
      <div className="relative">
        <TextInput
          id={id}
          aria-describedby={hint ? `${id}-hint` : undefined}
          autoCapitalize="none"
          autoCorrect="off"
          className={cx('aria-invalid:border-bad! h-10', className)}
          {...props}
        />
        {children}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="text-dim mt-1.5 text-xs">
          {hint}
        </p>
      )}
    </div>
  )
}

export function PasswordField(props: ComponentProps<typeof Field>) {
  const [readable, setReadable] = useState(false)
  return (
    <Field type={readable ? 'text' : 'password'} autoComplete="current-password" className="pr-11 [&::-ms-reveal]:hidden" {...props}>
      <IconButton
        label={readable ? `${props.label} verbergen` : `${props.label} anzeigen`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setReadable(!readable)}
        className="absolute inset-y-0 right-1.5 my-auto touch:right-0"
      >
        {readable ? <EyeOff /> : <Eye />}
      </IconButton>
    </Field>
  )
}
