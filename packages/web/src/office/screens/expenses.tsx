import { Button, Field, Panel, SelectField, TextArea } from '@opengewerk/platform-web'
import { date, euros, parseEuros, today } from '@opengewerk/platform-web/format'
import { PageHead, Screen } from '@opengewerk/platform-web/office'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { type FormEvent, useState } from 'react'

import { useMay } from '../../app/queries.js'
import {
  addExpense,
  changeExpense,
  type Expense,
  type ExpenseInput,
  expenses,
  removeExpense,
} from '../../session/expenses.js'

const categoryLabels: Readonly<Record<string, string>> = {
  material: 'Material',
  werkzeug: 'Werkzeug',
  fahrt: 'Fahrt',
  buero: 'Büro',
  sonstiges: 'Sonstiges',
}

const categoryOptions = Object.entries(categoryLabels).map(([value, label]) => ({
  value,
  label,
}))

const paymentLabels: Readonly<Record<string, string>> = {
  bar: 'Bar',
  bank: 'Bank',
  karte: 'Karte',
}

const paymentOptions = Object.entries(paymentLabels).map(([value, label]) => ({
  value,
  label,
}))

const vatOptions = [
  { value: '0', label: '0 %' },
  { value: '10', label: '10 %' },
  { value: '13', label: '13 %' },
  { value: '20', label: '20 %' },
]

/** What the form holds, still as text, until the button reads it. */
interface Draft {
  spentOn: string
  payee: string
  purpose: string
  category: string
  gross: string
  vatRate: string
  paymentMethod: string
  note: string
}

function draftOf(expense?: Expense): Draft {
  return {
    spentOn: expense?.spentOn ?? today(),
    payee: expense?.payee ?? '',
    purpose: expense?.purpose ?? '',
    category: expense?.category ?? 'material',
    gross: expense === undefined ? '' : (expense.grossCents / 100).toFixed(2).replace('.', ','),
    vatRate: expense === undefined ? '20' : String(expense.vatRate),
    paymentMethod: expense?.paymentMethod ?? 'bank',
    note: expense?.note ?? '',
  }
}

/**
 * The register of what the business paid: material, tools, fuel, office and
 * the rest. Written by hand, printed beside the journal and not posted into
 * it; the export carries it out.
 */
