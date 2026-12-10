import {
  Button,
  Choice,
  Confirm,
  Dialog,
  DialogActions,
  Field,
  IconButton,
  Panel,
  SelectField,
  TextArea,
} from '@opengewerk/platform-web'
import { date, euros, parseEuros, today } from '@opengewerk/platform-web/format'
import { Chip, Empty, PageHead, Screen } from '@opengewerk/platform-web/office'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Download,
  ExternalLink,
  FileText,
  Image,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { type FormEvent, useMemo, useRef, useState } from 'react'

import { useMay } from '../../app/queries.js'
import {
  addExpense,
  changeExpense,
  type DatePeriod,
  datePeriodOptions,
  downloadCsv,
  type Expense,
  type ExpenseInput,
  expenseCategoryLabel,
  expenseCategoryLabels,
  expenseCsvRows,
  expenseNetOf,
  expensePaymentLabel,
  expensePaymentLabels,
  expenseReceiptUrl,
  expenses,
  expenseVatRates,
  inDatePeriod,
  removeExpense,
  removeExpenseReceipt,
  uploadExpenseReceipt,
} from '../../session/expenses.js'

const categoryOptions = Object.entries(expenseCategoryLabels).map(([value, label]) => ({
  value,
  label,
}))

const paymentOptions = Object.entries(expensePaymentLabels).map(([value, label]) => ({
  value,
  label,
}))

const vatOptions = expenseVatRates.map((rate) => ({
  value: String(rate),
  label: `${String(rate)} %`,
}))

