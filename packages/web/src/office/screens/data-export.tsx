import { documentStatusLabel } from '@opengewerk/domain'
import { Button, Panel } from '@opengewerk/platform-web'
import { date, euros } from '@opengewerk/platform-web/format'
import { NoteBox, PageHead, Screen } from '@opengewerk/platform-web/office'
import { text, useRecords } from '@opengewerk/platform-web/sync'
import { useQuery } from '@tanstack/react-query'
import { Calendar, Check, Download, FileText, type LucideIcon, Users, Wallet } from 'lucide-react'
import { useMemo, useState } from 'react'

import {
  documentKindLabel,
  documentKindOf,
  documentStatusOf,
  jobStatusLabel,
  jobStatusOf,
} from '../../app/labels.js'
import { useMay } from '../../app/queries.js'
import {
  type DatePeriod,
  datePeriodOptions,
  downloadCsv,
  expenseCsvRows,
  expenses,
  inDatePeriod,
} from '../../session/expenses.js'
import { useGrossByDocument } from './document-gross.js'

/** One dataset the export screen offers. */
interface Dataset {
  readonly id: string
  readonly title: string
  readonly what: string
  readonly icon: LucideIcon
  readonly count: number | null
  readonly scopedByPeriod: boolean
  readonly rows: () => Promise<readonly (readonly string[])[]>
}

function isoDateOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * Simple, clean CSV export for Excel and bookkeeping: customers, documents,
 * jobs and expenses, with an optional period filter for dated records.
 */
