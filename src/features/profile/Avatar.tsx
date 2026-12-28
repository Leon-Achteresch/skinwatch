import { useState } from 'react'
import { cx } from '@/lib/cx'
import { imageSources } from '@/lib/images'

const TONES = ['bg-[#7c5cff]', 'bg-[#e0559b]', 'bg-[#e8743b]', 'bg-[#1f9d8a]', 'bg-[#3b82f6]', 'bg-[#b0883a]']

export const toneOf = (name: string) => TONES[[...name].reduce((sum, letter) => sum + letter.codePointAt(0)!, 0) % TONES.length]!

export const initialsOf = (name: string) =>
  name
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => [...word][0]!.toUpperCase())
    .join('')

export function Avatar({ name, picture, isSkin = false, glow, className = 'size-9' }: {
  name: string
  picture: string | null
  isSkin?: boolean
  glow?: string | null
  className?: string
}) {
  const [failed, setFailed] = useState<string | null>(null)
  const source = picture && isSkin ? imageSources(picture, 'small')[0] : picture
  const shown = source && source !== failed ? source : null
  return (
    <span
      aria-hidden
      className={cx(
        'relative isolate flex shrink-0 items-center justify-center overflow-hidden rounded-full [container-type:size]',
        shown ? 'bg-raised' : cx(toneOf(name), 'text-white'),
        className,
      )}
    >
      {shown ? (
        <>
          {isSkin && <span className="absolute inset-0 -z-10 opacity-60 [background:radial-gradient(circle_at_50%_100%,currentColor,transparent_75%)]" style={{ color: glow ?? undefined }} />}
          <img
            src={shown}
            alt=""
            draggable={false}
            onError={() => setFailed(shown)}
            className={isSkin ? 'size-full scale-110 object-contain p-[8%]' : 'size-full object-cover'}
          />
        </>
      ) : (
        <span className="text-[38cqh] leading-none font-semibold">{initialsOf(name) || '?'}</span>
      )}
    </span>
  )
}