const acceptedReceipts = 'image/jpeg,image/png,image/webp,application/pdf'
const maxReceiptBytes = 10_000_000

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${String(bytes)} B`
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`
  }

  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`
}

/** What the form holds until saved. */
interface Draft {
  spentOn: string
  payee: string
  purpose: string
  category: string
  gross: string
  vatRate: string
  paymentMethod: string
  note: string
  /** Newly picked receipt file to upload on save. */
  pendingFile: File | null
  /** Whether an existing receipt should be removed on save. */
  removeExistingReceipt: boolean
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
    pendingFile: null,
    removeExistingReceipt: false,
  }
}

/**
 * Simple, clear expense register: record what the business paid, attach a
 * photo or PDF receipt, filter by period or category, and export to CSV.
 */
export function ExpensesScreen() {
  const reads = useMay('payment.read')
  const writes = useMay('payment.write')
  const client = useQueryClient()

  // Filters
  const [period, setPeriod] = useState<DatePeriod>('all')
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [query, setQuery] = useState('')

  // Form dialog state
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Expense | null>(null)
  const [draft, setDraft] = useState<Draft>(() => draftOf())
  const [trouble, setTrouble] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Preview & delete confirmation dialogs
  const [preview, setPreview] = useState<Expense | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<Expense | null>(null)

  const rows = useQuery({
    queryKey: ['expenses'],
    queryFn: expenses,
    enabled: reads,
    staleTime: 30_000,
  })

  const remove = useMutation({
    mutationFn: removeExpense,
    onSuccess: async () => {
      setConfirmDelete(null)
      await client.invalidateQueries({ queryKey: ['expenses'] })
    },
  })

  const all = rows.data ?? []

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()

    return all.filter((row) => {
      if (!inDatePeriod(row.spentOn, period)) {
        return false
      }

      if (categoryFilter !== 'all' && row.category !== categoryFilter) {
        return false
      }

      if (needle !== '') {
        const hay = `${row.payee} ${row.purpose} ${row.note ?? ''}`.toLowerCase()

        if (!hay.includes(needle)) {
          return false
        }
      }

      return true
    })
  }, [all, period, categoryFilter, query])

  const totals = useMemo(() => {
    let gross = 0
    let net = 0

    for (const row of filtered) {
      gross += row.grossCents
      net += row.netCents
    }

    return { gross, net, vat: gross - net }
  }, [filtered])

  const hasFilter = period !== 'all' || categoryFilter !== 'all' || query.trim() !== ''

  function openNew() {
    setEditing(null)
    setDraft(draftOf())
    setTrouble(null)
    setDialogOpen(true)
  }

  function openEdit(expense: Expense) {
    setEditing(expense)
    setDraft(draftOf(expense))
    setTrouble(null)
    setDialogOpen(true)
  }

  function closeDialog() {
    if (working) {
      return
    }

    setDialogOpen(false)
    setEditing(null)
    setTrouble(null)
  }

  function pickReceiptFile(file: File | undefined) {
    if (!file) {
      return
    }

    if (file.size > maxReceiptBytes) {
      setTrouble('Der Beleg ist größer als 10 MB.')
      return
    }

    setTrouble(null)
    setDraft((prev) => ({ ...prev, pendingFile: file, removeExistingReceipt: false }))
  }

  async function save(event: FormEvent) {
    event.preventDefault()

    const grossCents = parseEuros(draft.gross)

    if (grossCents === null || grossCents <= 0) {
      setTrouble('Bitte einen gültigen Betrag in Euro eingeben, z. B. 149,90.')
      return
    }

    if (draft.payee.trim() === '' || draft.purpose.trim() === '') {
      setTrouble('Bitte Zahlungsempfänger und Zweck ausfüllen.')
      return
    }

    const input: ExpenseInput = {
      spentOn: draft.spentOn,
      payee: draft.payee.trim(),
      purpose: draft.purpose.trim(),
      category: draft.category,
      grossCents,
      vatRate: Number(draft.vatRate),
      paymentMethod: draft.paymentMethod,
      note: draft.note.trim() === '' ? null : draft.note.trim(),
    }

    setWorking(true)
    setTrouble(null)

    try {
      const saved =
        editing === null ? await addExpense(input) : await changeExpense(editing.id, input)

      if (draft.pendingFile !== null) {
        await uploadExpenseReceipt(saved.id, draft.pendingFile)
      } else if (editing !== null && editing.receipt !== null && draft.removeExistingReceipt) {
        await removeExpenseReceipt(saved.id)
      }

      setDialogOpen(false)
      setEditing(null)
      await client.invalidateQueries({ queryKey: ['expenses'] })
    } catch (error) {
      setTrouble(error instanceof Error ? error.message : 'Die Ausgabe konnte nicht gespeichert werden.')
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

  // Live Netto / Vorsteuer preview while typing in the dialog
  const draftGrossCents = parseEuros(draft.gross)
  const draftVatRate = Number(draft.vatRate)
  const draftNetCents =
    draftGrossCents !== null && draftGrossCents > 0
      ? expenseNetOf(draftGrossCents, draftVatRate)
      : null

  const existingReceipt = editing !== null && !draft.removeExistingReceipt ? editing.receipt : null

  return (
    <Screen>
      <PageHead
        title="Ausgaben"
        sub="Alle Betriebsausgaben mit Beleg, schnell erfasst und sofort exportierbar."
        count={
          hasFilter
            ? `${String(filtered.length)} von ${String(all.length)} Einträgen`
            : `${String(all.length)} Einträge`
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {filtered.length > 0 ? (
              <Button
                tone="quiet"
                icon={Download}
                onClick={() => {
                  downloadCsv(
                    `ausgaben-${new Date().toISOString().slice(0, 10)}.csv`,
                    expenseCsvRows(filtered),
                  )
                }}
              >
                Als CSV
              </Button>
            ) : null}
            {writes ? (
              <Button icon={Plus} onClick={openNew}>
                Ausgabe erfassen
              </Button>
            ) : null}
          </div>
        }
      />

      {/* Calm 3-number overview */}
      <div className="grid grid-cols-3 gap-2.5 max-sm:grid-cols-1">
        <div className="rounded-[6px] border border-line bg-surface px-4 py-3">
          <p className="font-condensed text-[12px] font-semibold uppercase tracking-[1px] text-ink-faint">
            Brutto gesamt
          </p>
          <p className="mt-1 numeric text-[22px] font-semibold leading-tight text-ink">
            {euros(totals.gross)}
          </p>
        </div>
        <div className="rounded-[6px] border border-line bg-surface px-4 py-3">
          <p className="font-condensed text-[12px] font-semibold uppercase tracking-[1px] text-ink-faint">
            Netto
          </p>
          <p className="mt-1 numeric text-[22px] font-semibold leading-tight text-ink">
            {euros(totals.net)}
          </p>
        </div>
        <div className="rounded-[6px] border border-line bg-surface px-4 py-3">
          <p className="font-condensed text-[12px] font-semibold uppercase tracking-[1px] text-ink-faint">
            Vorsteuer (USt)
          </p>
          <p className="mt-1 numeric text-[22px] font-semibold leading-tight text-ink-soft">
            {euros(totals.vat)}
          </p>
        </div>
      </div>

      {/* Filter strip */}
      <div className="flex flex-col gap-2.5 rounded-[6px] border border-line bg-surface px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] grow">
            <Search
              size={15}
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
              }}
              placeholder="Suchen nach Empfänger, Zweck, Notiz…"
              aria-label="Ausgaben durchsuchen"
              className="h-9 w-full rounded-control border border-control bg-ground pl-8 pr-3 text-[14px] text-ink placeholder:text-ink-faint focus:border-ink focus:outline-none"
            />
          </div>
          <select
            aria-label="Zeitraum"
            value={period}
            onChange={(event) => {
              setPeriod(event.target.value as DatePeriod)
            }}
            className="h-9 rounded-control border border-control bg-ground px-2.5 text-[14px] text-ink focus:border-ink focus:outline-none"
          >
            {datePeriodOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {hasFilter ? (
            <Button
              size="small"
              tone="quiet"
              onClick={() => {
                setPeriod('all')
                setCategoryFilter('all')
                setQuery('')
              }}
            >
              Zurücksetzen
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Chip pressed={categoryFilter === 'all'} onPress={() => setCategoryFilter('all')}>
            Alle
          </Chip>
          {categoryOptions.map((option) => (
            <Chip
              key={option.value}
              pressed={categoryFilter === option.value}
              onPress={() => setCategoryFilter(option.value)}
            >
              {option.label}
            </Chip>
          ))}
        </div>
      </div>

      {/* Expense list */}
      <Panel>
        {rows.isPending ? (
          <p className="py-4 text-[15px] text-ink-soft">Ausgaben werden geladen…</p>
        ) : all.length === 0 ? (
          <Empty
            action={
              writes ? (
                <Button icon={Plus} onClick={openNew}>
                  Erste Ausgabe erfassen
                </Button>
              ) : undefined
            }
          >
            Noch keine Ausgaben eingetragen.
          </Empty>
        ) : filtered.length === 0 ? (
          <Empty
            action={
              <Button
                tone="quiet"
                onClick={() => {
                  setPeriod('all')
                  setCategoryFilter('all')
                  setQuery('')
                }}
              >
                Filter zurücksetzen
              </Button>
            }
          >
            Keine Ausgabe passt zu diesem Filter.
          </Empty>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-[14px]">
                <thead>
                  <tr className="border-b border-line font-condensed text-[12px] uppercase tracking-[0.8px] text-ink-faint">
                    <th className="py-2 pr-3 font-semibold">Datum</th>
                    <th className="py-2 pr-3 font-semibold">Empfänger & Zweck</th>
                    <th className="py-2 pr-3 font-semibold">Art</th>
                    <th className="py-2 pr-3 font-semibold">Bezahlt</th>
                    <th className="py-2 pr-3 font-semibold">Beleg</th>
                    <th className="py-2 pr-3 text-right font-semibold">Betrag</th>
                    {writes ? <th className="py-2 text-right font-semibold" /> : null}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((row) => (
                    <tr
                      key={row.id}
                      className="border-b border-line last:border-0 hover:bg-surface-sunken/50"
                    >
                      <td className="py-2.5 pr-3 align-top numeric whitespace-nowrap text-ink-soft">
                        {date(row.spentOn)}
                      </td>
                      <td className="py-2.5 pr-3 align-top">
                        <div className="font-semibold text-ink">{row.payee}</div>
                        <div className="text-[13px] text-ink-soft">{row.purpose}</div>
                        {row.note ? (
                          <div className="mt-0.5 text-[12px] text-ink-faint">{row.note}</div>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-3 align-top whitespace-nowrap">
                        <span className="inline-block rounded-[4px] border border-line bg-ground px-2 py-0.5 text-[12px] font-medium text-ink-soft">
                          {expenseCategoryLabel(row.category)}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 align-top whitespace-nowrap text-ink-soft">
                        {expensePaymentLabel(row.paymentMethod)}
                      </td>
                      <td className="py-2.5 pr-3 align-top whitespace-nowrap">
                        {row.receipt ? (
                          <button
                            type="button"
                            onClick={() => setPreview(row)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-[4px] border border-control bg-ground px-2 py-0.5 text-[12px] font-medium text-ink hover:border-ink"
                            title={row.receipt.name}
                          >
                            {row.receipt.mediaType === 'application/pdf' ? (
                              <FileText size={13} aria-hidden="true" />
                            ) : (
                              <Image size={13} aria-hidden="true" />
                            )}
                            Beleg
                          </button>
                        ) : (
                          <span className="text-[13px] text-ink-faint">—</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 align-top numeric text-right whitespace-nowrap">
                        <div className="font-semibold text-ink">{euros(row.grossCents)}</div>
                        <div className="text-[12px] text-ink-faint">
                          Netto {euros(row.netCents)} · {String(row.vatRate)} %
                        </div>
                      </td>
                      {writes ? (
                        <td className="py-2.5 align-top text-right whitespace-nowrap">
                          <span className="inline-flex items-center gap-1">
                            <IconButton
                              label={`${row.payee} ändern`}
                              onClick={() => openEdit(row)}
                            >
                              <Pencil size={15} aria-hidden="true" />
                            </IconButton>
                            <IconButton
                              label={`${row.payee} löschen`}
                              onClick={() => setConfirmDelete(row)}
                            >
                              <Trash2 size={15} aria-hidden="true" />
                            </IconButton>
                          </span>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <ul className="flex flex-col divide-y divide-line md:hidden">
              {filtered.map((row) => (
                <li key={row.id} className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-semibold text-ink">{row.payee}</div>
                      <div className="text-[13px] text-ink-soft">{row.purpose}</div>
                    </div>
                    <div className="shrink-0 text-right numeric">
                      <div className="text-[15px] font-semibold text-ink">
                        {euros(row.grossCents)}
                      </div>
                      <div className="text-[12px] text-ink-faint">
                        {String(row.vatRate)} % USt
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-faint">
                    <span className="numeric">{date(row.spentOn)}</span>
                    <span>·</span>
                    <span>{expenseCategoryLabel(row.category)}</span>
                    <span>·</span>
                    <span>{expensePaymentLabel(row.paymentMethod)}</span>
                    {row.receipt ? (
                      <>
                        <span>·</span>
                        <button
                          type="button"
                          onClick={() => setPreview(row)}
                          className="inline-flex cursor-pointer items-center gap-1 font-medium text-copper-text underline underline-offset-2"
                        >
                          <Paperclip size={12} aria-hidden="true" />
                          Beleg ansehen
                        </button>
                      </>
                    ) : null}
                  </div>
                  {row.note ? <p className="text-[12px] text-ink-faint">{row.note}</p> : null}
                  {writes ? (
                    <div className="mt-1 flex gap-2">
                      <Button size="small" tone="quiet" icon={Pencil} onClick={() => openEdit(row)}>
                        Ändern
                      </Button>
                      <Button
                        size="small"
                        tone="quiet"
                        icon={Trash2}
                        onClick={() => setConfirmDelete(row)}
                      >
                        Löschen
                      </Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>

      {/* Create / Edit Dialog */}
      {dialogOpen ? (
        <Dialog
          title={editing === null ? 'Ausgabe erfassen' : 'Ausgabe ändern'}
          sub="Bruttobetrag und USt-Satz eingeben – Netto und Vorsteuer werden automatisch berechnet."
          width={600}
          onClose={closeDialog}
        >
          <form className="flex flex-col gap-3" onSubmit={(event) => void save(event)}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Datum"
                type="date"
                value={draft.spentOn}
                onChange={(event) => {
                  setDraft({ ...draft, spentOn: event.target.value })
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
                label="Zahlungsempfänger"
                placeholder="z. B. Rexel, OBI, OMV"
                value={draft.payee}
                onChange={(event) => {
                  setDraft({ ...draft, payee: event.target.value })
                }}
                autoFocus
                required
              />
              <Field
                label="Zweck"
                placeholder="z. B. Kabel NYM, Bohrer, Tanken"
                value={draft.purpose}
                onChange={(event) => {
                  setDraft({ ...draft, purpose: event.target.value })
                }}
                required
              />
              <Field
                label="Betrag brutto"
                inputMode="decimal"
                numeric
                unit="€"
                placeholder="0,00"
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
            </div>

            {draftNetCents !== null && draftGrossCents !== null ? (
              <p className="rounded-[4px] bg-ground px-3 py-1.5 numeric text-[13px] text-ink-soft">
                Netto <strong className="text-ink">{euros(draftNetCents)}</strong> · Vorsteuer (
                {String(draftVatRate)} %){' '}
                <strong className="text-ink">{euros(draftGrossCents - draftNetCents)}</strong>
              </p>
            ) : null}

            <Choice
              label="Bezahlt mit"
              options={paymentOptions}
              value={draft.paymentMethod}
              onChange={(value) => {
                setDraft({ ...draft, paymentMethod: value })
              }}
            />

            {/* Receipt upload */}
            <div className="flex flex-col gap-1.5">
              <span className="font-condensed text-label font-semibold uppercase tracking-[1.1px] text-ink-faint">
                Beleg (Foto oder PDF)
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept={acceptedReceipts}
                className="hidden"
                onChange={(event) => {
                  pickReceiptFile(event.target.files?.[0])
                  event.target.value = ''
                }}
              />
              {draft.pendingFile ? (
                <div className="flex items-center justify-between gap-2 rounded-[4px] border border-ink bg-ground px-3 py-2 text-[14px]">
                  <span className="flex min-w-0 items-center gap-2">
                    <Paperclip size={15} className="shrink-0 text-ink-soft" aria-hidden="true" />
                    <span className="truncate font-medium text-ink">{draft.pendingFile.name}</span>
                    <span className="shrink-0 text-[12px] text-ink-faint">
                      {formatBytes(draft.pendingFile.size)}
                    </span>
                  </span>
                  <IconButton
                    label="Auswahl entfernen"
                    onClick={() => {
                      setDraft({ ...draft, pendingFile: null })
                    }}
                  >
                    <X size={15} aria-hidden="true" />
                  </IconButton>
                </div>
              ) : existingReceipt && editing ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-line bg-ground px-3 py-2 text-[14px]">
                  <span className="flex min-w-0 items-center gap-2">
                    {existingReceipt.mediaType === 'application/pdf' ? (
                      <FileText size={15} className="shrink-0 text-ink-soft" aria-hidden="true" />
                    ) : (
                      <Image size={15} className="shrink-0 text-ink-soft" aria-hidden="true" />
                    )}
                    <span className="truncate font-medium text-ink">{existingReceipt.name}</span>
                    <span className="shrink-0 text-[12px] text-ink-faint">
                      {formatBytes(existingReceipt.sizeBytes)}
                    </span>
                  </span>
                  <span className="flex items-center gap-1">
                    <Button
                      size="small"
                      tone="quiet"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Ersetzen
                    </Button>
                    <Button
                      size="small"
                      tone="quiet"
                      onClick={() => {
                        setDraft({ ...draft, removeExistingReceipt: true })
                      }}
                    >
                      Entfernen
                    </Button>
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex cursor-pointer items-center justify-center gap-2 rounded-[4px] border border-dashed border-control bg-ground px-3 py-3 text-[14px] text-ink-soft hover:border-ink hover:text-ink"
                >
                  <Upload size={16} aria-hidden="true" />
                  <span>Foto oder PDF anhängen (optional, max. 10 MB)</span>
                </button>
              )}
            </div>

            <TextArea
              label="Notiz (optional)"
              value={draft.note}
              onChange={(event) => {
                setDraft({ ...draft, note: event.target.value })
              }}
              rows={2}
            />

            {trouble === null ? null : <p className="text-[14px] text-danger">{trouble}</p>}

            <DialogActions>
              <Button tone="quiet" onClick={closeDialog} disabled={working}>
                Abbrechen
              </Button>
              <Button type="submit" disabled={working}>
                {working
                  ? 'Wird gespeichert…'
                  : editing === null
                    ? 'Ausgabe speichern'
                    : 'Änderung speichern'}
              </Button>
            </DialogActions>
          </form>
        </Dialog>
      ) : null}

      {/* Receipt Preview Dialog */}
      {preview && preview.receipt ? (
        <Dialog
          title={`Beleg · ${preview.payee}`}
          sub={`${date(preview.spentOn)} · ${preview.purpose} · ${euros(preview.grossCents)}`}
          width={640}
          onClose={() => setPreview(null)}
        >
          <div className="overflow-hidden rounded-[4px] border border-line bg-ground">
            {preview.receipt.mediaType === 'application/pdf' ? (
              <iframe
                src={expenseReceiptUrl(preview.id)}
                title={preview.receipt.name}
                className="h-[60vh] w-full bg-white"
              />
            ) : (
              <img
                src={expenseReceiptUrl(preview.id)}
                alt={preview.receipt.name}
                className="max-h-[60vh] w-full object-contain"
              />
            )}
          </div>
          <DialogActions>
            <a
              href={expenseReceiptUrl(preview.id)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-control border border-control bg-surface px-3 text-[14px] font-medium text-ink hover:border-ink"
            >
              <ExternalLink size={15} aria-hidden="true" />
              In neuem Tab
            </a>
            <a
              href={expenseReceiptUrl(preview.id, { download: true })}
              download={preview.receipt.name}
              className="inline-flex h-9 items-center gap-1.5 rounded-control border border-ink bg-ink px-3 text-[14px] font-medium text-ground"
            >
              <Download size={15} aria-hidden="true" />
              Herunterladen
            </a>
            <Button tone="quiet" onClick={() => setPreview(null)}>
              Schließen
            </Button>
          </DialogActions>
        </Dialog>
      ) : null}

      {/* Delete Confirmation */}
      <Confirm
        open={confirmDelete !== null}
        title={confirmDelete ? `„${confirmDelete.payee}“ löschen?` : ''}
        confirm="Löschen"
        tone="danger"
        busy={remove.isPending}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (confirmDelete) {
            remove.mutate(confirmDelete.id)
          }
        }}
      >
        {confirmDelete ? (
          <>
            Die Ausgabe über <strong>{euros(confirmDelete.grossCents)}</strong> vom{' '}
            {date(confirmDelete.spentOn)} ({confirmDelete.purpose}) wird aus der Liste entfernt.
          </>
        ) : null}
      </Confirm>
    </Screen>
  )
}