export function DataExportScreen() {
  const readsCustomers = useMay('customer.read')
  const readsDocuments = useMay('document.read')
  const readsJobs = useMay('job.read')
  const readsExpenses = useMay('payment.read')

  const customers = useRecords('customers')
  const documents = useRecords('documents')
  const jobs = useRecords('jobs')
  const grossByDocument = useGrossByDocument()

  const expensesQuery = useQuery({
    queryKey: ['expenses'],
    queryFn: expenses,
    enabled: readsExpenses,
    staleTime: 30_000,
  })

  const [period, setPeriod] = useState<DatePeriod>('all')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [doneId, setDoneId] = useState<string | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)

  const customerNames = useMemo(
    () => new Map(customers.map((customer) => [String(customer['id']), text(customer, 'name')])),
    [customers],
  )

  const filteredDocuments = useMemo(
    () => documents.filter((row) => inDatePeriod(isoDateOf(row['documentDate']), period)),
    [documents, period],
  )

  const filteredJobs = useMemo(
    () =>
      jobs.filter((row) =>
        inDatePeriod(isoDateOf(row['day'] ?? row['scheduledOn']), period),
      ),
    [jobs, period],
  )

  const filteredExpenses = useMemo(
    () => (expensesQuery.data ?? []).filter((row) => inDatePeriod(row.spentOn, period)),
    [expensesQuery.data, period],
  )

  const datasets: readonly Dataset[] = [
    ...(readsCustomers
      ? [
          {
            id: 'kunden',
            title: 'Kunden',
            what: 'Name, Anschrift, Telefon, E-Mail, USt-IdNr.',
            icon: Users,
            count: customers.length,
            scopedByPeriod: false,
            rows: async () =>
              [
                ['Name', 'Straße', 'Hausnummer', 'PLZ', 'Ort', 'Telefon', 'E-Mail', 'USt-IdNr.'],
                ...customers.map((row) => [
                  text(row, 'name'),
                  text(row, 'street'),
                  text(row, 'houseNumber'),
                  text(row, 'postalCode'),
                  text(row, 'city'),
                  text(row, 'phone'),
                  text(row, 'email'),
                  text(row, 'vatId'),
                ]),
              ] as const,
          },
        ]
      : []),
    ...(readsDocuments
      ? [
          {
            id: 'belege',
            title: 'Belege (Angebote & Rechnungen)',
            what: 'Nummer, Art, Kunde, Datum, Betreff, Status, Brutto',
            icon: FileText,
            count: filteredDocuments.length,
            scopedByPeriod: true,
            rows: async () =>
              [
                ['Nummer', 'Art', 'Kunde', 'Datum', 'Betreff', 'Status', 'Brutto'],
                ...filteredDocuments.map((row) => {
                  const cents = grossByDocument.get(String(row['id']))

                  return [
                    text(row, 'number'),
                    documentKindLabel[documentKindOf(row)],
                    customerNames.get(text(row, 'customerId')) ?? '',
                    date(row['documentDate']),
                    text(row, 'subject'),
                    documentStatusLabel[documentStatusOf(row)],
                    cents === undefined || cents === null ? '' : euros(cents),
                  ]
                }),
              ] as const,
          },
        ]
      : []),
    ...(readsJobs
      ? [
          {
            id: 'auftraege',
            title: 'Projekte',
            what: 'Nummer, Bezeichnung, Kunde, Datum, Status',
            icon: Calendar,
            count: filteredJobs.length,
            scopedByPeriod: true,
            rows: async () =>
              [
                ['Nummer', 'Bezeichnung', 'Kunde', 'Datum', 'Status'],
                ...filteredJobs.map((row) => {
                  const day = row['day'] ?? row['scheduledOn']

                  return [
                    text(row, 'number'),
                    text(row, 'designation'),
                    customerNames.get(text(row, 'customerId')) ?? '',
                    typeof day === 'string' && day !== '' ? date(day) : '',
                    jobStatusLabel[jobStatusOf(row)],
                  ]
                }),
              ] as const,
          },
        ]
      : []),
    ...(readsExpenses
      ? [
          {
            id: 'ausgaben',
            title: 'Ausgaben',
            what: 'Datum, Empfänger, Zweck, Art, Netto, USt, Brutto, Zahlungsart, Beleg',
            icon: Wallet,
            count: expensesQuery.isPending ? null : filteredExpenses.length,
            scopedByPeriod: true,
            rows: async () => {
              const all = expensesQuery.data ?? (await expenses())

              return expenseCsvRows(all.filter((row) => inDatePeriod(row.spentOn, period)))
            },
          },
        ]
      : []),
  ]

  async function take(dataset: Dataset) {
    setTrouble(null)
    setBusyId(dataset.id)

    try {
      const rows = await dataset.rows()
      const suffix = period === 'all' || !dataset.scopedByPeriod ? '' : `-${period}`
      downloadCsv(
        `${dataset.id}${suffix}-${new Date().toISOString().slice(0, 10)}.csv`,
        rows,
      )
      setDoneId(dataset.id)
      window.setTimeout(() => {
        setDoneId((current) => (current === dataset.id ? null : current))
      }, 2500)
    } catch (error) {
      setTrouble(error instanceof Error ? error.message : 'Der Export kam nicht durch.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Screen>
      <PageHead
        title="Daten-Export"
        sub="Tabellen als CSV für Excel oder Steuerberatung (Semikolon + UTF-8, Umlaute stimmen sofort)."
        actions={
          datasets.some((item) => item.scopedByPeriod) ? (
            <select
              aria-label="Zeitraum für den Export"
              value={period}
              onChange={(event) => {
                setPeriod(event.target.value as DatePeriod)
              }}
              className="h-9 rounded-control border border-control bg-surface px-2.5 text-[14px] text-ink focus:border-ink focus:outline-none"
            >
              {datePeriodOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          ) : undefined
        }
      />

      {trouble === null ? null : <p className="text-[14px] text-danger">{trouble}</p>}

      <Panel title="Exportieren">
        {datasets.length === 0 ? (
          <p className="text-[15px] text-ink-soft">
            Für diese Rolle ist kein Export freigegeben.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {datasets.map((dataset) => {
              const Icon = dataset.icon
              const isBusy = busyId === dataset.id
              const isDone = doneId === dataset.id

              return (
                <li
                  key={dataset.id}
                  className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[5px] border border-line bg-ground text-ink-soft">
                    <Icon size={17} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 grow">
                    <span className="flex flex-wrap items-baseline gap-2">
                      <span className="text-[15px] font-semibold text-ink">{dataset.title}</span>
                      {dataset.count !== null ? (
                        <span className="numeric text-[12px] text-ink-faint">
                          {String(dataset.count)}{' '}
                          {dataset.count === 1 ? 'Eintrag' : 'Einträge'}
                        </span>
                      ) : null}
                      {!dataset.scopedByPeriod && period !== 'all' ? (
                        <span className="text-[12px] text-ink-faint">(immer komplett)</span>
                      ) : null}
                    </span>
                    <span className="block text-[13px] text-ink-soft">{dataset.what}</span>
                  </span>
                  <Button
                    icon={isDone ? Check : Download}
                    size="small"
                    tone={isDone ? 'quiet' : 'primary'}
                    disabled={isBusy}
                    onClick={() => void take(dataset)}
                  >
                    {isBusy ? 'Wird erstellt…' : isDone ? 'Heruntergeladen' : 'CSV laden'}
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </Panel>

      <NoteBox>
        Dieser Export ist für Excel und Weitergabe gedacht. Die automatische Vollsicherung der
        gesamten Datenbank läuft jede Nacht von selbst (Einstellungen → Sicherung).
      </NoteBox>
    </Screen>
  )
}
