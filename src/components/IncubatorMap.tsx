'use client'

import ChariotRack from '@/components/ChariotRack'
import type { IncubatorSnapshot, IncubatorPosition } from '@/lib/scanner-incubator'

const zones = [
  ['MG', 'Mur gauche'], ['CG', 'Centre gauche'], ['VG', 'Ventilateur gauche'],
  ['VD', 'Ventilateur droit'], ['CD', 'Centre droit'], ['MD', 'Mur droit'],
]

export default function IncubatorMap({ state, chosen, selectionEnabled, onSelect, onView }: {
  state: IncubatorSnapshot
  chosen: string | null
  selectionEnabled: boolean
  onSelect: (slot: string) => void
  onView: (position: IncubatorPosition) => void
}) {
  const at = new Map(state.positions.map(position => [position.slot, position]))
  const bio = state.slots[0] === 'MG1'
  const slotButton = (slot: string) => {
    const cart = at.get(slot)
    return (
      <button type="button" key={slot} disabled={!cart && !selectionEnabled}
        aria-pressed={chosen === slot}
        aria-label={cart ? `${slot}, chariot ${cart.number}, ${cart.oac} OAC` : `${slot}, libre`}
        onClick={() => cart ? onView(cart) : onSelect(slot)}
        className={`min-h-[72px] w-full min-w-0 rounded-md border px-1 py-1.5 text-center shadow-inner
          ${cart ? 'border-teal-700 bg-teal-50' : 'border-dashed border-slate-500 bg-slate-300/70'}
          ${chosen === slot ? 'ring-2 ring-amber-500' : ''}`}>
        <strong className="block text-xs">{slot}</strong>
        {cart ? <>
          <ChariotRack contents={cart.contents} dimensions={cart} compact />
          <span className="block break-all text-xs font-semibold">{cart.number}</span>
          <span className="block text-xs">{cart.oac.toLocaleString('fr-FR')} OAC</span>
        </> : <span className="text-xs text-slate-700">Libre</span>}
      </button>
    )
  }

  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-400 bg-slate-800 p-2 shadow-inner">
      {bio ? (
        <div className="grid min-w-[540px] grid-cols-[repeat(3,minmax(0,1fr))_55px_repeat(3,minmax(0,1fr))] gap-1 rounded-xl
          border-4 border-slate-500 bg-gradient-to-b from-slate-300 via-slate-100 to-slate-400 px-2 py-3">
          {zones.map(([key, name], index) => (
            <div key={key} className={`space-y-2 border-x border-slate-400/60 px-1 ${index >= 3 ? 'col-start-auto' : ''}`}
              style={{ gridColumnStart: index < 3 ? index + 1 : index + 2, gridRowStart: 1 }}>
              <h3 className="min-h-8 text-center text-[10px] font-semibold leading-tight">{name}</h3>
              {state.slots.filter(slot => slot.startsWith(key)).map(slotButton)}
            </div>
          ))}
          <div className="col-start-4 row-start-1 flex h-full flex-col items-center justify-center rounded-lg border border-slate-500 bg-slate-600 text-slate-100">
            <svg role="img" aria-label="Ventilateur central" viewBox="0 0 48 48" className="h-10 w-10">
              <circle cx="24" cy="24" r="20" fill="#334155" stroke="#cbd5e1" strokeWidth="2" />
              {[0, 90, 180, 270].map(angle => <path key={angle} transform={`rotate(${angle} 24 24)`}
                d="M24 23C17 15 18 8 25 8c6 1 5 8 0 15Z" fill="#cbd5e1" />)}
              <circle cx="24" cy="24" r="4" fill="#94a3b8" />
            </svg>
            <span className="text-[8px]">Ventilateur</span>
          </div>
        </div>
      ) : <div className="grid grid-cols-3 gap-2 rounded-xl border-4 border-slate-500 bg-slate-200 p-2 sm:grid-cols-4">
        {state.slots.map(slotButton)}
      </div>}
    </div>
  )
}
