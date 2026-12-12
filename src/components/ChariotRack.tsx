'use client'

import { useState } from 'react'
import { chariotDimensions, type ChariotDimensions, type PlateauContent } from '@/lib/chariot-allocation'
import { rackReceptions, rackTrays, receptionColor } from '@/lib/chariot-visual'
import { storageDays } from '@/lib/scanner-storage'

const format = (quantity: number) => quantity.toLocaleString('fr-FR')
const dateLabel = (value: string) => value ? value.split('-').reverse().join('/') : '—'
const metal = 'linear-gradient(90deg,#71808c,#e7edf1 30%,#b7c3cc 60%,#677681)'
const trayMetal = 'linear-gradient(#dbe3e8,#9caab5)'

interface Props {
  contents: PlateauContent[]
  dimensions?: ChariotDimensions
  proposal?: Record<number, number>
  compact?: boolean
  selected?: number | null
  onSelect?: (position: number) => void
}

export function ReceptionComposition({ contents, proposedId, proposedQuantity = 0, asOf }: {
  contents: PlateauContent[]; proposedId?: string; proposedQuantity?: number; asOf?: Date
}) {
  const receptions = rackReceptions(contents)
  return (
    <section className="space-y-2" aria-label="Composition du chariot">
      <h4 className="font-bold text-slate-800">Composition du chariot</h4>
      {receptions.length === 0 && <p className="text-sm text-slate-600">Chariot vide.</p>}
      {receptions.map(entry => (
        <div key={entry.lot_id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-4 w-4 shrink-0 rounded" style={{ background: receptionColor(entry.lot_id) }} />
              <strong className="break-all">Lot {entry.lot}</strong>
            </div>
            <strong className="tabular-nums">{format(entry.quantity)} OAC</strong>
          </div>
          <p className="mt-1 break-all text-xs text-slate-600">Bon de réception : {entry.reception}</p>
          <dl className="mt-2 grid grid-cols-2 gap-2 border-t border-slate-200 pt-2">
            <div><dt className="text-xs text-slate-600">Date de réception</dt><dd className="font-semibold">{dateLabel(entry.reception_date)}</dd></div>
            <div><dt className="text-xs text-slate-600">{asOf ? 'Stockage avant incubation' : 'Durée de stockage'}</dt><dd className="font-semibold">{entry.reception_date ? storageDays(entry.reception_date, asOf) + ' j' : '—'}</dd></div>
          </dl>
          {entry.lot_id === proposedId && proposedQuantity > 0 && <p className="mt-2 text-xs font-semibold text-indigo-800">+ {format(proposedQuantity)} OAC à affecter (non enregistrés)</p>}
        </div>
      ))}
    </section>
  )
}

export default function ChariotRack({ contents, dimensions, proposal = {}, compact = false, selected, onSelect }: Props) {
  const [internalSelection, setInternalSelection] = useState<number | null>(null)
  const [side, setSide] = useState<'both' | 'front' | 'rear'>('both')
  const { count, capacity: plateauCapacity, total: rackCapacity, frontCount } = chariotDimensions(dimensions)
  const trays = rackTrays(contents, dimensions)
  const current = onSelect ? selected : internalSelection
  const faces = count === 1 ? [0] : compact || side === 'both' ? [0, 1] : side === 'front' ? [0] : [1]
  const total = trays.reduce((sum, tray) => sum + tray.quantity, 0)
  const chosen = trays.find(tray => tray.position === current)
  return (
    <div className={compact ? 'mx-auto w-full max-w-[120px]' : 'space-y-3'}>
      {!compact && <>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div className="rounded-xl bg-slate-100 p-3"><p className="text-xs text-slate-600">OAC après chargement</p><strong className="text-lg tabular-nums">{format(total)}</strong><p className="text-xs text-slate-600">Capacité : {format(rackCapacity)}</p></div>
          <div className="rounded-xl bg-teal-50 p-3"><p className="text-xs text-teal-800">Places libres</p><strong className="text-lg tabular-nums">{format(rackCapacity - total)}</strong><p className="text-xs text-teal-800">{Math.round(total / rackCapacity * 100)} % rempli</p></div>
        </div>
        <div className="flex h-2 overflow-hidden rounded-full bg-slate-200" aria-label="Répartition des réceptions">
          {rackReceptions(contents).map(entry => <span key={entry.lot_id} style={{ width: (entry.quantity / rackCapacity * 100) + '%', background: receptionColor(entry.lot_id) }} />)}
        </div>
        {count > 1 && <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 text-xs">
          {([['front','Avant'],['both','Les deux'],['rear','Arrière']] as const).map(([value,label]) =>
            <button type="button" key={value} aria-pressed={side === value} onClick={() => setSide(value)}
              className={'rounded-md px-1 py-2 font-semibold ' + (side === value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600')}>{label}</button>)}
        </div>}
      </>}
      <div className={compact ? 'grid grid-cols-2 gap-1' : 'grid gap-2 rounded-xl bg-slate-100 p-2 ' + (faces.length === 2 ? 'grid-cols-2' : 'grid-cols-1')}>
        {faces.map(face => (
          <div key={face} className="mx-auto w-full min-w-0 max-w-[240px]">
            {!compact && <p className="mb-2 text-center text-[11px] font-bold uppercase tracking-wide text-slate-600">{face === 0 ? 'Face avant' : 'Face arrière'}</p>}
            <div className={compact ? 'relative rounded-sm px-1 py-1' : 'relative rounded-sm px-[7px] py-2 shadow-md'} style={{ background: metal, border: '1px solid #8795a1' }}>
              <div className={compact ? 'grid gap-px bg-slate-300 p-px' : 'grid gap-[3px] rounded-sm bg-slate-300 p-1'}>
                {trays.slice(face ? frontCount : 0, face ? count : frontCount).map(tray => {
                  const number = tray.position - face * frontCount
                  const label = (face === 0 ? 'Avant' : 'Arrière') + ' ' + number + ', ' + tray.quantity + ' OAC' + (tray.entries.length > 1 ? ', mixte' : '')
                  const row = <div className={compact ? 'flex h-[4px] overflow-hidden rounded-[1px]' : 'flex h-[9px] overflow-hidden rounded-[2px] shadow-sm'} style={{ background: trayMetal }}>
                    {tray.entries.map(entry => <span key={entry.lot_id} style={{ width: (entry.quantity / plateauCapacity * 100) + '%', background: receptionColor(entry.lot_id) }} />)}
                  </div>
                  if (compact) return <div key={tray.position}>{row}</div>
                  // Decorative eggs are a proportional preview; the strip and numbers carry exact quantities.
                  const eggs = Array.from({length: 10}, (_, index) => {
                    let cumulative = 0
                    return tray.entries.find(entry => {
                      cumulative += entry.quantity
                      return (index + 0.5) * plateauCapacity / 10 <= cumulative
                    })
                  })
                  return <button type="button" key={tray.position} aria-label={label} aria-pressed={current === tray.position}
                    onClick={() => onSelect ? onSelect(tray.position) : setInternalSelection(tray.position)}
                    className={'relative block w-full rounded-[2px] bg-slate-200 px-1 pb-1 text-left focus-visible:ring-2 focus-visible:ring-indigo-700 ' +
                      (current === tray.position ? 'ring-2 ring-indigo-700' : '')}>
                    <div className="flex items-center justify-between text-[9px] font-semibold leading-3 text-slate-700"><span>{String(number).padStart(2,'0')}</span><span>{tray.quantity}{proposal[tray.position] > 0 ? ' +' : ''}</span></div>
                    <div className="flex h-[9px] items-end gap-[1px]" aria-hidden="true">
                      {eggs.map((entry,index) => <span key={index} className="h-[8px] min-w-0 flex-1 rounded-[50%]" style={{ background: entry ? receptionColor(entry.lot_id) : '#c7d0d6', boxShadow: entry ? 'inset 1px 1px 1px #ffffff75' : 'none' }} />)}
                    </div>
                    {row}
                  </button>
                })}
              </div>
            </div>
            <div className={'flex justify-between ' + (compact ? 'px-2' : 'px-4')} aria-hidden="true">
              {[0,1].map(wheel => <div key={wheel} className="flex flex-col items-center"><span className={compact ? 'h-1 w-1 bg-slate-500' : 'h-2 w-2 bg-slate-500'}/><span className={compact ? 'h-2 w-2 rounded-full border-2 border-slate-800 bg-slate-400' : 'h-4 w-4 rounded-full border-4 border-slate-800 bg-slate-400'} /></div>)}
            </div>
          </div>
        ))}
      </div>
      {!compact && <>
        <p className="text-xs text-slate-600">Gris : vide · Plusieurs couleurs : plateau mixte{Object.values(proposal).some(q => q > 0) ? ' · + : chargement proposé' : ''}</p>
        {chosen && !onSelect && <div className="rounded-xl bg-slate-100 p-3 text-sm">
          <strong>Plateau {chosen.position <= frontCount ? 'avant' : 'arrière'} {chosen.position <= frontCount ? chosen.position : chosen.position - frontCount} · {chosen.quantity}/{plateauCapacity} OAC</strong>
          {chosen.entries.map(entry => <p key={entry.lot_id} className="mt-1 flex items-center gap-2"><span className="h-3 w-3 shrink-0 rounded" style={{background: receptionColor(entry.lot_id)}}/>{entry.lot} · {entry.reception} · {entry.quantity} OAC</p>)}
        </div>}
      </>}
    </div>
  )
}
