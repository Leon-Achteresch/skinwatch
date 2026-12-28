import { motion } from 'motion/react'
import type { Offer } from '@/bindings/Offer'
import { MarketMark, MarketName, SMALL_MARK } from '@/components/ui/Display'

export function OfferMarkets({ offers, quantity }: { offers: Offer[]; quantity?: number }) {
  const markets = [...new Map(offers.map((offer) => [offer.marketId, offer.marketName]))]
  return (
    <motion.span
      key={markets.join()}
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="text-dim flex items-center gap-1 text-[11px] leading-4"
    >
      {quantity !== undefined && quantity > 1 && `${quantity} × · `}
      {offers.length > 1 ? (
        <>
          {markets.map(([id, name]) => (
            <MarketMark key={id} id={id} name={name} className={SMALL_MARK} />
          ))}
          {offers.length} Seiten
        </>
      ) : (
        markets.map(([id, name]) => <MarketName key={id} id={id} name={name} />)
      )}
    </motion.span>
  )
}
