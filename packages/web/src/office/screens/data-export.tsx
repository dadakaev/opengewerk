import { Button, Panel } from '@opengewerk/platform-web'
import { date, euros } from '@opengewerk/platform-web/format'
import { PageHead, Screen } from '@opengewerk/platform-web/office'
import { text, useRecords } from '@opengewerk/platform-web/sync'
import { Download } from 'lucide-react'
import { useState } from 'react'

import { useMay } from '../../app/queries.js'
import { documentKindLabel, documentKindOf, documentStatusOf } from '../../app/labels.js'
import { expenses } from '../../session/expenses.js'

/** One dataset as the screen offers it: a name, a file and its rows. */
interface Dataset {
  readonly id: string
  readonly title: string
  readonly what: string
  readonly rows: () => Promise<readonly (readonly string[])[]>
}

function field(value: string | number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value)
}

/**
 * A cell of the German spreadsheet: semicolon between, quotes doubled inside
 * quotes, and a byte order mark in front so Excel reads the umlauts.
 */
function csv(rows: readonly (readonly string[])[]): string {
  const quoted = rows.map((row) =>
    row
      .map((cell) => {
        const clean = cell.replaceAll('"', '""')

        return /[;"\n]/.test(clean) ? `"${clean}"` : clean
      })
      .join(';'),
  )

  return `\uFEFF${quoted.join('\r\n')}\r\n`
}

function download(name: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

/**
 * What the business can take out of the office as a file: its customers, its
 * documents, its jobs and the expenses. The first three are read from the
 * device, where the sync keeps them; the expenses come from the server.
 */
export function DataExportScreen() {
  const readsCustomers = useMay('customer.read')
  const readsDocuments = useMay('document.read')
  const readsJobs = useMay('job.read')
  const readsExpenses = useMay('payment.read')

  const customers = useRecords('customers')
  const documents = useRecords('documents')
  const jobs = useRecords('jobs')

  const [trouble, setTrouble] = useState<string | null>(null)

  const datasets: readonly Dataset[] = [
    ...(readsCustomers
      ? [
          {
            id: 'kunden',
            title: 'Kunden',
            what: 'Name, Anschrift, Telefon, E-Mail, USt-IdNr.',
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
            title: 'Belege',
            what: 'Nummer, Art, Kunde, Datum, Betreff, Status',
            rows: async () =>
              [
                ['Nummer', 'Art', 'Kunde', 'Datum', 'Betreff', 'Status'],
                ...documents.map((row) => [
                  text(row, 'number'),
                  documentKindLabel[documentKindOf(row)],
                  text(row, 'customerName'),
                  date(row['documentDate']),
                  text(row, 'subject'),
                  documentStatusOf(row),
                ]),
              ] as const,
          },
        ]
      : []),
    ...(readsJobs
      ? [
          {
            id: 'auftraege',
            title: 'Aufträge',
            what: 'Nummer, Bezeichnung, Kunde, Tag, Status',
            rows: async () =>
              [
                ['Nummer', 'Bezeichnung', 'Kunde', 'Tag', 'Status'],
                ...jobs.map((row) => [
                  text(row, 'number'),
                  text(row, 'designation'),
                  text(row, 'customerName'),
                  field(row['day'] ?? row['scheduledOn']),
                  text(row, 'status'),
                ]),
              ] as const,
          },
        ]
      : []),
    ...(readsExpenses
      ? [
          {
            id: 'ausgaben',
            title: 'Ausgaben',
            what: 'Datum, Empfänger, Zweck, Art, Netto, Steuer, Brutto, Zahlungsart',
            rows: async () => {
              const rows = await expenses()

              return [
                ['Datum', 'Empfänger', 'Zweck', 'Art', 'Netto', 'USt-Satz', 'Brutto', 'Bezahlt mit', 'Notiz'],
                ...rows.map((row) => [
                  date(row.spentOn),
                  row.payee,
                  row.purpose,
                  row.category,
                  euros(row.netCents),
                  `${String(row.vatRate)} %`,
                  euros(row.grossCents),
                  row.paymentMethod,
                  row.note ?? '',
                ]),
              ] as const
            },
          },
        ]
      : []),
  ]

  async function take(dataset: Dataset) {
    setTrouble(null)

    try {
      const rows = await dataset.rows()
      download(`${dataset.id}-${new Date().toISOString().slice(0, 10)}.csv`, csv(rows))
    } catch (error) {
      setTrouble(error instanceof Error ? error.message : 'Der Export kam nicht durch.')
    }
  }

  return (
    <Screen>
      <PageHead
        title="Daten-Export"
        sub="Die Daten des Betriebs als CSV, für Excel oder eine Sicherung außer Haus."
      />

      {trouble === null ? null : <p className="text-[14px] text-danger">{trouble}</p>}

      <Panel title="Was sich exportieren lässt">
        {datasets.length === 0 ? (
          <p className="text-[15px] text-ink-soft">
            Für diese Rolle ist kein Export freigegeben.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {datasets.map((dataset) => (
              <li key={dataset.id} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
                <span className="min-w-0 grow">
                  <span className="block text-[15px] font-semibold text-ink">{dataset.title}</span>
                  <span className="block text-[13px] text-ink-soft">{dataset.what}</span>
                </span>
                <Button icon={Download} size="small" onClick={() => void take(dataset)}>
                  CSV herunterladen
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Was der Export nicht ist">
        <p className="text-[14px] text-ink-soft">
          Ein Auszug zum Lesen und Weitergeben, kein vollständiges Backup. Die Sicherung der
          Instanz steht unter Einstellungen → Sicherung und läuft jede Nacht von selbst.
        </p>
      </Panel>
    </Screen>
  )
}