export function ExpensesScreen() {
  const reads = useMay('payment.read')
  const writes = useMay('payment.write')
  const client = useQueryClient()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
  const [working, setWorking] = useState(false)

  const rows = useQuery({
    queryKey: ['expenses'],
    queryFn: expenses,
    enabled: reads,
    staleTime: 30_000,
  })

  const create = useMutation({
    mutationFn: (input: ExpenseInput) =>
      editing === null ? addExpense(input) : changeExpense(editing, input),
  })

  const remove = useMutation({ mutationFn: removeExpense })

  async function save(event: FormEvent) {
    event.preventDefault()

    if (draft === null) {
      return
    }

    const grossCents = parseEuros(draft.gross)

    if (grossCents === null || grossCents <= 0) {
      setTrouble('Der Betrag gehört in Euro, zum Beispiel 149,90.')
      return
    }

    if (draft.payee.trim() === '' || draft.purpose.trim() === '') {
      setTrouble('Zahlungsempfänger und Zweck gehören in die Zeile.')
      return
    }

    setWorking(true)
    setTrouble(null)

    try {
      await create.mutateAsync({
        spentOn: draft.spentOn,
        payee: draft.payee.trim(),
        purpose: draft.purpose.trim(),
        category: draft.category,
        grossCents,
        vatRate: Number(draft.vatRate),
        paymentMethod: draft.paymentMethod,
        note: draft.note.trim() === '' ? null : draft.note.trim(),
      })
      setDraft(null)
      setEditing(null)
      await client.invalidateQueries({ queryKey: ['expenses'] })
    } catch (error) {
      setTrouble(error instanceof Error ? error.message : 'Die Ausgabe wurde nicht gespeichert.')
    } finally {
      setWorking(false)
    }
  }

  if (!reads) {
    return (
      <Screen>
        <PageHead title="Ausgaben" />
        <Panel>
          <p className="text-[15px] text-ink-soft">
            Für diese Rolle sind die Ausgaben nicht freigegeben.
          </p>
        </Panel>
      </Screen>
    )
  }

  const list = rows.data ?? []
  const sum = list.reduce((total, row) => total + row.grossCents, 0)

  return (
    <Screen>
      <PageHead
        title="Ausgaben"
        sub="Was der Betrieb bezahlt hat: Material, Werkzeug, Fahrt, Büro."
        count={`${String(list.length)} Einträge · ${euros(sum)}`}
        actions={
          writes ? (
            <Button
              icon={Plus}
              onClick={() => {
                setEditing(null)
                setDraft(draftOf())
                setTrouble(null)
              }}
            >
              Ausgabe erfassen
            </Button>
          ) : undefined
        }
      />

      {draft === null ? null : (
        <Panel title={editing === null ? 'Neue Ausgabe' : 'Ausgabe ändern'}>
          <form className="flex flex-col gap-3" onSubmit={(event) => void save(event)}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field
                label="Datum"
                type="date"
                value={draft.spentOn}
                onChange={(event) => {
                  setDraft({ ...draft, spentOn: event.target.value })
                }}
                required
              />
              <Field
                label="Zahlungsempfänger"
                value={draft.payee}
                onChange={(event) => {
                  setDraft({ ...draft, payee: event.target.value })
                }}
                required
              />
              <Field
                label="Zweck"
                value={draft.purpose}
                onChange={(event) => {
                  setDraft({ ...draft, purpose: event.target.value })
                }}
                required
              />
              <SelectField
                label="Art"
                value={draft.category}
                options={categoryOptions}
                onChange={(value) => {
                  setDraft({ ...draft, category: value })
                }}
              />
              <Field
                label="Betrag brutto"
                inputMode="decimal"
                numeric
                unit="€"
                value={draft.gross}
                onChange={(event) => {
                  setDraft({ ...draft, gross: event.target.value })
                }}
                required
              />
              <SelectField
                label="Umsatzsteuer"
                value={draft.vatRate}
                options={vatOptions}
                onChange={(value) => {
                  setDraft({ ...draft, vatRate: value })
                }}
              />
              <SelectField
                label="Bezahlt mit"
                value={draft.paymentMethod}
                options={paymentOptions}
                onChange={(value) => {
                  setDraft({ ...draft, paymentMethod: value })
                }}
              />
            </div>
            <TextArea
              label="Notiz"
              value={draft.note}
              onChange={(event) => {
                setDraft({ ...draft, note: event.target.value })
              }}
              rows={2}
            />
            {trouble === null ? null : <p className="text-[14px] text-danger">{trouble}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={working}>
                {working ? 'Wird gespeichert' : editing === null ? 'Ausgabe eintragen' : 'Änderung speichern'}
              </Button>
              <Button
                tone="quiet"
                onClick={() => {
                  setDraft(null)
                  setEditing(null)
                  setTrouble(null)
                }}
              >
                Abbrechen
              </Button>
            </div>
          </form>
        </Panel>
      )}

      <Panel title="Alle Ausgaben">
        {rows.isPending ? (
          <p className="text-[15px] text-ink-soft">Die Ausgaben werden geladen.</p>
        ) : list.length === 0 ? (
          <p className="text-[15px] text-ink-soft">
            Noch keine Ausgabe erfasst. Über „Ausgabe erfassen“ entsteht der erste Eintrag.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[46rem] text-left text-[14px]">
              <thead>
                <tr className="border-b border-line text-[12px] uppercase tracking-wide text-ink-faint">
                  <th className="py-2 pr-3 font-medium">Datum</th>
                  <th className="py-2 pr-3 font-medium">Empfänger</th>
                  <th className="py-2 pr-3 font-medium">Zweck</th>
                  <th className="py-2 pr-3 font-medium">Art</th>
                  <th className="py-2 pr-3 text-right font-medium">Brutto</th>
                  <th className="py-2 pr-3 font-medium">Bezahlt</th>
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {list.map((row) => (
                  <tr key={row.id} className="border-b border-line last:border-0">
                    <td className="py-2 pr-3 numeric whitespace-nowrap">{date(row.spentOn)}</td>
                    <td className="py-2 pr-3">{row.payee}</td>
                    <td className="py-2 pr-3">{row.purpose}</td>
                    <td className="py-2 pr-3">{categoryLabels[row.category] ?? row.category}</td>
                    <td className="py-2 pr-3 numeric text-right whitespace-nowrap">
                      {euros(row.grossCents)}
                    </td>
                    <td className="py-2 pr-3">{paymentLabels[row.paymentMethod] ?? row.paymentMethod}</td>
                    <td className="py-2 text-right">
                      {writes ? (
                        <span className="inline-flex gap-1">
                          <Button
                            size="small"
                            tone="quiet"
                            onClick={() => {
                              setEditing(row.id)
                              setDraft(draftOf(row))
                              setTrouble(null)
                            }}
                          >
                            Ändern
                          </Button>
                          <Button
                            size="small"
                            tone="quiet"
                            onClick={() => {
                              if (!window.confirm(`„${row.payee}“ wirklich löschen?`)) {
                                return
                              }

                              void remove.mutateAsync(row.id).then(() =>
                                client.invalidateQueries({ queryKey: ['expenses'] }),
                              )
                            }}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </Button>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </Screen>
  )
}
