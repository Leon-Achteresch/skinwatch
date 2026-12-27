import type { ReactNode } from 'react'

export function PairingPage({ icon, title, text, children }: {
  icon: ReactNode
  title: string
  text: string
  children: ReactNode
}) {
  return (
    <main className="h-full overflow-y-auto">
      <div data-tauri-drag-region className="h-11 max-md:hidden" />
      <div className="mx-auto flex min-h-full max-w-md flex-col gap-6 px-5 pt-[max(3rem,calc(env(safe-area-inset-top)+1.5rem))] pb-[max(1.25rem,env(safe-area-inset-bottom))] md:min-h-[80%] md:justify-center">
        <span aria-hidden className="border-line bg-surface text-accent flex size-12 shrink-0 items-center justify-center rounded-full border [&_svg]:size-6 [@media(max-height:600px)]:hidden">
          {icon}
        </span>
        <div>
          <h1 className="text-[28px] leading-tight font-semibold tracking-tight">{title}</h1>
          <p className="text-soft mt-2">{text}</p>
        </div>
        {children}
      </div>
    </main>
  )
}

export function PairingError({ id, title, text }: { id: string; title: string; text?: string }) {
  return (
    <div id={id} role="alert" className="border-bad/40 bg-bad/10 rounded-2xl border px-4 py-3">
      <p className="font-medium text-red-300">{title}</p>
      {text && <p className="text-soft mt-0.5">{text}</p>}
    </div>
  )
}
